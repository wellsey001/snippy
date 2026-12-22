'use strict';
// Draws a frame of the project. The same code draws the preview and the export, so the export
// always looks exactly like the preview.

class Renderer {
  // hold (the preview): while the next video is still opening, its last good picture stays up instead of black.
  // light (the preview): plays the small preview copies where there are any.
  constructor(W, H, { muted = false, hold = false, light = false } = {}) {
    this.light = light;
    this.useLight = new Set(); // files whose original wouldn't open here (the export uses their small copy)
    this.max = Renderer.MAX_PLAYERS;
    this.direct = new Map(); // clip id → pictures read straight from its file (exports)
    this.hold = hold ? document.createElement('canvas') : null;
    this.held = false;
    this.W = W; this.H = H;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.layer = document.createElement('canvas');
    this.layer.width = W; this.layer.height = H;
    this.lctx = this.layer.getContext('2d');
    this.fx = null;
    this.muted = muted;
    this.pool = []; // { el, mediaId, clipId, used }
    this.images = new Map();
    this.box = $('#mediaBox') || document.body;
  }

  resize(W, H) {
    if (this.W === W && this.H === H) return;
    this.W = W; this.H = H;
    this.canvas.width = W; this.canvas.height = H;
    this.layer.width = W; this.layer.height = H;
    this.held = false;
  }

