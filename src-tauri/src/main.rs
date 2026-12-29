#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

use std::{
    collections::HashMap,
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex,
    },
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::sync::oneshot;
use image::{codecs::jpeg::JpegEncoder, ImageFormat, RgbaImage};

// ------------------------------------------------------------------ settings
#[derive(Serialize, Deserialize, Clone)]
#[serde(default, rename_all = "camelCase")]
struct Hotkeys {
    fullscreen: String,
    region: String,
    window: String,
    last_region: String,
}
impl Default for Hotkeys {
    fn default() -> Self {
        Self {
            fullscreen: "CommandOrControl+PrintScreen".into(),
            region: "PrintScreen".into(),
            window: "Alt+PrintScreen".into(),
            last_region: "CommandOrControl+Shift+PrintScreen".into(),
        }
    }
}

/// Last selected region, in capture-image pixels relative to the monitor it was taken on.
#[derive(Serialize, Deserialize, Clone)]
struct LastRegion {
    mon_x: i32,
    mon_y: i32,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

const DEFAULT_FILE_PATTERN: &str = "{name}_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}";
const DEFAULT_MONTH_PATTERN: &str = "{yyyy}-{MM}";

#[derive(Serialize, Deserialize, Clone)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    hotkeys: Hotkeys,
    save_dir: Option<String>,
    /// copy the picture to the clipboard after every capture and every save / export
    auto_copy: bool,
    last_region: Option<LastRegion>,
    /// seconds to wait before a capture is taken (0-5)
    capture_delay: u32,
    /// keep ShareV's own windows visible so they can be captured too
    capture_self: bool,
    /// show a "Save as" dialog every time (false = save straight into the folder below)
    ask_where_to_save: bool,
    /// put files in a sub-folder named by `month_pattern` (e.g. 2026-11)
    month_folders: bool,
    month_pattern: String,
    /// file name without extension, built from tokens such as {name} {yyyy} {MM} {dd} {HH} {mm} {ss} {n}
    file_pattern: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            hotkeys: Hotkeys::default(),
            save_dir: None,
            auto_copy: true,
            last_region: None,
            capture_delay: 0,
            capture_self: false,
            ask_where_to_save: false,
            month_folders: true,
            month_pattern: DEFAULT_MONTH_PATTERN.into(),
            file_pattern: DEFAULT_FILE_PATTERN.into(),
        }
    }
}

struct Editor {
    payload: Option<String>, // PNG data URL waiting to be fetched by `editor_init`
    path: Option<PathBuf>,
    empty: bool,
}
struct Overlay {
    url: String,
    /// visible top-level windows on this monitor, top-most first: [x, y, w, h] in screenshot pixels + title
    wins: Vec<(i32, i32, i32, i32, String)>,
    img_w: u32,
    tx: Option<oneshot::Sender<Option<RegionIn>>>,
    // monitor geometry in xcap units (physical px; points on macOS)
    mx: i32,
    my: i32,
    mw: u32,
    mh: u32,
}
struct Shared {
    data_dir: PathBuf,
    settings: Mutex<Settings>,
    editors: Mutex<HashMap<String, Editor>>,
    overlay: Mutex<Option<Overlay>>,
    busy: AtomicBool,
    counter: AtomicU32,
}

#[derive(Deserialize)]
struct RegionIn {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    vw: f64, // overlay viewport width in CSS px; used to map CSS px -> image px
}

fn shared(app: &AppHandle) -> tauri::State<'_, Shared> {
    app.state::<Shared>()
}

fn save_settings(sh: &Shared) {
    let s = sh.settings.lock().unwrap().clone();
    if let Ok(txt) = serde_json::to_string_pretty(&s) {
        let _ = fs::write(sh.data_dir.join("settings.json"), txt);
    }
}

fn save_dir(sh: &Shared) -> PathBuf {
    let dir = sh
        .settings
        .lock()
        .unwrap()
        .save_dir
        .clone()
        .map(PathBuf::from)
        .unwrap_or_else(|| sh.data_dir.join("Screenshots"));
    let _ = fs::create_dir_all(&dir);
    dir
}

fn resolve_data_dir(app: &tauri::App) -> PathBuf {
    if let Some(base) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        let d = base.join("ShareV-Data");
        let probe = d.join(".w");
        if fs::create_dir_all(&d).is_ok() && fs::write(&probe, b"").is_ok() {
            let _ = fs::remove_file(probe);
            return d;
        }
    }
    let d = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("ShareV"));
    let _ = fs::create_dir_all(&d);
    d
}

// ------------------------------------------------------------------ where and under what name files are saved
/// Replace the tokens of a name pattern. Longer tokens first so {MMMM} is not eaten by {MMM} or {MM}.
fn expand(pattern: &str, name: &str, n: u32) -> String {
    let now = chrono::Local::now();
    let f = |fmt: &str| now.format(fmt).to_string();
    let mut s = pattern.to_string();
    for (tok, val) in [
        ("{MMMM}", f("%B")), ("{MMM}", f("%b")), ("{MM}", f("%m")), ("{yyyy}", f("%Y")), ("{yy}", f("%y")),
        ("{dddd}", f("%A")), ("{ddd}", f("%a")), ("{dd}", f("%d")), ("{HH}", f("%H")), ("{mm}", f("%M")), ("{ss}", f("%S")),
        ("{name}", name.to_string()), ("{n}", n.to_string()),
    ] {
        s = s.replace(tok, &val);
    }
    s
}
/// One path component made safe for every file system (no separators or reserved characters, no trailing dots).
fn clean(s: &str) -> String {
    let o: String = s.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let o: String = o.trim().trim_end_matches('.').chars().take(100).collect();
    if o.is_empty() { "_".into() } else { o }
}
/// base folder + month sub-folder(s) (not created here)
fn target_dir(s: &Settings, base: &Path, name: &str) -> PathBuf {
    let mut dir = base.to_path_buf();
    if s.month_folders {
        let pat = if s.month_pattern.trim().is_empty() { DEFAULT_MONTH_PATTERN } else { &s.month_pattern };
        for comp in expand(pat, name, 1).split(|c| c == '/' || c == '\\') {
            let c = comp.trim();
            if !c.is_empty() && c != "." && c != ".." {
                dir.push(clean(c));
            }
        }
    }
    dir
}
fn file_stem(s: &Settings, name: &str, n: u32) -> String {
    let pat = if s.file_pattern.trim().is_empty() { DEFAULT_FILE_PATTERN } else { &s.file_pattern };
    clean(&expand(pat, name, n))
}
/// Pick (and create the folder for) the next free file name. A pattern without {n} gets " (2)", " (3)" ... when the name is taken.
fn auto_path(sh: &Shared, name: &str, ext: &str) -> Result<PathBuf, String> {
    let s = sh.settings.lock().unwrap().clone();
    let dir = target_dir(&s, &save_dir(sh), name);
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    let numbered = s.file_pattern.contains("{n}");
    for n in 1..100_000u32 {
        let stem = file_stem(&s, name, n);
        let cand = if numbered || n == 1 { dir.join(format!("{stem}.{ext}")) } else { dir.join(format!("{stem} ({n}).{ext}")) };
        if !cand.exists() {
            return Ok(cand);
        }
    }
    Err("no free file name".into())
}
/// folder + file name offered by a "Save as" dialog (nothing is created)
fn dialog_defaults(sh: &Shared, name: &str, ext: &str) -> (PathBuf, String) {
    let s = sh.settings.lock().unwrap().clone();
    let base = save_dir(sh);
    let dir = target_dir(&s, &base, name);
    (if dir.exists() { dir } else { base }, format!("{}.{ext}", file_stem(&s, name, 1)))
}


