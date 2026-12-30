'use strict';
// Blur boxes: hide a number plate, a face or a name. A box can be moved by hand (keyframes) or follow
// what's under it through the clip. Pictures, videos and stickers on top can follow things too.

const HIDES = [
  ['Blur box', '', { type: 'blur', shape: 'rect', amount: 0.5, feather: 0.12, ar: 2 }],
  ['Blur circle', 'round', { type: 'blur', shape: 'ellipse', amount: 0.5, feather: 0.2, ar: 0.8 }],
  ['Pixelate', 'pix', { type: 'pixel', shape: 'rect', amount: 0.5, feather: 0, ar: 2 }],
];

// Hides what's already been drawn under the box. Strengths are the same as the desktop app's.
Renderer.prototype.drawHide = function drawHide(g, o, u) {
  const { W, H } = this; const e = o.hide;
  const at = placeAt(o, 'over', u);
  const w = Math.max(4, at.w * W); const hh = Math.max(4, w / (e.ar || 1.4));
  const cx = at.x * W; const cy = at.y * H; const r = (at.rot * Math.PI) / 180;
  if (!this.hd) { this.hd = [0, 1].map(() => document.createElement('canvas')); }
  const [A, B] = this.hd;
  const sigma = Math.max(1, e.amount * 0.05 * H); const block = Math.max(2, e.amount * 0.07 * H);
  const pix = e.type === 'pixel';
  // Its part of the picture, turned to match the box, with room round the edges for the blur to draw on.
  const m = pix ? 0 : sigma * 2.5;
  const k = pix ? 1 / block : Math.min(1, 5 / sigma);
  const pw = Math.max(1, Math.round((w + 2 * m) * k)); const ph = Math.max(1, Math.round((hh + 2 * m) * k));
  if (A.width !== pw || A.height !== ph) { A.width = pw; A.height = ph; }
  const a = A.getContext('2d', { alpha: false });
  const paint = (css) => {
    a.setTransform(1, 0, 0, 1, 0, 0); a.filter = css; a.imageSmoothingEnabled = true; a.imageSmoothingQuality = 'high';
    a.translate(pw / 2, ph / 2); a.scale(pw / (w + 2 * m), ph / (hh + 2 * m)); a.rotate(-r); a.translate(-cx, -cy);
    a.drawImage(this.canvas, 0, 0); a.filter = 'none';
  };
  a.setTransform(1, 0, 0, 1, 0, 0); a.fillStyle = '#000'; a.fillRect(0, 0, pw, ph);
  paint('none');
  if (!pix) paint(`blur(${(sigma * k).toFixed(2)}px)`);
  // Cut to shape, with soft edges.
  const bw = Math.max(2, Math.round(w)); const bh = Math.max(2, Math.round(hh));
  if (B.width !== bw || B.height !== bh) { B.width = bw; B.height = bh; }
  const b = B.getContext('2d');
  b.setTransform(1, 0, 0, 1, 0, 0); b.globalCompositeOperation = 'copy'; b.imageSmoothingEnabled = !pix; b.imageSmoothingQuality = 'high';
  b.drawImage(A, (m / (w + 2 * m)) * pw, (m / (hh + 2 * m)) * ph, (w / (w + 2 * m)) * pw, (hh / (hh + 2 * m)) * ph, 0, 0, bw, bh);
  const f = Math.max(0, Math.min(0.5, e.feather || 0)) * Math.min(bw, bh);
  if (f > 0.5 || e.shape === 'ellipse') {
    b.globalCompositeOperation = 'destination-in';
    b.filter = f > 0.5 ? `blur(${(f / 2.5).toFixed(2)}px)` : 'none';
    b.beginPath();
    if (e.shape === 'ellipse') b.ellipse(bw / 2, bh / 2, Math.max(1, bw / 2 - f / 2), Math.max(1, bh / 2 - f / 2), 0, 0, Math.PI * 2);
    else b.rect(f / 2, f / 2, Math.max(1, bw - f), Math.max(1, bh - f));
    b.fill(); b.filter = 'none';
  }
  b.globalCompositeOperation = 'source-over';
  g.save(); g.translate(cx, cy); g.rotate(r); g.drawImage(B, -w / 2, -hh / 2, w, hh);
  // In the editor, an outline shows where the picked box is.
  if (this.hold && App.sel && App.sel.id === o.id && !App.player.playing) {
    g.lineWidth = Math.max(1.5, W / 260); g.setLineDash([W / 60, W / 90]); g.strokeStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 4;
    g.beginPath(); if (e.shape === 'ellipse') g.ellipse(0, 0, w / 2, hh / 2, 0, 0, Math.PI * 2); else g.rect(-w / 2, -hh / 2, w, hh); g.stroke();
  }
  g.restore();
};