  destroy() {
    for (const d of this.direct.values()) d.src.close();
    this.direct.clear();
    for (const s of this.pool) { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); s.el.remove(); }
    this.pool = [];
  }

  srcFor(id) { return this.light || this.useLight.has(id) ? Media.previewUrl(id) : Media.url(id); }

  image(m) {
    if (!this.images.has(m.id)) {
      const img = new Image();
      img.onload = () => window.dispatchEvent(new Event('snippy-redraw'));
      Media.url(m.id).then((u) => { img.src = u; });
      this.images.set(m.id, img);
    }
    return this.images.get(m.id);
  }

  // The video element showing a clip (elements are shared out between clips as needed).
  elementFor(clip, keep = []) {
    let s = this.pool.find((x) => x.clipId === clip.id);
    if (s) { s.used = performance.now(); return s.el; }
    const busy = new Set(keep);
    s = this.pool.filter((x) => !busy.has(x.clipId)).sort((a, b) => (a.mediaId === clip.mediaId ? -1 : b.mediaId === clip.mediaId ? 1 : a.used - b.used))[0];
    if (!s && this.pool.length < this.max) {
      const el = document.createElement('video');
      el.playsInline = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
      el.setAttribute('playsinline', '');
      el.muted = this.muted;
      this.box.append(el);
      s = { el, mediaId: null, clipId: null, used: 0 };
      this.pool.push(s);
    }
    if (!s) s = this.pool.sort((a, b) => a.used - b.used)[0];
    if (s.mediaId !== clip.mediaId) {
      s.mediaId = clip.mediaId;
      s.since = performance.now();
      s.el.pause();
      this.srcFor(clip.mediaId).then((u) => { if (s.mediaId === clip.mediaId) { s.el.src = u; s.el.load(); } });
    }
    s.clipId = clip.id;
    s.used = performance.now();
    return s.el;
  }
  pausedAll(except = []) {
    for (const s of this.pool) if (!except.includes(s.el) && !s.el.paused) s.el.pause();
  }

  // Players not needed now let go of their video, so the phone's few hardware decoders are free
  // for the ones on screen and coming up.
  release(keepEls, now = performance.now(), force = false) {
    for (const s of this.pool) {
      if (keepEls.includes(s.el) || !s.mediaId || (!force && now - s.used < 1000)) continue;
      s.el.pause();
      s.el.removeAttribute('src');
      s.el.load();
      s.mediaId = null; s.clipId = null;
    }
  }

  // A player that hasn't shown a picture a few seconds after being given its video is stuck (out of
  // decoders): it's swapped for a fresh one. Gives back the swapped entries.
  unstick(now = performance.now()) {
    const out = [];
    for (const s of this.pool) {
      if (!s.mediaId || s.el.readyState >= 2 || now - (s.since || now) < 3000) continue;
      this.renew(s, now);
      out.push(s);
    }
    return out;
  }

  // A fresh player in place of the one showing el (for a stuck one). Gives back the new element.
  renewEl(el) {
    const s = this.pool.find((x) => x.el === el);
    if (!s) return el;
    this.renew(s);
    return s.el;
  }

  renew(s, now = performance.now()) {
    const old = s.el;
    old.pause(); old.removeAttribute('src'); old.load(); old.remove();
    const el = document.createElement('video');
    el.playsInline = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
    el.setAttribute('playsinline', '');
    el.muted = this.muted;
    this.box.append(el);
    s.el = el;
    s.since = now;
    const id = s.mediaId;
    this.srcFor(id).then((u) => { if (s.mediaId === id && s.el === el) { el.src = u; el.load(); } });
  }

  // Where a picture of size sw×sh sits in the frame, with the clip's zoom, position and turn.
  placement(c, sw, sh) {
    const { W, H } = this;
    const fit = Math.min(W / sw, H / sh);
    const z = (c.zoom || 1) * fit;
    return { w: sw * z, h: sh * z, cx: W / 2 + (c.x || 0) * W, cy: H / 2 + (c.y || 0) * H, rot: ((c.rot || 0) * Math.PI) / 180 };
  }

  sourceOf(c) {
    const m = Media.get(c.mediaId);
    if (!m) return null;
    if (m.kind === 'image') {
      const img = this.image(m);
      return img.complete && img.naturalWidth ? { el: img, w: img.naturalWidth, h: img.naturalHeight } : null;
    }
    const d = this.direct.get(c.id);
    if (d && d.pic) return { el: d.pic, w: d.src.w, h: d.src.h };
    const s = this.pool.find((x) => x.clipId === c.id);
    if (!s || s.el.readyState < 2 || !s.el.videoWidth) return null;
    return { el: s.el, w: s.el.videoWidth, h: s.el.videoHeight };
  }

  // Draws one clip (background, picture, colour, effect) onto g. tr: { dx, dy, scale, alpha, blur }.
  drawClip(g, p, c, u, tr = {}) {
    const { W, H } = this;
    const src = this.sourceOf(c);
    if (!src) return false;
    // What the people in it are doing with the background (person.js).
    const rec = wantsPerson(p, c) ? this.person(c, src) : null;
    const newFx = Boolean(c.fx && SnippyFx.isNew(c.fx));
    const target = newFx || (rec && ((tr.alpha ?? 1) < 1 || SnippyAnims.has(c))) ? this.lctx : g;
    if (target === this.lctx) { this.lctx.setTransform(1, 0, 0, 1, 0, 0); this.lctx.fillStyle = '#000'; this.lctx.fillRect(0, 0, W, H); }
    const look = (LOOKS.find((l) => l.id === c.look) || LOOKS[0]).css;
    const adj = c.adj || {};
    const adjCss = [adj.b ? `brightness(${(1 + adj.b).toFixed(3)})` : '', adj.c ? `contrast(${(1 + adj.c).toFixed(3)})` : '', adj.s ? `saturate(${(1 + adj.s).toFixed(3)})` : ''].join(' ');
    const fxCss = c.fx && !SnippyFx.isNew(c.fx) ? classicFilter(c.fx, u) : '';
    const colour = `${look} ${adjCss} ${fxCss}`.trim();
    const [ox, oy] = c.fx && !SnippyFx.isNew(c.fx) ? classicOffset(c.fx, u, H) : [0, 0];
    const scale = tr.scale || 1;
    const blur = tr.blur || 0;
    // The clip's animation (shared/anims.js): zooms, slides, spins, shakes and fades.
    const an = SnippyAnims.has(c) ? SnippyAnims.at(c, u, clipLen(c)) : null;
    const alpha = (tr.alpha ?? 1) * (an ? an.a : 1);
    const t = target;
    t.save();
    if (target === g) t.globalAlpha = alpha;
    // Background behind a picture that doesn't fill the frame.
    const at = c.keys && c.keys.length ? placeAt(c, 'clip', u) : c;
    const pl = this.placement(at, src.w, src.h);
    if (an) { pl.w *= an.z; pl.h *= an.z; pl.cx += an.x * W; pl.cy += an.y * H; pl.rot += (an.r * Math.PI) / 180; }
    const fills = pl.w >= W - 1 && pl.h >= H - 1 && !at.rot && !at.x && !at.y;
    if (!fills) {
      if (p.bg === 'blur') {
        // A soft blurred copy behind: drawn tiny, then stretched (much quicker than a blur filter).
        if (!this.bg) { this.bg = document.createElement('canvas'); this.bgx = this.bg.getContext('2d'); }
        const bw = Math.max(8, Math.round(W / 24));
        const bh = Math.max(8, Math.round(H / 24));
        if (this.bg.width !== bw || this.bg.height !== bh) { this.bg.width = bw; this.bg.height = bh; }
        const cover = Math.max(bw / src.w, bh / src.h) * 1.08;
        this.bgx.filter = `brightness(0.62) ${colour}`.trim();
        this.bgx.drawImage(src.el, (bw - src.w * cover) / 2, (bh - src.h * cover) / 2, src.w * cover, src.h * cover);
        t.filter = 'none';
        t.imageSmoothingEnabled = true;
        t.imageSmoothingQuality = 'high';
        t.drawImage(this.bg, tr.dx || 0, tr.dy || 0, W, H);
      } else {
        t.filter = 'none';
        t.fillStyle = p.bg === 'white' ? '#fff' : '#000';
        t.fillRect(tr.dx || 0, tr.dy || 0, W, H);
      }
    }
    const put = (el) => {
      t.save();
      t.translate(pl.cx + (tr.dx || 0) + ox, pl.cy + (tr.dy || 0) + oy);
      if (scale !== 1) t.scale(scale, scale);
      if (pl.rot) t.rotate(pl.rot);
      t.drawImage(el, -pl.w / 2, -pl.h / 2, pl.w, pl.h);
      t.restore();
    };
    if (rec) {
      this.drawPeople(t, p, c, rec, colour, put, (fn) => { t.save(); t.filter = 'none'; t.translate(tr.dx || 0, tr.dy || 0); fn(); t.restore(); }, this.now);
      this.behindDone = true;
    } else {
      t.filter = `${colour} ${blur ? `blur(${blur.toFixed(1)}px)` : ''}`.trim() || 'none';
      put(src.el);
    }
    t.restore();
    if (target === this.lctx && !newFx) {
      if (c.fx === 'grain' || c.fx === 'vhs' || c.fx === 'oldfilm') classicFx(this.lctx, c.fx, W, H, u);
      g.save(); g.globalAlpha = alpha; g.drawImage(this.layer, 0, 0, W, H); g.restore();
    } else if (target === this.lctx) {
      if (c.fx === 'grain' || c.fx === 'vhs' || c.fx === 'oldfilm') classicFx(this.lctx, c.fx, W, H, u);
      if (!this.fx) this.fx = new FxRunner();
      const out = this.fx.ok ? this.fx.run(this.layer, [fxPass(p, c.fx, c.fxK, u, clipLen(c), this.clipStart(p, c))]) : this.layer;
      g.save();
      g.globalAlpha = alpha;
      g.drawImage(out, 0, 0, W, H);
      g.restore();
    } else if (c.fx === 'grain' || c.fx === 'vhs' || c.fx === 'oldfilm') {
      classicFx(g, c.fx, W, H, u);
    }
    return true;
  }

  // Pictures, videos and emoji on top of the video. True if it could be drawn.
  drawOver(g, o, u) {
    const { W, H } = this;
    const at = placeAt(o, 'over', u);
    const an = SnippyAnims.has(o) ? SnippyAnims.at(o, u, overLen(o)) : { z: 1, x: 0, y: 0, r: 0, a: 1 };
    let src = o.emoji ? null : this.sourceOf(o);
    if (!o.emoji && !src) return false;
    const rec = src && o.cut ? this.person(o, src) : null;
    if (rec) src = { ...src, el: rec.person };
    const w = at.w * W * an.z;
    g.save();
    g.globalAlpha = clamp(at.opacity * an.a, 0, 1);
    g.translate((at.x + an.x) * W, (at.y + an.y) * H);
    if (at.rot || an.r) g.rotate(((at.rot + an.r) * Math.PI) / 180);
    if (o.emoji) {
      g.font = `${w * 0.8}px "Noto Color Emoji", "Segoe UI Emoji", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(o.emoji, 0, w * 0.04);
    } else {
      const hh = (w * src.h) / src.w;
      if (o.round) { g.beginPath(); if (o.round === 'circle') g.arc(0, 0, Math.min(w, hh) / 2, 0, Math.PI * 2); else g.roundRect(-w / 2, -hh / 2, w, hh, Math.min(w, hh) * 0.12); g.clip(); }
      g.drawImage(src.el, -w / 2, -hh / 2, w, hh);
    }
    g.restore();
    return true;
  }

  clipStart(p, c) {
    const i = p.clips.indexOf(c);
    return clipStarts(p)[i] || 0;
  }

  // Draws the whole frame at time t onto the canvas.
  frame(p, t, { texts = true, hideText = null } = {}) {
    const { W, H, ctx } = this;
    this.now = t; this.hideText = hideText; this.behindDone = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const starts = clipStarts(p);
    const on = clipsAt(p, t, starts);
    let drawn = true;
    if (on.length === 2) drawn = this.transition(p, on[0], on[1], t);
    else if (on.length === 1) drawn = this.drawClip(ctx, p, on[0].clip, on[0].u);
    if (this.hold && on.length) {
      if (drawn) {
        if (this.hold.width !== W || this.hold.height !== H) { this.hold.width = W; this.hold.height = H; }
        this.hold.getContext('2d').drawImage(this.canvas, 0, 0);
        this.held = true;
      } else if (this.held) ctx.drawImage(this.hold, 0, 0, W, H);
    }
    // Effects on the timeline, over everything underneath.
    const passes = p.effects.filter((e) => t >= e.start && t < e.start + e.dur && SnippyFx.isNew(e.effect))
      .map((e) => fxPass(p, e.effect, e.k, t - e.start, e.dur, e.start));
    if (passes.length) {
      if (!this.fx) this.fx = new FxRunner();
      if (this.fx.ok) ctx.drawImage(this.fx.run(this.canvas, passes), 0, 0, W, H);
    }
    for (const o of p.overlays || []) if (t >= o.start && t < o.start + overLen(o)) this.drawOver(ctx, o, t - o.start);
    // Text and captions on top.
    if (texts) {
      for (const x of p.texts) {
        if (x.id === hideText || (x.behind && this.behindDone) || t < x.start || t >= x.start + x.dur) continue;
        ctx.save();
        try { drawCaption(ctx, W, H, x, t - x.start); } catch (err) { console.warn(err); }
        ctx.restore();
      }
    }
    // Fade to black at the very end, if asked.
    const end = videoLen(p);
    if (p.endFade && t > end - p.endFade) {
      ctx.fillStyle = `rgba(0,0,0,${clamp((t - (end - p.endFade)) / p.endFade, 0, 1)})`;
      ctx.fillRect(0, 0, W, H);
    }
    return this.canvas;
  }

  transition(p, a, b, t) {
    const { W, H, ctx } = this;
    const ov = overlapOf(p, b.i) || 0.0001;
    const q = clamp((t - b.start) / ov, 0, 1);
    const e = q < 0.5 ? 2 * q * q : 1 - (-2 * q + 2) ** 2 / 2; // ease in and out
    const type = b.clip.transitionType;
    let ok = true;
    const A = (tr) => { ok = this.drawClip(ctx, p, a.clip, a.u, tr) && ok; };
    const B = (tr) => { ok = this.drawClip(ctx, p, b.clip, b.u, tr) && ok; };
    if (type === 'dip' || type === 'flash') {
      if (q < 0.5) A(); else B();
      ctx.fillStyle = type === 'dip' ? '#000' : '#fff';
      ctx.globalAlpha = 1 - Math.abs(q * 2 - 1);
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    } else if (type === 'slide') {
      A({ dx: -e * W }); B({ dx: (1 - e) * W });
    } else if (type === 'whip') {
      const bl = Math.sin(q * Math.PI) * Math.min(W, H) / 30;
      A({ dx: -e * W, blur: bl }); B({ dx: (1 - e) * W, blur: bl });
    } else if (type === 'zoom') {
      A({ scale: 1 + e * 0.6, alpha: 1 }); B({ scale: 0.7 + 0.3 * e, alpha: e });
    } else if (type === 'wipe') {
      A();
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * e, H); ctx.clip(); B(); ctx.restore();
    } else {
      A(); B({ alpha: e });
    }
    return ok;
  }
}
Renderer.MAX_PLAYERS = 3;

// One effect pass for the GL runner: with the beat pulse worked out from the music on the timeline.
function fxPass(p, id, k, t, dur, start) {
  const all = timelineBeats(p);
  const beats = all.length ? SnippyFx.beatList(all.map((b) => b - start), dur) : null;
  return { id, k: k ?? SnippyFx.DEFAULT_K, t, dur, env: SnippyFx.envAt(beats, t), bc: SnippyFx.countAt(beats, t) };
}