// ------------------------------------------------------------------ image helpers
fn png_url(img: &RgbaImage) -> Result<String, String> {
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", B64.encode(buf.into_inner())))
}
/// The overlay only needs the picture at the size it is displayed (CSS px): shrink HiDPI captures first, which
/// makes the JPEG encode and the transfer to the webview several times cheaper.
fn overlay_jpeg(img: &RgbaImage, scale: f32) -> Result<String, String> {
    let rgb = if scale > 1.05 {
        let (w, h) = ((img.width() as f32 / scale).round() as u32, (img.height() as f32 / scale).round() as u32);
        image::DynamicImage::ImageRgba8(image::imageops::resize(img, w.max(1), h.max(1), image::imageops::FilterType::Triangle)).to_rgb8()
    } else {
        image::DynamicImage::ImageRgba8(img.clone()).to_rgb8()
    };
    let mut buf = Vec::new();
    JpegEncoder::new_with_quality(&mut buf, 85).encode_image(&rgb).map_err(|e| e.to_string())?;
    Ok(format!("data:image/jpeg;base64,{}", B64.encode(buf)))
}
fn decode_url(url: &str) -> Result<Vec<u8>, String> {
    let b64 = url.split_once(',').map(|x| x.1).ok_or("bad data URL")?;
    B64.decode(b64).map_err(|e| e.to_string())
}
fn crop(img: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> Option<RgbaImage> {
    let x = x.min(img.width().saturating_sub(1));
    let y = y.min(img.height().saturating_sub(1));
    let w = w.min(img.width() - x);
    let h = h.min(img.height() - y);
    (w > 0 && h > 0).then(|| image::imageops::crop_imm(img, x, y, w, h).to_image())
}

// ------------------------------------------------------------------ capture
struct Shot {
    img: RgbaImage,
    mx: i32,
    my: i32,
    mw: u32,
    mh: u32,
    scale: f32,
}

fn cursor_point(app: &AppHandle) -> Option<(i32, i32)> {
    app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32))
}

/// Capture the monitor at `point` (or the first one). Runs on a worker thread: xcap monitors are not `Send`.
fn shot_at_point(point: Option<(i32, i32)>) -> Result<Shot, String> {
    let mon = match point.and_then(|(x, y)| xcap::Monitor::from_point(x, y).ok()) {
        Some(m) => m,
        None => xcap::Monitor::all().map_err(|e| e.to_string())?.into_iter().next().ok_or("No monitor found")?,
    };
    let img = mon.capture_image().map_err(|e| e.to_string())?;
    Ok(Shot {
        img,
        mx: mon.x().unwrap_or(0),
        my: mon.y().unwrap_or(0),
        mw: mon.width().unwrap_or(0),
        mh: mon.height().unwrap_or(0),
        scale: mon.scale_factor().unwrap_or(1.0),
    })
}

fn shot_by_origin(mx: i32, my: i32) -> Result<Shot, String> {
    let mons = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let mon = mons
        .iter()
        .find(|m| m.x().unwrap_or(i32::MIN) == mx && m.y().unwrap_or(i32::MIN) == my)
        .or_else(|| mons.first())
        .ok_or("No monitor found")?;
    let img = mon.capture_image().map_err(|e| e.to_string())?;
    Ok(Shot {
        img,
        mx: mon.x().unwrap_or(0),
        my: mon.y().unwrap_or(0),
        mw: mon.width().unwrap_or(0),
        mh: mon.height().unwrap_or(0),
        scale: mon.scale_factor().unwrap_or(1.0),
    })
}

fn active_window_image(include_self: bool) -> Option<RgbaImage> {
    let wins = xcap::Window::all().ok()?;
    let me = if include_self { 0 } else { std::process::id() };
    let usable = |w: &xcap::Window| {
        !w.is_minimized().unwrap_or(true) && w.width().unwrap_or(0) > 40 && w.height().unwrap_or(0) > 40
    };
    let pick = wins
        .iter()
        .find(|w| usable(w) && w.is_focused().unwrap_or(false) && w.pid().unwrap_or(0) != me)
        // focus can be momentarily nowhere right after our window hid: use the top-most real window
        .or_else(|| {
            wins.iter().find(|w| {
                usable(w) && w.pid().unwrap_or(0) != me && !w.title().unwrap_or_default().is_empty()
            })
        })?;
    pick.capture_image().ok()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

async fn capture_inner(app: &AppHandle, mode: &str) -> Result<Option<RgbaImage>, String> {
    let point = cursor_point(app);
    match mode {
        "full" => Ok(Some(blocking(move || shot_at_point(point)).await??.img)),
        "window" => {
            let include_self = shared(app).settings.lock().unwrap().capture_self;
            if let Some(img) = blocking(move || active_window_image(include_self)).await? {
                return Ok(Some(img));
            }
            Ok(Some(blocking(move || shot_at_point(point)).await??.img))
        }
        "lastRegion" if shared(app).settings.lock().unwrap().last_region.is_some() => {
            let lr = shared(app).settings.lock().unwrap().last_region.clone().unwrap();
            let shot = blocking(move || shot_by_origin(lr.mon_x, lr.mon_y)).await??;
            Ok(crop(&shot.img, lr.x, lr.y, lr.w, lr.h))
        }
        _ => region(app, point).await,
    }
}

/// The region-picker window is created once (hidden) and re-used: creating a WebView2 window per capture is slow.
fn ensure_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("overlay") {
        return Ok(w);
    }
    WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("overlay/overlay.html".into()))
        .data_directory(shared(app).data_dir.join("webview"))
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())
}