Sheets.hideAdd = function hideAdd() {
  const p = App.p;
  if (!p.clips.length) { toast('Add a clip first'); return; }
  App.player.pause();
  openSheet('Blur box', (b) => {
    b.append(h('p', { class: 'hint' }, 'Hides something in your video, like a number plate, a face or an address.'),
      h('div', { class: 'hide-tiles' }, ...HIDES.map(([name, cls, set]) => h('button', { class: 'btn', onClick: () => {
        closeSheet(true);
        // It covers the whole clip under the playhead, so nothing's missed at either end.
        const on = clipsAt(p, App.player.t).pop(); const s = on ? on.start : 0;
        addOver({ hide: { ...set }, start: s, in: 0, out: on ? clipLen(on.clip) : 3, x: 0.5, y: 0.5, w: set.shape === 'ellipse' ? 0.22 : 0.3 });
        toast('Drag it over what to hide and pinch to size it. Then tap Follow to have it move by itself.', 6000);
      } }, h('i', { class: cls }), name))));
  });
};

Sheets.hideLook = function hideLook(o) {
  commit();
  const e = o.hide;
  openSheet('Blur box', (b) => {
    const u = clamp(App.player.t - o.start, 0, overLen(o)); const now = placeAt(o, 'over', u);
    const live = () => changed({ save: false, timeline: false });
    b.append(field('Hide with', chips([['blur', 'Blur'], ['pixel', 'Pixelate']], e.type, (v) => { e.type = v; changed(); })),
      field('Shape', chips([['rect', 'Box'], ['ellipse', 'Circle']], e.shape, (v) => { e.shape = v; changed(); })),
      slider('Strength', { min: 0.1, max: 1, step: 0.01, value: e.amount, format: pct, onInput: (v) => { e.amount = v; live(); } }),
      slider('Size', { min: 0.03, max: 1.5, step: 0.005, value: now.w, format: pct, onInput: (v) => {
        // Every point of its path grows or shrinks together.
        const r = v / Math.max(0.001, placeAt(o, 'over', u).w); o.w *= r; for (const k of o.keys || []) if (k.w != null) k.w *= r; live();
      } }),
      slider('Width', { min: 0.3, max: 6, step: 0.05, value: e.ar, format: (v) => `${v.toFixed(1)}\u00d7`, onInput: (v) => {
        const r = v / e.ar; e.ar = v; o.w *= r; for (const k of o.keys || []) if (k.w != null) k.w *= r; live();
      } }),
      slider('Soft edges', { min: 0, max: 0.5, step: 0.01, value: e.feather || 0, format: (v) => pct(v * 2), onInput: (v) => { e.feather = v; live(); } }));
  }, { tall: true });
};

