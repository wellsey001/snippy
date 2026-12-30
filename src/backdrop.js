'use strict';
// What fills the space around videos and photos that aren't the same shape as the project.
// Shared by the desktop and phone apps, and by the desktop export (ff: the same look in FFmpeg).
//   { mode, blur 0-1, dark 0-1, color, color2, photo (a media id) }
(function () {
  const MODES = [['blur', 'Blurred video'], ['soft', 'Video\u2019s colours'], ['mirror', 'Mirrored'], ['color', 'Plain colour'], ['grad', 'Two colours'], ['photo', 'A photo'], ['none', 'Nothing (black)']];
  const GRADS = [['#7c3aed', '#ec4899'], ['#0ea5e9', '#22c55e'], ['#f97316', '#facc15'], ['#1e3a8a', '#0f172a'], ['#f472b6', '#fde68a'], ['#334155', '#0b0b0f']];
  const COLORS = ['#ffffff', '#111111', '#7c3aed', '#ec4899', '#0ea5e9', '#22c55e', '#facc15', '#f97316', '#ef4444'];
  const num = (v, d) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);

  // Tidies up what was saved (older phone projects have 'blur', 'black' or 'white').
  function norm(bg) {
    const b = typeof bg === 'string' ? { mode: bg === 'black' ? 'none' : bg === 'white' ? 'color' : bg, color: bg === 'white' ? '#ffffff' : undefined } : bg || {};
    return { mode: MODES.some((m) => m[0] === b.mode) ? b.mode : 'none', blur: num(b.blur, 0.5), dark: num(b.dark, 0.35), color: hex(b.color, '#7c3aed'), color2: hex(b.color2, '#ec4899'), photo: b.photo || null };
  }

  // With something hidden in the project (a blur box), the background mustn't show it again: always well blurred.
  function guard(bg, hiding) {
    const b = norm(bg);
    if (hiding && (b.mode === 'mirror' || b.mode === 'blur')) { b.mode = 'blur'; b.blur = Math.max(0.5, b.blur); }
    return b;
  }

  const moving = (b) => b.mode === 'blur' || b.mode === 'soft' || b.mode === 'mirror';
  // How soft: a share of the frame's shorter side. And how far it's enlarged, so its edges stay filled.
  const sigma = (b) => (b.mode === 'soft' ? 0.17 : 0.008 + 0.06 * b.blur);
  const grow = (b) => Math.min(1.4, 1 + 4 * sigma(b));

  let small = null;
  // Fills W×H on g. src: { el, w, h }, the picture being shown. css: its colour filter. photo: a loaded image.
  function draw(g, W, H, src, bg, { css = '', photo = null, dx = 0, dy = 0 } = {}) {
    const b = norm(bg);
    g.save();
    g.filter = 'none';
    g.translate(dx, dy);
    if (b.mode === 'color' || (b.mode === 'photo' && !photo)) { g.fillStyle = b.mode === 'photo' ? '#000' : b.color; g.fillRect(0, 0, W, H); } else if (b.mode === 'grad') {
      const l = g.createLinearGradient(0, 0, W * 0.35, H); l.addColorStop(0, b.color); l.addColorStop(1, b.color2);
      g.fillStyle = l; g.fillRect(0, 0, W, H);
    } else if (b.mode === 'photo') {
      const w = photo.naturalWidth || photo.width; const h = photo.naturalHeight || photo.height; const s = Math.max(W / w, H / h);
      g.imageSmoothingQuality = 'high';
      g.drawImage(photo, (W - w * s) / 2, (H - h * s) / 2, w * s, h * s);
    } else if (b.mode === 'blur' || b.mode === 'soft') {
      // Blurred at a small size, where it's quick, then stretched: smooth, as only what's already soft is enlarged.
      if (!small) { small = document.createElement('canvas'); }
      const s = sigma(b); const side = Math.round(Math.min(300, Math.max(32, 5 / s)));
      const k = side / Math.min(W, H); const w = Math.max(2, Math.round(W * k)); const h = Math.max(2, Math.round(H * k));
      if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
      const x = small.getContext('2d', { alpha: false });
      const c = Math.max(w / src.w, h / src.h) * grow(b); const at = [(w - src.w * c) / 2, (h - src.h * c) / 2, src.w * c, src.h * c];
      const tone = `${css && css !== 'none' ? css : ''} brightness(${(1 - b.dark).toFixed(3)})`.trim();
      x.imageSmoothingQuality = 'high';
      x.filter = tone; x.drawImage(src.el, ...at);
      x.filter = `${tone} blur(${(s * side).toFixed(2)}px)`; x.drawImage(src.el, ...at);
      x.filter = 'none';
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(small, 0, 0, W, H);
    } else if (b.mode === 'mirror') {
      const c = Math.min(W / src.w, H / src.h); const w = src.w * c; const h = src.h * c; const tall = H - h > W - w;
      g.beginPath(); g.rect(0, 0, W, H); g.clip();
      g.filter = `${css && css !== 'none' ? css : ''} brightness(${(1 - b.dark).toFixed(3)})`.trim();
      for (let n = -2; n <= 2; n++) {
        const cx = W / 2 + (tall ? 0 : n * w); const cy = H / 2 + (tall ? n * h : 0);
        if (cx + w / 2 <= 0 || cx - w / 2 >= W || cy + h / 2 <= 0 || cy - h / 2 >= H) continue;
        g.save(); g.translate(cx, cy); if (n % 2) g.scale(tall ? 1 : -1, tall ? -1 : 1);
        g.drawImage(src.el, -w / 2 - 0.5, -h / 2 - 0.5, w + 1, h + 1); g.restore();
      }
    } else { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); }
    g.restore();
  }

  // The same for the moving kinds as an FFmpeg chain, from the picture fitted inside W×H. tall: the space is
  // above and below. tag keeps the labels apart.
  function ff(bg, W, H, { tall = true, tag = 'bd' } = {}) {
    const b = norm(bg); const even = (n) => Math.max(2, Math.round(n / 2) * 2); const d = (1 - b.dark).toFixed(3);
    const dark = `format=gbrp,colorchannelmixer=rr=${d}:gg=${d}:bb=${d}`;
    if (b.mode === 'mirror') {
      return `${dark},split[${tag}1][${tag}2];[${tag}2]${tall ? 'vflip' : 'hflip'},split[${tag}3][${tag}4];[${tag}1]split=3[${tag}5][${tag}6][${tag}7];` +
        `[${tag}5][${tag}3][${tag}6][${tag}4][${tag}7]${tall ? 'vstack' : 'hstack'}=inputs=5,scale=${W}:${H}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${W}:${H},setsar=1`;
    }
    const s = sigma(b); const side = Math.min(300, Math.max(32, 5 / s)); const k = side / Math.min(W, H);
    const w = even(W * k); const h = even(H * k); const z = grow(b);
    return `scale=${even(w * z)}:${even(h * z)}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${w}:${h},${dark},gblur=sigma=${(s * side).toFixed(2)}:steps=3,scale=${W}:${H}:flags=bicubic,setsar=1`;
  }

  const api = { MODES, GRADS, COLORS, norm, guard, moving, draw, ff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyBackdrop = api;
}());