/// Windows that can be hovered and clicked in the region picker (top-most first, clipped to the monitor).
fn window_zones(img_w: u32, img_h: u32, mx: i32, my: i32, mw: u32, include_self: bool) -> Vec<(i32, i32, i32, i32, String)> {
    let Ok(wins) = xcap::Window::all() else { return Vec::new() };
    let me = if include_self { 0 } else { std::process::id() };
    let k = img_w as f64 / mw.max(1) as f64;
    let mut out = Vec::new();
    for w in wins {
        if w.is_minimized().unwrap_or(true) || w.pid().unwrap_or(0) == me {
            continue;
        }
        let (Ok(x), Ok(y), Ok(ww), Ok(hh)) = (w.x(), w.y(), w.width(), w.height()) else { continue };
        let title = w.title().unwrap_or_default();
        if ww < 40 || hh < 40 || (title.is_empty() && w.app_name().unwrap_or_default().is_empty()) {
            continue;
        }
        let x0 = (((x - mx) as f64 * k).round() as i32).max(0);
        let y0 = (((y - my) as f64 * k).round() as i32).max(0);
        let x1 = ((((x - mx) as f64 + ww as f64) * k).round() as i32).min(img_w as i32);
        let y1 = ((((y - my) as f64 + hh as f64) * k).round() as i32).min(img_h as i32);
        if x1 - x0 > 20 && y1 - y0 > 20 {
            out.push((x0, y0, x1 - x0, y1 - y0, title));
        }
    }
    out
}

async fn region(app: &AppHandle, point: Option<(i32, i32)>) -> Result<Option<RgbaImage>, String> {
    let Shot { img: full, mx, my, mw, mh, scale } = blocking(move || shot_at_point(point)).await??;
    let for_overlay = full.clone();
    let url = blocking(move || overlay_jpeg(&for_overlay, scale)).await??;
    let (iw, ih) = (full.width(), full.height());
    let keep_self = shared(app).settings.lock().unwrap().capture_self;
    let wins = blocking(move || window_zones(iw, ih, mx, my, mw, keep_self)).await?;
    let (tx, rx) = oneshot::channel();
    *shared(app).overlay.lock().unwrap() = Some(Overlay { url, wins, img_w: iw, tx: Some(tx), mx, my, mw, mh });
    let win = ensure_overlay(app)?;
    // a page that is already loaded is told to fetch the picture; a freshly created one asks for it on load
    let _ = app.emit_to("overlay", "overlay-pending", ());

    let rect = rx.await.ok().flatten();
    let _ = win.hide();
    *shared(app).overlay.lock().unwrap() = None;

    let Some(r) = rect else { return Ok(None) };
    let scale = full.width() as f64 / r.vw.max(1.0);
    let (x, y) = ((r.x * scale).round().max(0.0) as u32, (r.y * scale).round().max(0.0) as u32);
    let (w, h) = ((r.w * scale).round() as u32, (r.h * scale).round() as u32);
    let out = crop(&full, x, y, w, h);
    if let Some(o) = &out {
        shared(app).settings.lock().unwrap().last_region =
            Some(LastRegion { mon_x: mx, mon_y: my, x, y, w: o.width(), h: o.height() });
        save_settings(&shared(app));
    }
    Ok(out)
}

async fn do_capture(app: AppHandle, mode: String) {
    if shared(&app).busy.swap(true, Ordering::SeqCst) {
        log(&shared(&app), &format!("capture '{mode}' ignored: another capture is still running"));
        return;
    }
    // released on every exit path, even a panic, so one failure can never leave the hotkeys dead
    struct Busy<'a>(&'a AtomicBool);
    impl Drop for Busy<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let sh_state = shared(&app);
    let _busy = Busy(&sh_state.busy);
    let started = std::time::Instant::now();
    let (delay, keep_self) = {
        let s = shared(&app).settings.lock().unwrap().clone();
        (s.capture_delay.min(5), s.capture_self)
    };
    // ShareV's own windows get out of the way unless the user wants to capture them
    let hidden: Vec<WebviewWindow> = if keep_self {
        Vec::new()
    } else {
        app.webview_windows().into_values().filter(|w| w.is_visible().unwrap_or(false)).collect()
    };
    for w in &hidden {
        let _ = w.hide();
    }
    if !hidden.is_empty() {
        tokio::time::sleep(Duration::from_millis(150)).await; // let the compositor drop the hidden windows
    }
    for left in (1..=delay).rev() {
        let _ = app.emit("capture-tick", left);
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    let _ = app.emit("capture-tick", 0);
    let result = capture_inner(&app, &mode).await;
    log(&shared(&app), &format!("capture '{mode}' taken after {} ms (hidden windows: {}, delay: {delay}s)", started.elapsed().as_millis(), hidden.len()));
    for w in &hidden {
        let _ = w.show();
    }
    shared(&app).busy.store(false, Ordering::SeqCst);

    match result {
        Ok(Some(img)) => {
            if shared(&app).settings.lock().unwrap().auto_copy {
                let _ = app.clipboard().write_image(&Image::new_owned(img.clone().into_raw(), img.width(), img.height()));
            }
            match png_url(&img) {
                Ok(url) => open_editor(&app, Some(url)),
                Err(e) => error_box(&app, &e),
            }
        }
        Ok(None) => {}
        Err(e) => error_box(&app, &e),
    }
}