// ---------- following something in the video
const Follow = {
  FPS: 20, SIDE: 640,

  sheet(o) {
    App.player.pause();
    const u = Keys.local('over', o);
    if (u == null) App.player.seek(o.start + 0.02);
    openSheet('Follow', (b) => {
      const what = o.hide ? 'box' : 'item';
      b.append(h('p', { class: 'hint' }, o.hide ? 'Put the box over what to hide, at a moment when it\u2019s easy to see. Snippy then moves the box with it, before and after that moment.' : 'Put it on top of what it should stick to. Snippy then moves it along with that.'),
        h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); this.run(o); } }, h('span', { html: icon('follow') }), 'Follow what\u2019s under it'),
        h('button', { class: 'btn wide', style: { marginTop: '10px' }, onClick: () => {
          closeSheet(true);
          const at = Keys.local('over', o) || 0;
          commit();
          if (!o.keys || !o.keys.length) o.keys = [{ t: Number(at.toFixed(3)), ...placeAt(o, 'over', at) }];
          changed();
          toast(`Now move the playhead along and drag the ${what} to where it should be. Each time, it remembers, and glides in between.`, 6500);
        } }, h('span', { html: icon('key') }), 'I\u2019ll move it myself'),
        o.keys && o.keys.length ? h('button', { class: 'btn wide', style: { marginTop: '10px' }, onClick: () => { closeSheet(true); const at = placeAt(o, 'over', Keys.local('over', o) || 0); commit(); delete o.keys; Object.assign(o, at); changed(); toast('It stays still now'); } }, 'Stop it moving') : null);
    });
  },

  // Small grey pictures of a video at given times. next(t) gives one; close when done.
  async reader(m) {
    const k = Math.min(1, this.SIDE / Math.max(m.width, m.height)); const W = Math.max(2, Math.round(m.width * k)); const H = Math.max(2, Math.round(m.height * k));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { alpha: false, willReadFrequently: true });
    let src = await FrameSource.open(m).catch(() => null); let v = null;
    const grey = () => { const d = g.getImageData(0, 0, W, H).data; const out = new Uint8Array(W * H); for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return out; };
    const seek = async (t) => {
      if (!v) { v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = await Media.url(m.id); await Media.once(v, 'loadeddata', 20000); }
      await Media.seekTo(v, t); g.drawImage(v, 0, 0, W, H);
    };
    return {
      W, H,
      async next(t) {
        const at = clamp(t, 0, m.duration - 0.02);
        if (src) { try { src.draw(g, await src.at(at), 0, 0, W, H); return grey(); } catch (e) { Log.add('follow: reading', m.name, e); src.close(); src = null; } }
        await seek(at); return grey();
      },
      close() { if (src) src.close(); if (v) { v.removeAttribute('src'); v.load(); } },
    };
  },

  // Tracks the box from source time t0 to t1 (which can be earlier). Gives [{ src, x, y, s }] and whether it got lost.
  async track(R, box, t0, t1, onStep) {
    const dir = t1 >= t0 ? 1 : -1; const n = Math.floor(Math.abs(t1 - t0) * this.FPS) + 1;
    const me = this; let done = 0;
    async function* frames() {
      // Backwards: a second or so at a time is read forwards, then handed over the other way round.
      const size = dir > 0 ? 1 : 24;
      for (let i = 0; i < n; i += size) {
        const idx = Array.from({ length: Math.min(size, n - i) }, (_, k) => i + k);
        const got = new Map();
        for (const k of dir > 0 ? idx : [...idx].reverse()) got.set(k, await R.next(t0 + (dir * k) / me.FPS));
        for (const k of idx) { yield got.get(k); if (++done % 8 === 0) { onStep(8); await sleep(0); } }
      }
    }
    const r = await SnippyTrack.trackFrames(frames(), R.W, R.H, box, { isCancelled: () => Busy.cancelled });
    return { lost: r.lost, points: r.points.map((q) => ({ src: t0 + (dir * q.i) / this.FPS, x: q.x, y: q.y, s: q.s })) };
  },

  async run(o) {
    const p = App.p;
    const T = clamp(App.player.t, o.start, o.start + overLen(o) - 0.01);
    const on = clipsAt(p, T).pop(); const m = on && Media.get(on.clip.mediaId);
    if (!on || !m) { toast('There\u2019s no video under it here'); return; }
    if (m.kind === 'image') { toast('That\u2019s a photo here, so there\u2019s nothing moving to follow'); return; }
    const c = on.clip; const view = App.player.renderer; const { W, H } = view;
    const placed = (u) => view.placement(c.keys && c.keys.length ? placeAt(c, 'clip', u) : c, m.width, m.height);
    const u0 = T - o.start; const here = placeAt(o, 'over', u0);
    const e = o.hide; const om = o.mediaId && Media.get(o.mediaId);
    const bw = here.w * W; const bh = e ? bw / e.ar : om ? (bw * om.height) / om.width : bw * 0.8;
    // Where the box is in the video's own picture.
    const pl = placed(on.u); const dx = here.x * W - pl.cx; const dy = here.y * H - pl.cy; const co = Math.cos(-pl.rot); const si = Math.sin(-pl.rot);
    const sx = (dx * co - dy * si) / pl.w + 0.5; const sy = (dx * si + dy * co) / pl.h + 0.5;
    if (sx < 0 || sx > 1 || sy < 0 || sy > 1) { toast('Put it over something in the video first'); return; }
    const fit = e ? 0.92 : 0.8; const box = { w: Math.min(0.9, (bw * fit) / pl.w), h: Math.min(0.9, (bh * fit) / pl.h) };
    box.x = sx - box.w / 2; box.y = sy - box.h / 2;
    // The first time it's followed both ways; after that, only onwards, so what's already right stays.
    const again = Boolean(o.keys && o.keys.some((k) => k.lin));
    const from = Math.max(on.start, o.start); const to = Math.min(on.start + clipLen(c), o.start + overLen(o));
    const s1 = srcAt(c, to - on.start); const s0 = srcAt(c, from - on.start); const now = on.src;
    const total = Math.max(1, (s1 - now + (again ? 0 : now - s0)) * this.FPS); let did = 0;
    Busy.show('Following it', 'Watching where it goes\u2026'); Previews.hold(true);
    let R = null;
    try {
      R = await this.reader(m);
      const step = (n) => { did += n; Busy.update(Math.min(1, did / total)); };
      const on1 = await this.track(R, box, now, s1 - 0.02, step);
      const back = again || now - s0 < 0.1 ? { points: [], lost: false } : await this.track(R, box, now, s0, step);
      if (App.p !== p) return;
      const all = [...back.points.slice(1).reverse(), ...on1.points];
      if (all.length < 3) { Busy.hide(); toast('Couldn\u2019t follow that. Make the box fit it closely, at a moment when it\u2019s clear, and try again.', 5000); return; }
      // From the video's picture to the frame, as the clip itself may move, zoom or turn.
      let path = all.map((q) => {
        const uc = timeAtSrc(c, q.src); const a = placed(uc); const px = (q.x - 0.5) * a.w; const py = (q.y - 0.5) * a.h; const cs = Math.cos(a.rot); const sn = Math.sin(a.rot);
        return { t: on.start + uc - o.start, x: (a.cx + px * cs - py * sn) / W, y: (a.cy + px * sn + py * cs) / H, s: (q.s * a.w) / pl.w };
      });
      // Small jitters are smoothed over; then only the points that matter are kept.
      path = path.map((q, i) => { if (!i || i === path.length - 1) return q; const a = path[i - 1]; const b = path[i + 1]; return { t: q.t, x: (a.x + 2 * q.x + b.x) / 4, y: (a.y + 2 * q.y + b.y) / 4, s: (a.s + 2 * q.s + b.s) / 4 }; });
      const at0 = path.reduce((x, q) => (Math.abs(q.t - u0) < Math.abs(x.t - u0) ? q : x));
      const keys = SnippyTrack.thinPath(path, 0.0012).map((q) => ({ t: Number(q.t.toFixed(4)), x: Number((here.x + q.x - at0.x).toFixed(5)), y: Number((here.y + q.y - at0.y).toFixed(5)), w: Number((here.w * q.s / at0.s).toFixed(5)), rot: here.rot, opacity: here.opacity, lin: true }));
      Busy.hide();
      commit();
      const a = keys[0].t - 0.03; const b = keys[keys.length - 1].t + 0.03;
      o.keys = [...(o.keys || []).filter((k) => k.t < a || (again ? false : k.t > b)), ...keys].sort((x, y) => x.t - y.t);
      select('over', o.id); changed();
      const end = o.start + keys[keys.length - 1].t; const start = o.start + keys[0].t;
      if (on1.lost && end < to - 0.3) {
        App.player.seek(Math.min(to - 0.05, end + 0.1));
        toast(`It lost track at ${fmt(end, true)}, so ${o.hide ? 'the box' : 'it'} stays put after that. Drag it back over the right spot here and tap Follow to carry on.`, 8000);
      } else if (back.lost && start > from + 0.3) toast(`Following from ${fmt(start, true)}. Before that it couldn\u2019t find it, so check the start.`, 6000);
      else toast('It\u2019s following. Play it through to check nothing shows.', 4500);
    } catch (err) {
      Busy.hide();
      if (err.message !== 'cancelled') { console.error('follow', err); toast(`Couldn\u2019t follow it: ${err.message}`, 5000); }
    } finally { if (R) R.close(); Previews.hold(false); }
  },
};
