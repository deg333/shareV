'use strict';
// Bridges the editor/overlay pages to the Rust backend (src-tauri/src/main.rs).
// Exposes the same `window.api` surface the pages expect.
(() => {
  if (window.api || !window.__TAURI__) return; // tests stub window.api; plain browsers have no Tauri
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const myLabel = () => {
    try { return window.__TAURI__.webviewWindow.getCurrentWebviewWindow().label; } catch { /* older API */ }
    try { return window.__TAURI_INTERNALS__.metadata.currentWindow.label; } catch { return ''; }
  };
  window.api = {
    capture: (mode) => invoke('capture', { mode }),
    init: () => invoke('editor_init'),
    // `listen` hears events sent to ANY window (emit_to is not a filter for it), so every payload carries its target label
    // and only the window it is meant for may act on it. Without this a capture was loaded into every open editor.
    onLoad: (cb) => listen('editor-load', (e) => { const me = myLabel(); if (!e.payload || !e.payload.label || !me || e.payload.label === me) cb(e.payload); }),
    setEmpty: (empty) => invoke('editor_state', { empty }),
    overflow: (dataURL) => invoke('editor_overflow', { dataUrl: dataURL }),
    setTitle: (title) => invoke('editor_title', { title }),
    saveSvg: (svg, saveAs) => invoke('save_svg', { svg, saveAs: !!saveAs }),
    exportPng: (dataUrl) => invoke('export_png', { dataUrl }),
    copyPng: (dataUrl) => invoke('copy_png', { dataUrl }),
    openFile: () => invoke('open_file'),
    openFolder: () => invoke('open_folder'),
    getSaveSettings: () => invoke('get_save_settings'),
    setSaveSettings: (settings) => invoke('set_save_settings', { settings }),
    previewSavePath: (settings) => invoke('preview_save_path', { settings }),
    pickFolder: () => invoke('pick_folder'),
    ocr: (dataUrl) => invoke('ocr', { dataUrl }),
    copyText: (text) => invoke('copy_text', { text }),
    emojiList: () => invoke('emoji_list'),
    emojiSave: (name, svg) => invoke('emoji_save', { name, svg }),
    emojiDelete: (file) => invoke('emoji_delete', { file }),
    emojiImport: () => invoke('emoji_import'),
    saveFile: (defaultName, ext, filterName, content) => invoke('save_text_file', { defaultName, ext, filterName, content }),
    getHotkeys: () => invoke('get_hotkeys'),
    getCaptureOpts: () => invoke('get_capture_opts'),
    setCaptureOpts: (delay, includeSelf) => invoke('set_capture_opts', { delay, includeSelf }),
    onTick: (cb) => listen('capture-tick', (e) => cb(e.payload)),
    loadUi: () => invoke('ui_load'),
    saveUi: (json) => invoke('ui_save', { json }),
    exportUi: (json) => invoke('ui_export', { json }),
    importUi: () => invoke('ui_import'),
    onOverlayPending: (cb) => listen('overlay-pending', () => cb()),
    overlayReady: () => invoke('overlay_ready'),
    overlayInit: () => invoke('overlay_init'),
    overlayDone: (rect) => invoke('overlay_done', { rect: rect ? { ...rect, vw: window.innerWidth } : null }),
  };
})();