fn error_box(app: &AppHandle, msg: &str) {
    app.dialog().message(msg).title("ShareV").kind(MessageDialogKind::Error).show(|_| {});
}

fn spawn_capture(app: &AppHandle, mode: &str) {
    let (app, mode) = (app.clone(), mode.to_string());
    tauri::async_runtime::spawn(async move { do_capture(app, mode).await });
}

// ------------------------------------------------------------------ editor windows
fn open_editor(app: &AppHandle, payload: Option<String>) {
    let sh = shared(app);
    {
        let mut eds = sh.editors.lock().unwrap();
        if let Some(url) = &payload {
            // reuse a blank editor window instead of opening another one
            let blank = eds.iter().find(|(l, e)| e.empty && app.get_webview_window(l).is_some()).map(|(l, _)| l.clone());
            if let Some(label) = blank {
                let ed = eds.get_mut(&label).unwrap();
                ed.empty = false;
                ed.payload = Some(url.clone());
                let _ = app.emit_to(label.as_str(), "editor-load", json!({ "dataURL": url, "label": label }));
                if let Some(w) = app.get_webview_window(&label) {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                return;
            }
        } else if let Some((label, _)) = eds.iter().find(|(l, e)| e.empty && app.get_webview_window(l).is_some()) {
            if let Some(w) = app.get_webview_window(label) {
                let _ = w.show();
                let _ = w.set_focus();
                return;
            }
        }
    }
    build_editor(app, payload, true);
    spawn_spare_editor(app);
}

fn build_editor(app: &AppHandle, payload: Option<String>, visible: bool) {
    let sh = shared(app);
    let label = format!("editor-{}", sh.counter.fetch_add(1, Ordering::SeqCst));
    sh.editors.lock().unwrap().insert(label.clone(), Editor { empty: payload.is_none(), payload, path: None });
    // wide by default (so the toolbars and the simulator never need a horizontal scroll bar), but never bigger than the screen
    let (ww, wh) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let s = m.scale_factor();
            let sz = m.size();
            ((1580.0f64).min(sz.width as f64 / s * 0.96), (980.0f64).min(sz.height as f64 / s * 0.92))
        })
        .unwrap_or((1580.0, 940.0));
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("editor/index.html".into()))
        .title("ShareV")
        .inner_size(ww, wh)
        .center()
        .min_inner_size(760.0, 480.0)
        .visible(visible)
        .data_directory(sh.data_dir.join("webview"))
        .build();
    if let Err(e) = built {
        sh.editors.lock().unwrap().remove(&label);
        error_box(app, &format!("Could not open editor: {e}"));
    }
}

/// Keep one blank, hidden editor window loaded and ready: a capture then only has to hand it the image and show it,
/// instead of paying for a whole new WebView2 window at hotkey time.
fn spawn_spare_editor(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let has_blank = {
            let sh = shared(&app);
            let eds = sh.editors.lock().unwrap();
            eds.iter().any(|(l, e)| e.empty && app.get_webview_window(l).is_some())
        };
        if !has_blank {
            build_editor(&app, None, false);
        }
    });
}

#[tauri::command]
async fn capture(app: AppHandle, mode: String) {
    spawn_capture(&app, &mode);
}

#[tauri::command]
async fn editor_init(app: AppHandle, window: WebviewWindow) -> Option<Value> {
    let sh = shared(&app);
    let eds = sh.editors.lock().unwrap();
    eds.get(window.label()).and_then(|e| e.payload.clone()).map(|u| json!({ "dataURL": u }))
}

#[tauri::command]
async fn editor_state(app: AppHandle, window: WebviewWindow, empty: bool) {
    if let Some(e) = shared(&app).editors.lock().unwrap().get_mut(window.label()) {
        e.empty = empty;
    }
}

/// Safety net against a new capture replacing work: a window that already shows a picture hands the capture it was sent
/// to a brand-new window instead of loading it over its own content.
#[tauri::command]
async fn editor_overflow(app: AppHandle, window: WebviewWindow, data_url: String) {
    if let Some(e) = shared(&app).editors.lock().unwrap().get_mut(window.label()) {
        e.empty = false; // it is busy; never pick it as the blank window again
    }
    build_editor(&app, Some(data_url), true);
    spawn_spare_editor(&app);
}

#[tauri::command]
async fn editor_title(window: WebviewWindow, title: String) {
    let _ = window.set_title(&title);
}

