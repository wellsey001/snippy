'use strict';
// Small helpers used everywhere in the phone app.

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = (p = 'x') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

// h('div', { class: 'x', onClick() {} }, child, 'text', [more]) → element
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}

// 0:07, 1:05, or 0:07.4 with tenths
function fmt(t, tenths = false) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return `${m}:${ss}`;
}

let toastTimer = null;
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 250); }, ms);
}

const buzz = (ms = 8) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* none */ } };

// A Capacitor plugin when running as the Android app, or null in a browser.
function nativePlugin(name) {
  const C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return null;
  try { return C.registerPlugin ? C.registerPlugin(name) : (C.Plugins && C.Plugins[name]) || null; } catch { return null; }
}

// Icons (simple line drawings, 24×24).
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/>',
  undo: '<path d="M9 7H5V3"/><path d="M5 7a8 8 0 1 1-1 7"/>',
  redo: '<path d="M15 7h4V3"/><path d="M19 7a8 8 0 1 0 1 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  split: '<path d="M12 3v18"/><path d="M5 8l-3 4 3 4M19 8l3 4-3 4"/>',
  speed: '<path d="M12 21a9 9 0 1 1 9-9"/><path d="M12 12l5-4"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  filter: '<circle cx="9" cy="10" r="5"/><circle cx="15" cy="10" r="5"/><circle cx="12" cy="15" r="5"/>',
  wand: '<path d="M4 20L16 8M14 4v3M18 6h3M19 10v3M11 3h2"/><path d="M15 7l2 2"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 12h4M13 12h4M7 15h7"/>',
  canvas: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M3 8h3M18 16h3"/>',
  transition: '<path d="M4 6h7v12H4zM13 6h7v12h-7z"/><path d="M11 12h2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  fade: '<path d="M3 18h18"/><path d="M3 18L9 6l6 12"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  freeze: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3.5l3 3 3-3M9 20.5l3-3 3 3"/>',
  fixsound: '<path d="M3 12h2l2-6 3 13 3-10 2 5h2"/><path d="M19 4v5M16.500 6.500h5"/>',
  pauses: '<path d="M3 8v8M7 6v12M17 6v12M21 8v8"/><path d="M12 4v3M12 10v4M12 17v3"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.600-5.900L4 8.500"/><path d="M4 4v4.500h4.500M12 8v4.500l3 2"/>',
  film: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="M15 10.500l6-3.500v10l-6-3.500"/>',
  flip: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 4v4h-4M20 15a8 8 0 0 1-14 3l-2-2M4 20v-4h4"/>',
  board: '<rect x="3" y="4" width="7" height="7" rx="1.500"/><rect x="14" y="4" width="7" height="7" rx="1.500"/><path d="M3 15h7M3 19h5M14 15h7M14 19h5"/>',
  tpl: '<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="M3 9h18M9 9v11"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  person: '<circle cx="12" cy="8.500" r="3.500"/><path d="M5.500 19.500c.8-3.700 3.300-5.500 6.500-5.500s5.700 1.800 6.500 5.500"/><path d="M3 7V4h3M18 4h3v3M3 17v3M21 17v3"/>',
  backdrop: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 8.500h18M3 15.500h18"/><path d="M7 3.500 4 6.500M13 3.500l-5 5M19 3.500l-5 5M9 15.500l-4.500 4.500M15 15.500l-5 5M20.500 16l-4.500 4.500"/>',
  hide: '<rect x="3" y="6" width="18" height="12" rx="3" stroke-dasharray="3 2.500"/><path d="M7.500 10.500h.01M12 10.500h.01M16.500 10.500h.01M7.500 13.800h.01M12 13.800h.01M16.500 13.800h.01" stroke-width="2.600"/>',
  follow: '<circle cx="12" cy="12" r="6.500"/><circle cx="12" cy="12" r="1.500"/><path d="M12 2.500v4M12 17.500v4M2.500 12h4M17.500 12h4"/>',
  recap: '<rect x="3.500" y="5" width="17" height="15.500" rx="3"/><path d="M3.500 9.500h17M8 3v4M16 3v4"/><path d="M10.300 12.300v5l4-2.500z"/>',
  flag: '<path d="M5 21V4M5 4h12l-2.5 4L17 12H5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  shuffle: '<path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.8 0 3-1.3 4-3M13.5 10c1-1.7 2.2-3 4-3H21"/><path d="M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>',
  sort: '<path d="M7 4v16M7 20l-3-3M7 20l3-3M13 6h8M13 12h6M13 18h4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  layers: '<path d="M12 4 3 9l9 5 9-5zM4 14l8 4.5 8-4.5"/>',
  key: '<path d="M12 4l7 8-7 8-7-8z"/>',
  rewind: '<path d="M12 6l-8 6 8 6zM20 6l-8 6 8 6z"/>',
  dip: '<path d="M3 7h5c2 0 2 10 4 10s2-10 4-10h5"/>',
  swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/>',
  share: '<path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/><circle cx="12" cy="12" r="6.4"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 8"/>',
  left: '<path d="M14 6l-6 6 6 6"/>',
  right: '<path d="M10 6l6 6-6 6"/>',
  reset: '<path d="M4 12a8 8 0 1 0 3-6.3"/><path d="M4 4v5h5"/>',
  beat: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>',
};
function icon(name, size = 22) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}
