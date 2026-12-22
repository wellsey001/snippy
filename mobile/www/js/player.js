'use strict';
// The preview: plays the project, keeping the videos and music in step.
// While music plays, the music keeps time and the pictures follow it (so the music never jumps).

class Player {
  constructor(host, onTime) {
    this.host = host;
    this.onTime = onTime;
    this.p = null;
    this.t = 0;
    this.playing = false;
    this.renderer = null;
    this.audioEls = new Map();
    // Clips whose noise has been cleaned play the cleaned copy alongside the silent picture.
    this.cleanEls = new Map();
    window.addEventListener('snippy-clean', (e) => { for (const map of [this.audioEls, this.cleanEls]) for (const [k, el] of map) if (el.mediaId === e.detail) { el.pause(); map.delete(k); } });
    this.pending = new Map(); // element → source time wanted once it finishes seeking
    this.last = performance.now();
    this.dirty = true;
    this.hideText = null;
    window.addEventListener('snippy-redraw', () => { this.dirty = true; });
    const loop = () => { this.tick(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setProject(p) {
    this.p = p;
    const short = Math.min(720, Math.round(Math.min(screen.width, screen.height) * (window.devicePixelRatio || 1)));
    const { W, H } = frameSize(p.aspect, clamp(short, 360, 540));
    if (!this.renderer) {
      this.renderer = new Renderer(W, H, { hold: true, light: true });
      this.renderer.canvas.className = 'preview-canvas';
      this.host.append(this.renderer.canvas);
    } else this.renderer.resize(W, H);
    this.t = clamp(this.t, 0, Math.max(0, videoLen(p) - 0.001));
    this.dirty = true;
  }

  changed() { this.dirty = true; this.syncElements(false, true); }

  play() {
    if (!this.p || !this.p.clips.length) return;
    if (this.t >= videoLen(this.p) - 0.05) this.t = 0;
    this.playing = true;
    this.last = performance.now();
    this.syncElements(true, true);
    document.body.classList.add('is-playing');
  }
  pause() {
    this.playing = false;
    if (this.renderer) this.renderer.pausedAll();
    for (const el of this.audioEls.values()) el.pause();
    for (const el of this.cleanEls.values()) el.pause();
    document.body.classList.remove('is-playing');
    this.dirty = true;
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  seek(t) {
    if (!this.p) return;
    this.t = clamp(t, 0, Math.max(0, videoLen(this.p) - 0.001));
    this.syncElements(this.playing, true);
    this.dirty = true;
  }

  // The clips playing (or about to) and where each of their videos should be.
  wanted(t) {
    const p = this.p;
    const starts = clipStarts(p);
    const on = clipsAt(p, t, starts);
    const out = on.map((x) => ({ ...x }));
    // The next clip gets its video ready a moment before it starts (videos only: photos need no player).
    const lastOn = on[on.length - 1];
    if (lastOn && lastOn.i + 1 < p.clips.length) {
      const ni = lastOn.i + 1;
      const c = p.clips[ni];
      const m = Media.get(c.mediaId);
      if (starts[ni] - t < 2 && m && m.kind === 'video') out.push({ i: ni, clip: c, start: starts[ni], u: 0, src: c.in, upcoming: true });
    }
    const main = out.slice(0, Renderer.MAX_PLAYERS);
    // Overlay videos showing (or about to), two at most.
    const over = (p.overlays || []).filter((o) => { const m = o.mediaId && Media.get(o.mediaId); return m && m.kind === 'video' && t > o.start - 1.5 && t < o.start + overLen(o); }).slice(0, 2)
      .map((o) => ({ i: -1, over: true, clip: o, start: o.start, u: Math.max(0, t - o.start), src: o.in + Math.max(0, t - o.start), upcoming: t < o.start }));
    if (this.renderer) this.renderer.max = Renderer.MAX_PLAYERS + over.length;
    return [...main, ...over];
  }

  setTime(el, src) {
    if (el.seeking) { this.pending.set(el, src); return; }
    if (el.readyState < 1) {
      // Not loaded yet: go there as soon as it is.
      if (!el._snippyWait) { el._snippyWait = true; el.addEventListener('loadedmetadata', () => { el._snippyWait = false; this.dirty = true; this.syncElements(this.playing, true); }, { once: true }); }
      return;
    }
    try { el.currentTime = src; } catch { /* not ready yet */ }
    const done = () => {
      const next = this.pending.get(el);
      this.pending.delete(el);
      this.dirty = true;
      if (next != null && Math.abs(next - el.currentTime) > 0.02) this.setTime(el, next);
    };
    el.addEventListener('seeked', done, { once: true });
  }

  syncElements(playing, force) {
    const p = this.p;
    const R = this.renderer;
    if (!p || !R) return;
    const want = this.wanted(this.t);
    const keep = want.map((w) => w.clip.id);
    const used = [];
    const cleanNow = new Set();
    const ovNow = want.filter((w) => !w.upcoming && !w.over);
    for (const w of want) {
      const m = Media.get(w.clip.mediaId);
      if (!m || m.kind !== 'video') continue;
      const el = R.elementFor(w.clip, keep);
      used.push(el);
      // Crossfading sound during a transition.
      let vol = p.muteClips || this.quiet ? 0 : (w.clip.volume ?? 1);
      if (ovNow.length === 2 && !w.over) {
        const b = ovNow[1];
        const q = clamp((this.t - b.start) / (overlapOf(p, b.i) || 1), 0, 1);
        vol *= w.i === b.i ? q : 1 - q;
      }
      el.volume = clamp(vol, 0, 1);
      const rate = w.over ? 1 : clamp(speedAt(w.clip, w.u), 0.0625, 16);
      const clean = !w.over && Media.isClean(w.clip);
      el.muted = vol <= 0.001 || clean;
      if (clean) { cleanNow.add(w.clip.id); this.playClean(w, vol, rate, playing, force); }
      if (Math.abs(el.playbackRate - rate) > 0.004) el.playbackRate = rate;
      const drift = Math.abs(el.currentTime - w.src);
      if (w.upcoming) {
        if (!el.paused) el.pause();
        if (drift > 0.04 && !el.seeking) this.setTime(el, w.src);
        continue;
      }
      if (playing) {
        if (drift > (force ? 0.06 : 0.3) && !this.isMaster(el)) this.setTime(el, w.src);
        if (el.paused && el.readyState >= 2) el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        if (drift > 0.02) this.setTime(el, w.src);
      }
    }
    for (const [id, el] of this.cleanEls) if (!cleanNow.has(id)) { el.pause(); this.cleanEls.delete(id); }
    R.pausedAll(used);
    R.release(used);
    for (const el of [...this.pending.keys()]) if (!R.pool.some((s) => s.el === el && s.mediaId)) this.pending.delete(el);
    // Music and sounds.
    const live = new Set();
    for (const a of p.audio) {
      live.add(a.id);
      let el = this.audioEls.get(a.id);
      if (!el) {
        el = new Audio();
        el.preload = 'auto';
        el.mediaId = a.mediaId;
        Media.url(Media.isClean(a) ? Media.cleanId(a.mediaId) : a.mediaId).then((u) => { el.src = u; });
        this.audioEls.set(a.id, el);
      }
      const local = this.t - a.start;
      const len = a.out - a.in;
      const active = local >= 0 && local < len;
      if (!active || !playing) { if (!el.paused) el.pause(); if (!playing && active && Math.abs(el.currentTime - (a.in + local)) > 0.05 && el.readyState >= 1) el.currentTime = a.in + local; continue; }
      let g = a.volume ?? 1;
      if (this.quiet) g = 0;
      if (!a.voice) g *= Ducker.gain(p, this.t);
      if (a.fadeIn && local < a.fadeIn) g *= local / a.fadeIn;
      if (a.fadeOut && local > len - a.fadeOut) g *= (len - local) / a.fadeOut;
      el.volume = clamp(g, 0, 1);
      const want = a.in + local;
      if (Math.abs(el.currentTime - want) > (force ? 0.06 : 0.3) && this.master !== el) el.currentTime = want;
      if (el.paused) el.play().catch(() => {});
    }
    for (const [id, el] of this.audioEls) if (!live.has(id)) { el.pause(); this.audioEls.delete(id); }
  }

  playClean(w, vol, rate, playing, force) {
    let el = this.cleanEls.get(w.clip.id);
    if (!el) {
      el = new Audio(); el.preload = 'auto'; el.mediaId = w.clip.mediaId;
      Media.url(Media.cleanId(w.clip.mediaId)).then((u) => { el.src = u; });
      this.cleanEls.set(w.clip.id, el);
    }
    el.volume = clamp(vol, 0, 1);
    if (Math.abs(el.playbackRate - rate) > 0.004) el.playbackRate = rate;
    if (el.readyState < 1) return;
    const go = playing && !w.upcoming && vol > 0.001;
    if (Math.abs(el.currentTime - w.src) > (go && !el.paused ? (force ? 0.06 : 0.12) : 0.03) && !el.seeking) el.currentTime = w.src;
    if (go) { if (el.paused) el.play().catch(() => {}); } else if (!el.paused) el.pause();
  }

  isMaster(el) { return this.master === el; }

  // What keeps time while playing: the music if a song is playing, otherwise the video on screen.
  clock() {
    const p = this.p;
    for (const a of p.audio) {
      const el = this.audioEls.get(a.id);
      const local = this.t - a.start;
      if (!el || el.paused || el.seeking || el.readyState < 3 || local < 0 || local >= a.out - a.in - 0.05) continue;
      const t = a.start + (el.currentTime - a.in);
      if (Math.abs(t - this.t) < 0.5) return { t, el };
    }
    const on = clipsAt(p, this.t);
    const cur = on[on.length - 1];
    if (cur) {
      const s = this.renderer.pool.find((x) => x.clipId === cur.clip.id);
      if (s && !s.el.paused && !s.el.seeking && s.el.readyState >= 3) {
        const t = cur.start + timeAtSrc(cur.clip, s.el.currentTime);
        if (Math.abs(t - this.t) < 0.5 && t >= cur.start) return { t, el: s.el };
      }
    }
    return null;
  }

  tick() {
    const now = performance.now();
    const dt = (now - this.last) / 1000;
    this.last = now;
    if (!this.p || !this.renderer) return;
    if (this.playing) {
      const c = this.clock();
      this.master = c ? c.el : null;
      let t = c ? c.t : this.t + dt;
      if (t < this.t && this.t - t < 0.08) t = this.t; // never step back by a hair
      // Images and stalls: no clock, so time moves on with the wall clock.
      this.t = t;
      const end = videoLen(this.p);
      if (this.t >= end) { this.t = Math.max(0, end - 0.001); this.pause(); }
      this.syncElements(this.playing, false);
      this.dirty = true;
    }
    // Videos still loading: keep putting them where they should be until they're ready.
    else if (this.renderer.pool.some((s) => s.el.src && s.el.readyState < 2)) this.syncElements(false, false);
    // Stuck players are swapped for fresh ones, then put back where they should be.
    if (this.renderer.unstick().length) this.syncElements(this.playing, true);
    if (this.dirty) {
      this.dirty = false;
      this.renderer.frame(this.p, this.t, { hideText: this.hideText });
      if (this.onTime) this.onTime(this.t);
      // Keep redrawing while videos are still loading their first frames.
      if (this.renderer.pool.some((s) => s.el.readyState < 2 && s.el.src) || this.pending.size) this.dirty = true;
    }
  }
}