#[tauri::command]
async fn save_svg(app: AppHandle, window: WebviewWindow, svg: String, save_as: bool) -> Result<Option<String>, String> {
    let label = window.label().to_string();
    let existing = shared(&app).editors.lock().unwrap().get(&label).and_then(|e| e.path.clone());
    let ask = shared(&app).settings.lock().unwrap().ask_where_to_save;
    let target = match existing {
        Some(p) if !save_as => p, // Ctrl+S on a file that already has a path simply overwrites it
        _ if save_as || ask => {
            let (dir, file) = dialog_defaults(&shared(&app), "ShareV", "svg");
            let a = app.clone();
            let picked = blocking(move || {
                a.dialog().file().add_filter("SVG image", &["svg"]).set_directory(dir).set_file_name(file).blocking_save_file()
            })
            .await?;
            match picked.and_then(|p| p.into_path().ok()) {
                Some(p) => p,
                None => return Ok(None),
            }
        }
        _ => auto_path(&shared(&app), "ShareV", "svg")?, // first save: straight into the (month) folder, no dialog
    };
    fs::write(&target, svg).map_err(|e| e.to_string())?;
    if let Some(e) = shared(&app).editors.lock().unwrap().get_mut(&label) {
        e.path = Some(target.clone());
    }
    Ok(Some(target.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn export_png(app: AppHandle, data_url: String) -> Result<Option<String>, String> {
    let ask = shared(&app).settings.lock().unwrap().ask_where_to_save;
    let path = if ask {
        let (dir, file) = dialog_defaults(&shared(&app), "ShareV", "png");
        let a = app.clone();
        let picked = blocking(move || a.dialog().file().add_filter("PNG image", &["png"]).set_directory(dir).set_file_name(file).blocking_save_file()).await?;
        let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
        path
    } else {
        auto_path(&shared(&app), "ShareV", "png")?
    };
    fs::write(&path, decode_url(&data_url)?).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn copy_png(app: AppHandle, data_url: String) -> Result<bool, String> {
    let img = image::load_from_memory(&decode_url(&data_url)?).map_err(|e| e.to_string())?.to_rgba8();
    app.clipboard()
        .write_image(&Image::new_owned(img.clone().into_raw(), img.width(), img.height()))
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn open_file(app: AppHandle, window: WebviewWindow) -> Result<Option<Value>, String> {
    let dir = save_dir(&shared(&app));
    let a = app.clone();
    let picked = blocking(move || {
        a.dialog()
            .file()
            .add_filter("Images", &["svg", "png", "jpg", "jpeg", "bmp", "webp"])
            .set_directory(dir)
            .blocking_pick_file()
    })
    .await?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "svg" {
        let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        if let Some(e) = shared(&app).editors.lock().unwrap().get_mut(window.label()) {
            e.path = Some(path);
        }
        return Ok(Some(json!({ "kind": "svg", "text": text, "name": name })));
    }
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "bmp" => "image/bmp",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(Some(json!({ "kind": "image", "dataURL": format!("data:{mime};base64,{}", B64.encode(bytes)), "name": name })))
}

// ------------------------------------------------------------------ OCR (Windows.Media.Ocr, built into Windows 10/11)
#[derive(Serialize)]
struct OcrLine {
    text: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}
#[derive(Serialize)]
struct OcrOut {
    lines: Vec<OcrLine>,
    language: String,
}

#[cfg(windows)]
fn ocr_impl(png: Vec<u8>) -> Result<OcrOut, String> {
    use windows::{
        Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat},
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
        Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED},
    };
    let e = |x: windows::core::Error| x.to_string();
    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED); // harmless if this thread is already initialised
    }
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
        "No OCR language is installed. Add a language in Windows Settings > Time & language > Language & region.".to_string()
    })?;
    // the engine refuses very large images: scale down, then map coordinates back
    let max = OcrEngine::MaxImageDimension().unwrap_or(2600) as f64;
    let img = image::load_from_memory(&png).map_err(|x| x.to_string())?;
    let scale = (max / img.width().max(img.height()) as f64).min(1.0);
    let bytes = if scale < 1.0 {
        let small = img.resize(
            (img.width() as f64 * scale) as u32,
            (img.height() as f64 * scale) as u32,
            image::imageops::FilterType::Lanczos3,
        );
        let mut buf = Cursor::new(Vec::new());
        small.write_to(&mut buf, ImageFormat::Png).map_err(|x| x.to_string())?;
        buf.into_inner()
    } else {
        png
    };

    let stream = InMemoryRandomAccessStream::new().map_err(e)?;
    let writer = DataWriter::CreateDataWriter(&stream).map_err(e)?;
    writer.WriteBytes(&bytes).map_err(e)?;
    writer.StoreAsync().map_err(e)?.get().map_err(e)?;
    writer.FlushAsync().map_err(e)?.get().map_err(e)?;
    writer.DetachStream().map_err(e)?;
    stream.Seek(0).map_err(e)?;
    let decoder = BitmapDecoder::CreateAsync(&stream).map_err(e)?.get().map_err(e)?;
    let bmp = decoder
        .GetSoftwareBitmapConvertedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Premultiplied)
        .map_err(e)?
        .get()
        .map_err(e)?;
    let result = engine.RecognizeAsync(&bmp).map_err(e)?.get().map_err(e)?;

    let mut lines = Vec::new();
    for line in result.Lines().map_err(e)? {
        let text = line.Text().map_err(e)?.to_string();
        let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for w in line.Words().map_err(e)? {
            let r = w.BoundingRect().map_err(e)?;
            x0 = x0.min(r.X as f64);
            y0 = y0.min(r.Y as f64);
            x1 = x1.max((r.X + r.Width) as f64);
            y1 = y1.max((r.Y + r.Height) as f64);
        }
        if text.trim().is_empty() || x0 > x1 {
            continue;
        }
        lines.push(OcrLine { text, x: x0 / scale, y: y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale });
    }
    let language = engine.RecognizerLanguage().and_then(|l| l.DisplayName()).map(|s| s.to_string()).unwrap_or_default();
    Ok(OcrOut { lines, language })
}

#[cfg(not(windows))]
fn ocr_impl(_png: Vec<u8>) -> Result<OcrOut, String> {
    Err("Text recognition uses the built-in Windows OCR engine and is only available on Windows 10/11.".into())
}

#[tauri::command]
async fn ocr(data_url: String) -> Result<OcrOut, String> {
    let bytes = decode_url(&data_url)?;
    blocking(move || ocr_impl(bytes)).await?
}

#[tauri::command]
async fn copy_text(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ user-added emoji (ShareV-Data/emoji/*.svg)
#[derive(Serialize)]
struct EmojiFile {
    file: String,
    svg: String,
}

fn emoji_dir(app: &AppHandle) -> PathBuf {
    let d = shared(app).data_dir.join("emoji");
    let _ = fs::create_dir_all(&d);
    d
}
fn safe_name(name: &str) -> String {
    let stem: String = name
        .trim_end_matches(".svg")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' { c } else { '_' })
        .collect();
    let stem = stem.trim().chars().take(80).collect::<String>();
    format!("{}.svg", if stem.is_empty() { "emoji".to_string() } else { stem })
}

#[tauri::command]
async fn emoji_list(app: AppHandle) -> Vec<EmojiFile> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(emoji_dir(&app)) {
        for e in rd.flatten() {
            let path = e.path();
            if path.extension().map(|x| x.eq_ignore_ascii_case("svg")).unwrap_or(false)
                && e.metadata().map(|m| m.len() < 1_000_000).unwrap_or(false)
            {
                if let (Some(name), Ok(svg)) = (path.file_name(), fs::read_to_string(&path)) {
                    out.push(EmojiFile { file: name.to_string_lossy().into_owned(), svg });
                }
            }
        }
    }
    out.sort_by(|a, b| a.file.cmp(&b.file));
    out
}

#[tauri::command]
async fn emoji_save(app: AppHandle, name: String, svg: String) -> Result<String, String> {
    if svg.len() > 1_000_000 {
        return Err("SVG is too large (limit 1 MB)".into());
    }
    let file = safe_name(&name);
    fs::write(emoji_dir(&app).join(&file), svg).map_err(|e| e.to_string())?;
    Ok(file)
}

#[tauri::command]
async fn emoji_delete(app: AppHandle, file: String) -> Result<(), String> {
    let file = safe_name(&file);
    fs::remove_file(emoji_dir(&app).join(file)).map_err(|e| e.to_string())
}

/// Let the user pick SVG files; returns their contents (the page sanitises and then saves them).
#[tauri::command]
async fn emoji_import(app: AppHandle) -> Result<Vec<EmojiFile>, String> {
    let a = app.clone();
    let picked = blocking(move || a.dialog().file().add_filter("SVG emoji", &["svg"]).blocking_pick_files()).await?;
    let mut out = Vec::new();
    for fp in picked.unwrap_or_default() {
        if let Ok(path) = fp.into_path() {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if let Ok(svg) = fs::read_to_string(&path) {
                if svg.len() <= 1_000_000 {
                    out.push(EmojiFile { file: name, svg });
                }
            }
        }
    }
    Ok(out)
}

#[derive(Serialize)]
struct CaptureOpts {
    delay: u32,
    #[serde(rename = "self")]
    self_: bool,
}

#[tauri::command]
async fn get_hotkeys(app: AppHandle) -> Hotkeys {
    shared(&app).settings.lock().unwrap().hotkeys.clone()
}

#[tauri::command]
async fn get_capture_opts(app: AppHandle) -> CaptureOpts {
    let s = shared(&app).settings.lock().unwrap().clone();
    CaptureOpts { delay: s.capture_delay.min(5), self_: s.capture_self }
}

#[tauri::command]
async fn set_capture_opts(app: AppHandle, delay: u32, include_self: bool) {
    {
        let sh = shared(&app);
        let mut s = sh.settings.lock().unwrap();
        s.capture_delay = delay.min(5);
        s.capture_self = include_self;
    }
    save_settings(&shared(&app));
}

/// Generic "save this text as a file" (the simulator's SVG exports). `default_name` supplies {name} for the file-name pattern.
#[tauri::command]
async fn save_text_file(app: AppHandle, default_name: String, ext: String, filter_name: String, content: String) -> Result<Option<String>, String> {
    // the page chooses the extension: only plain document types may be written, never e.g. .exe/.bat/.lnk
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    if !["svg", "png", "json", "txt", "html", "csv"].contains(&ext.as_str()) {
        return Err(format!("file type .{ext} is not allowed"));
    }
    let name = Path::new(&default_name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "ShareV".into());
    let ask = shared(&app).settings.lock().unwrap().ask_where_to_save;
    let path = if ask {
        let (dir, file) = dialog_defaults(&shared(&app), &name, &ext);
        let a = app.clone();
        let ext2 = ext.clone();
        let picked = blocking(move || a.dialog().file().add_filter(filter_name, &[ext2.as_str()]).set_directory(dir).set_file_name(file).blocking_save_file()).await?;
        let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
        path
    } else {
        auto_path(&shared(&app), &name, &ext)?
    };
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

// ------------------------------------------------------------------ "Saving & file names" settings
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SaveSettings {
    auto_copy: bool,
    ask_where_to_save: bool,
    save_dir: String,
    month_folders: bool,
    month_pattern: String,
    file_pattern: String,
}
fn save_view(sh: &Shared) -> SaveSettings {
    let s = sh.settings.lock().unwrap().clone();
    SaveSettings {
        auto_copy: s.auto_copy,
        ask_where_to_save: s.ask_where_to_save,
        save_dir: s.save_dir.clone().unwrap_or_else(|| sh.data_dir.join("Screenshots").to_string_lossy().into_owned()),
        month_folders: s.month_folders,
        month_pattern: s.month_pattern,
        file_pattern: s.file_pattern,
    }
}
#[tauri::command]
async fn get_save_settings(app: AppHandle) -> SaveSettings {
    save_view(&shared(&app))
}
#[tauri::command]
async fn set_save_settings(app: AppHandle, settings: SaveSettings) -> Result<SaveSettings, String> {
    let dir = settings.save_dir.trim().to_string();
    if !dir.is_empty() {
        fs::create_dir_all(&dir).map_err(|e| format!("cannot use folder {dir}: {e}"))?; // fail early if it is not writable
    }
    {
        let sh = shared(&app);
        let mut s = sh.settings.lock().unwrap();
        let default_dir = sh.data_dir.join("Screenshots").to_string_lossy().into_owned();
        s.save_dir = if dir.is_empty() || dir == default_dir { None } else { Some(dir) };
        s.auto_copy = settings.auto_copy;
        s.ask_where_to_save = settings.ask_where_to_save;
        s.month_folders = settings.month_folders;
        s.month_pattern = if settings.month_pattern.trim().is_empty() { DEFAULT_MONTH_PATTERN.into() } else { settings.month_pattern };
        s.file_pattern = if settings.file_pattern.trim().is_empty() { DEFAULT_FILE_PATTERN.into() } else { settings.file_pattern };
    }
    save_settings(&shared(&app));
    Ok(save_view(&shared(&app)))
}
/// what the next file would be called with the given (not yet saved) settings - for the live preview in the dialog
#[tauri::command]
async fn preview_save_path(app: AppHandle, settings: SaveSettings) -> String {
    let sh = shared(&app);
    let s = Settings {
        month_folders: settings.month_folders,
        month_pattern: settings.month_pattern,
        file_pattern: settings.file_pattern,
        ..Settings::default()
    };
    let base = if settings.save_dir.trim().is_empty() { sh.data_dir.join("Screenshots") } else { PathBuf::from(settings.save_dir.trim()) };
    let dir = target_dir(&s, &base, "ShareV");
    dir.join(format!("{}.svg", file_stem(&s, "ShareV", 1))).to_string_lossy().into_owned()
}
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let dir = save_dir(&shared(&app));
    let a = app.clone();
    let picked = blocking(move || a.dialog().file().set_directory(dir).blocking_pick_folder()).await?;
    Ok(picked.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn ui_load(app: AppHandle) -> Option<String> {
    fs::read_to_string(shared(&app).data_dir.join("ui-settings.json")).ok()
}

#[tauri::command]
async fn ui_save(app: AppHandle, json: String) -> Result<(), String> {
    fs::write(shared(&app).data_dir.join("ui-settings.json"), json).map_err(|e| e.to_string())
}

#[tauri::command]
async fn ui_export(app: AppHandle, json: String) -> Result<Option<String>, String> {
    let dir = shared(&app).data_dir.clone();
    let a = app.clone();
    let picked = blocking(move || {
        a.dialog()
            .file()
            .add_filter("ShareV settings", &["json"])
            .set_directory(dir)
            .set_file_name("ShareV-settings.json")
            .blocking_save_file()
    })
    .await?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn ui_import(app: AppHandle) -> Result<Option<String>, String> {
    let dir = shared(&app).data_dir.clone();
    let a = app.clone();
    let picked = blocking(move || {
        a.dialog().file().add_filter("ShareV settings", &["json"]).set_directory(dir).blocking_pick_file()
    })
    .await?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_folder(app: AppHandle) {
    let dir = save_dir(&shared(&app));
    open_path(&dir);
}

fn open_path(p: &Path) {
    #[cfg(target_os = "windows")]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    let _ = std::process::Command::new(cmd).arg(p).spawn();
}

#[tauri::command]
async fn overlay_init(app: AppHandle) -> Option<Value> {
    shared(&app).overlay.lock().unwrap().as_ref().map(|o| json!({ "url": o.url, "imgW": o.img_w, "wins": o.wins.iter().map(|w| json!({ "x": w.0, "y": w.1, "w": w.2, "h": w.3, "title": w.4 })).collect::<Vec<_>>() }))
}

/// Called by the overlay page once the screenshot is decoded: place the window over the monitor and show it.
#[tauri::command]
async fn overlay_ready(app: AppHandle) {
    let g = shared(&app).overlay.lock().unwrap().as_ref().map(|o| (o.mx, o.my, o.mw, o.mh));
    if let (Some((mx, my, mw, mh)), Some(win)) = (g, app.get_webview_window("overlay")) {
        // xcap reports points on macOS and physical pixels elsewhere
        #[cfg(target_os = "macos")]
        {
            let _ = win.set_position(tauri::LogicalPosition::new(mx as f64, my as f64));
            let _ = win.set_size(tauri::LogicalSize::new(mw as f64, mh as f64));
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = win.set_position(tauri::PhysicalPosition::new(mx, my));
            let _ = win.set_size(tauri::PhysicalSize::new(mw, mh));
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
async fn overlay_done(app: AppHandle, rect: Option<RegionIn>) {
    if let Some(tx) = shared(&app).overlay.lock().unwrap().as_mut().and_then(|o| o.tx.take()) {
        let _ = tx.send(rect);
    }
}

// ------------------------------------------------------------------ tray + hotkeys
fn build_tray(app: &tauri::App, hk: &Hotkeys) -> tauri::Result<()> {
    let h = app.handle();
    let item = |id: &str, text: String| MenuItem::with_id(h, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        h,
        &[
            &item("full", format!("Capture full screen  ({})", hk.fullscreen))?,
            &item("window", format!("Capture active window  ({})", hk.window))?,
            &item("region", format!("Capture region  ({})", hk.region))?,
            &item("lastRegion", format!("Capture last region  ({})", hk.last_region))?,
            &PredefinedMenuItem::separator(h)?,
            &item("editor", "Open editor".into())?,
            &item("shots", "Open screenshots folder".into())?,
            &item("data", "Open data folder (settings.json)".into())?,
            &PredefinedMenuItem::separator(h)?,
            &item("quit", "Quit".into())?,
        ],
    )?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("ShareV")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "full" | "window" | "region" | "lastRegion" => spawn_capture(app, ev.id().as_ref()),
            "editor" => {
                let a = app.clone();
                tauri::async_runtime::spawn(async move { open_editor(&a, None) });
            }
            "shots" => open_path(&save_dir(&shared(app))),
            "data" => open_path(&shared(app).data_dir),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                let a = tray.app_handle().clone();
                tauri::async_runtime::spawn(async move { open_editor(&a, None) });
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}


// ------------------------------------------------------------------ Windows: PrintScreen via a low-level keyboard hook
// RegisterHotKey (what the global-shortcut plugin uses) cannot reliably claim PrintScreen / Alt+PrintScreen:
// Windows' Snipping Tool and shell own them. A WH_KEYBOARD_LL hook sees the key first and can swallow it.
#[cfg(windows)]
mod winhook {
    use std::sync::OnceLock;
    use tauri::AppHandle;
    use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_MENU, VK_SHIFT, VK_SNAPSHOT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, SetTimer, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx,
        KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN, WM_TIMER,
    };

    pub struct Binding {
        pub ctrl: bool,
        pub alt: bool,
        pub shift: bool,
        pub mode: String,
    }
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static BINDINGS: OnceLock<Vec<Binding>> = OnceLock::new();

    /// Parse e.g. "CommandOrControl+Shift+PrintScreen"; returns None unless the key is PrintScreen.
    pub fn parse(acc: &str, mode: &str) -> Option<Binding> {
        let mut b = Binding { ctrl: false, alt: false, shift: false, mode: mode.to_string() };
        let mut is_ps = false;
        for tok in acc.split('+') {
            match tok.trim().to_ascii_lowercase().as_str() {
                "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" | "commandorctrl" | "cmd" | "command" => b.ctrl = true,
                "alt" | "option" => b.alt = true,
                "shift" => b.shift = true,
                "printscreen" | "prtsc" | "prtscr" | "snapshot" => is_ps = true,
                _ => return None,
            }
        }
        is_ps.then_some(b)
    }

    unsafe fn tap_dummy_key() {
        // A key between Alt-down and Alt-up stops Windows from treating it as a lone Alt tap (menu-bar focus).
        let mk = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0xFF), wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        };
        let inputs = [mk(Default::default()), mk(KEYEVENTF_KEYUP)];
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }

    unsafe extern "system" fn proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            let k = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
            if k.vkCode == VK_SNAPSHOT.0 as u32 {
                let held = |vk: VIRTUAL_KEY| (GetAsyncKeyState(vk.0 as i32) as u16) & 0x8000 != 0;
                let (c, a, s) = (held(VK_CONTROL), held(VK_MENU), held(VK_SHIFT));
                if let Some(b) = BINDINGS.get().and_then(|v| v.iter().find(|b| b.ctrl == c && b.alt == a && b.shift == s)) {
                    let w = wparam.0 as u32;
                    if w == WM_KEYDOWN || w == WM_SYSKEYDOWN {
                        if b.alt {
                            tap_dummy_key();
                        }
                        if let Some(app) = APP.get() {
                            super::spawn_capture(app, &b.mode);
                        }
                    }
                    return LRESULT(1); // swallow down and up so Snipping Tool / the shell never see it
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    pub fn install(app: AppHandle, bindings: Vec<Binding>) {
        if bindings.is_empty() {
            return;
        }
        let _ = APP.set(app);
        let _ = BINDINGS.set(bindings);
        std::thread::spawn(|| unsafe {
            let hmod = GetModuleHandleW(None).ok().map(|h| HINSTANCE(h.0));
            let say = |m: &str| {
                if let Some(app) = APP.get() {
                    super::log(&super::shared(app), m);
                }
            };
            let mut hook = match SetWindowsHookExW(WH_KEYBOARD_LL, Some(proc), hmod, 0) {
                Ok(h) => h,
                Err(e) => {
                    say(&format!("keyboard hook failed: {e}"));
                    return;
                }
            };
            say("keyboard hook installed");
            // Windows silently drops a low-level hook whose callback was ever too slow: put it back every 20 s
            SetTimer(None, 1, 20_000, None);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                if msg.message == WM_TIMER {
                    let _ = UnhookWindowsHookEx(hook);
                    if let Ok(h) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(proc), hmod, 0) {
                        hook = h;
                    }
                    continue;
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

fn log(sh: &Shared, msg: &str) {
    use std::io::Write;
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(sh.data_dir.join("log.txt")) {
        let _ = writeln!(f, "{} {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), msg);
    }
}

fn register_hotkeys(app: &AppHandle, hk: &Hotkeys) {
    let list = [
        (&hk.fullscreen, "full"),
        (&hk.region, "region"),
        (&hk.window, "window"),
        (&hk.last_region, "lastRegion"),
    ];
    // On Windows, PrintScreen combinations go through the low-level hook (see `winhook`).
    #[cfg(windows)]
    let hooked: Vec<winhook::Binding> = list.iter().filter_map(|(acc, mode)| winhook::parse(acc, mode)).collect();
    #[cfg(windows)]
    let hooked_modes: Vec<String> = hooked.iter().map(|b| b.mode.clone()).collect();
    #[cfg(windows)]
    winhook::install(app.clone(), hooked);

    for (acc, mode) in list {
        if acc.is_empty() {
            continue;
        }
        #[cfg(windows)]
        if hooked_modes.iter().any(|m| m == mode) {
            continue;
        }
        let mode = mode.to_string();
        let res = app.global_shortcut().on_shortcut(acc.as_str(), move |app, _sc, ev| {
            if ev.state() == ShortcutState::Pressed {
                spawn_capture(app, &mode);
            }
        });
        if let Err(e) = res {
            log(&shared(app), &format!("could not register hotkey {acc}: {e}"));
        }
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let label = window.label();
                let app = window.app_handle();
                if label == "overlay" {
                    // closed without a selection (e.g. Alt+F4): release the waiting capture
                    if let Some(tx) = shared(app).overlay.lock().unwrap().as_mut().and_then(|o| o.tx.take()) {
                        let _ = tx.send(None);
                    }
                } else {
                    shared(app).editors.lock().unwrap().remove(label);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            capture, editor_init, editor_state, editor_overflow, editor_title, save_svg, export_png, copy_png, open_file,
            open_folder, overlay_init, overlay_ready, overlay_done, ui_load, ui_save, ui_export, ui_import, ocr, copy_text, save_text_file, get_save_settings, set_save_settings, preview_save_path, pick_folder, get_hotkeys, get_capture_opts, set_capture_opts, emoji_list, emoji_save, emoji_delete, emoji_import
        ])
        .setup(|app| {
            let data_dir = resolve_data_dir(app);
            let settings_file = data_dir.join("settings.json");
            let mut settings: Settings = fs::read_to_string(&settings_file)
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_default();
            // the defaults used to be PrintScreen = full screen, Ctrl+PrintScreen = region: swap those, leave custom ones alone
            if settings.hotkeys.fullscreen == "PrintScreen" && settings.hotkeys.region == "CommandOrControl+PrintScreen" {
                settings.hotkeys.fullscreen = "CommandOrControl+PrintScreen".into();
                settings.hotkeys.region = "PrintScreen".into();
            }
            let hk = settings.hotkeys.clone();
            app.manage(Shared {
                data_dir,
                settings: Mutex::new(settings),
                editors: Mutex::new(HashMap::new()),
                overlay: Mutex::new(None),
                busy: AtomicBool::new(false),
                counter: AtomicU32::new(1),
            });
            save_settings(&shared(app.handle()));
            let tray_ok = build_tray(app, &hk).is_ok();
            register_hotkeys(app.handle(), &hk);
            let h = app.handle().clone();
            if !std::env::args().any(|a| a == "--tray") || !tray_ok {
                tauri::async_runtime::spawn(async move { open_editor(&h, None) });
            } else {
                spawn_spare_editor(&h);
            }
            // warm up the region picker so the first PrintScreen is as fast as the rest
            let h2 = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(1500)).await;
                let _ = ensure_overlay(&h2);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ShareV")
        .run(|_app, event| {
            // keep running in the tray after the last window closes
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
