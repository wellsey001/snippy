'use strict';
// Making new video files on the phone, in the background or on request:
//  - small copies of big videos, for a smooth preview (the export still uses the originals)
//  - backwards copies, for Reverse.

// Encodes pictures (and a sound) into an .mp4 with the phone's own encoder.
class ClipEncoder {
  static async make(W, H, bitrate, sound) {
    const e = new ClipEncoder();
    const vcfg = await Exporter.pickVideoConfig(W, H, 30, bitrate);
    if (!vcfg) throw new Error('This phone can\u2019t encode video here');
    const acfg = sound ? await Exporter.pickAudioConfig() : null;
    e.mux = new Mp4Muxer({ video: { width: W, height: H }, audio: acfg ? { codec: acfg.kind, sampleRate: 48000, channels: 2 } : null });
    e.venc = new VideoEncoder({ output: (c, m) => e.mux.addVideo(c, m), error: (x) => { e.failed = x; } });
    e.venc.configure({ ...vcfg, latencyMode: 'realtime' });
    e.lastKey = -1e9;
    if (acfg) await e.sound(sound, acfg.config);
    return e;
  }
  async sound(buf, config) {
    const aenc = new AudioEncoder({ output: (c, m) => this.mux.addAudio(c, m), error: (x) => { this.failed = x; } });
    try {
      aenc.configure(config);
      const L = buf.getChannelData(0);
      const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      for (let i = 0; i < buf.length; i += 4800) {
        const n = Math.min(4800, buf.length - i);
        const data = new Float32Array(n * 2);
        data.set(L.subarray(i, i + n), 0);
        data.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
        aenc.encode(ad);
        ad.close();
        if (aenc.encodeQueueSize > 20) await sleep(2);
      }
      await aenc.flush();
    } finally { if (aenc.state !== 'closed') aenc.close(); }
  }
  // t: seconds. A frame every half second stands on its own, so jumping around is quick.
  async add(canvas, t) {
    if (this.failed) throw this.failed;
    const f = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6) });
    const key = t - this.lastKey >= 0.5;
    if (key) this.lastKey = t;
    this.venc.encode(f, { keyFrame: key });
    f.close();
    while (this.venc.encodeQueueSize > 4) { if (this.failed) throw this.failed; await sleep(3); }
  }
  async finish() {
    await this.venc.flush();
    if (this.failed) throw this.failed;
    this.close();
    return this.mux.finish();
  }
  close() { try { if (this.venc.state !== 'closed') this.venc.close(); } catch { /* closed */ } }
}

function smallSize(w, hh, short) {
  const s = Math.min(1, short / Math.min(w, hh));
  const even = (n) => Math.max(2, Math.round((n * s) / 2) * 2);
  return [even(w), even(hh)];
}

const Previews = {
  SHORT: 540,
  busy: null, // the media being copied
  holds: 0,
  failed: new Set(),
  supported: typeof VideoEncoder !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,

  on() { try { return localStorage.getItem('snippy.lightPreview') !== 'false'; } catch { return true; } },
  // Only worth it for videos bigger than 720p, or heavy for their length; up to 5 minutes long.
  needs(m) {
    if (!m || m.kind !== 'video' || m.pv || this.failed.has(m.id) || !(m.duration > 0) || m.duration > 300) return false;
    return m.width * m.height > 1280 * 720 * 1.1 || (m.size * 8) / m.duration > 12e6;
  },
  // Other heavy work (exports, AutoCut) needs the phone's decoders: the copying waits.
  hold(yes) { this.holds = Math.max(0, this.holds + (yes ? 1 : -1)); if (!yes) this.start(); },
  waiting() { return this.holds > 0 || !$('#busy').hidden || (App.player && App.player.playing) || document.hidden; },

  queue() {
    const p = App.p;
    if (!p) return [];
    const ids = [...new Set([...p.clips.map((c) => c.mediaId), ...(p.overlays || []).map((o) => o.mediaId)])];
    return ids.map(Media.get).filter((m) => this.needs(m));
  },

  async start() {
    if (this.running || !this.supported || !this.on()) return;
    this.running = true;
    let made = 0;
    try {
      for (;;) {
        const q = this.queue();
        if (!q.length || !this.on()) break;
        if (this.waiting()) { await sleep(700); continue; }
        const m = q[0];
        this.busy = m;
        this.show(q.length, 0);
        try { await this.make(m, (f) => this.show(this.queue().length, f)); made++; } catch (err) { if (err.message !== 'left') { console.warn('[preview copy]', m.name, err); this.failed.add(m.id); } }
        this.busy = null;
        if (App.player && App.player.renderer && !App.player.playing) { App.player.renderer.release([], performance.now(), true); App.player.changed(); }
        await sleep(150);
      }
    } finally {
      this.running = false;
      this.busy = null;
      this.show(0, 0);
      if (made && App.p) toast('Preview is ready to play smoothly');
    }
  },

  show(n, f) {
    const el = $('#lightNote');
    if (!el) return;
    el.hidden = !n;
    if (n) el.textContent = `Smoothing the preview\u2026 ${n === 1 ? '' : `${n} videos, `}${Math.round(f * 100)}%`;
  },

  async make(m, onProgress) {
    const [W, H] = smallSize(m.width, m.height, this.SHORT);
    const had = Media.hasSound(m.id);
    const sound = await Media.audioBuffer(m);
    if (!had) Media.dropSound(m.id);
    const enc = await ClipEncoder.make(W, H, Math.round(W * H * 30 * 0.11), sound);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { alpha: false });
    // Straight from the file if it can be read that way: quicker, and every picture is there.
    const src = await FrameSource.open(m).catch(() => null);
    if (src) {
      try {
        const N = Math.max(1, Math.floor(m.duration * 30));
        for (let k = 0; k < N; k++) {
          while (this.waiting()) { if (!App.p || !this.on()) throw new Error('left'); await sleep(250); }
          if (!App.p || !this.on()) throw new Error('left');
          src.draw(g, await src.at(k / 30), 0, 0, W, H);
          await enc.add(cv, k / 30);
          if (k % 15 === 0) { onProgress(k / N); await sleep(0); }
        }
        await this.store(m, await enc.finish());
        return;
      } catch (e) { enc.close(); if (e.message === 'left') throw e; Log.add('small copy: reading', m.name, 'failed:', e); } finally { src.close(); }
      return this.byPlaying(m, W, H, sound, onProgress);
    }
    enc.close();
    return this.byPlaying(m, W, H, sound, onProgress);
  },
  async store(m, blob) {
    await Store.putBlob(`${m.id}:pv`, blob);
    m.pv = true;
    await Store.putMedia(m);
  },

  // The other way: plays the video through (as fast as it'll go) and records it small.
  async byPlaying(m, W, H, sound, onProgress) {
    const enc = await ClipEncoder.make(W, H, Math.round(W * H * 30 * 0.11), sound);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { alpha: false });
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    $('#mediaBox').append(v);
    try {
      v.src = await Media.url(m.id);
      await Media.once(v, 'loadeddata', 20000);
      let last = -1;
      let moved = performance.now();
      let failed = null;
      v.playbackRate = 2;
      const take = async (t) => {
        if (t <= last + 0.012) return;
        last = t; moved = performance.now();
        g.drawImage(v, 0, 0, W, H);
        await enc.add(cv, t);
        onProgress(t / m.duration);
      };
      await take(0);
      await new Promise((resolve) => {
        let done = false;
        const end = () => { done = true; clearInterval(tick); resolve(); };
        const cb = async (_n, meta) => {
          if (done) return;
          const behind = enc.venc.encodeQueueSize > 3;
          try { await take(meta.mediaTime); } catch (e) { failed = e; end(); return; }
          if (behind && v.playbackRate > 1) v.playbackRate = Math.max(1, v.playbackRate - 0.25);
          if (!done) v.requestVideoFrameCallback(cb);
        };
        v.requestVideoFrameCallback(cb);
        v.addEventListener('ended', end, { once: true });
        v.addEventListener('error', () => { failed = new Error('stopped'); end(); }, { once: true });
        const tick = setInterval(() => {
          if (!App.p || !this.on()) { failed = new Error('left'); end(); return; }
          if (this.waiting()) { if (!v.paused) v.pause(); moved = performance.now(); return; }
          if (v.paused && !v.ended) v.play().catch(() => {});
          if (performance.now() - moved > 12000) { failed = new Error('no pictures'); end(); }
        }, 250);
        v.play().catch(() => {});
      });
      if (failed) throw failed;
      if (last < m.duration - 1) throw new Error('ended early');
      await this.store(m, await enc.finish());
    } finally {
      enc.close();
      v.pause(); v.removeAttribute('src'); v.load(); v.remove();
    }
  },

  // A backwards copy of part of a video (a to b seconds), as media of its own.
  async reversed(m, a, b, onProgress) {
    const [W, H] = smallSize(m.width, m.height, 1080);
    const L = b - a;
    const had = Media.hasSound(m.id);
    const buf = await Media.audioBuffer(m);
    if (!had) Media.dropSound(m.id);
    let sound = null;
    if (buf) {
      const n = Math.max(1, Math.round(L * 48000));
      sound = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: 48000 });
      for (let c = 0; c < 2; c++) {
        const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
        const out = sound.getChannelData(c);
        const end = Math.floor(b * buf.sampleRate) - 1;
        const r = buf.sampleRate / 48000;
        for (let i = 0; i < n; i++) out[i] = src[Math.max(0, Math.floor(end - i * r))] || 0;
      }
    }
    const enc = await ClipEncoder.make(W, H, Math.round(W * H * 30 * 0.13), sound);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    $('#mediaBox').append(v);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { alpha: false });
    let src = await FrameSource.open(m).catch(() => null);
    try {
      if (!src) { v.src = await Media.url(m.id); await Media.once(v, 'loadeddata', 20000); }
      // Going backwards means jumping for each picture, which is slow on long-GOP phone videos. So
      // it's done in half-second pieces: each played forwards into memory, then written in reverse.
      const FPS = 30;
      const N = Math.max(1, Math.round(L * FPS));
      const piece = 15;
      for (let k = 0; k < N; k += piece) {
        if (Busy.cancelled) throw new Error('cancelled');
        const n = Math.min(piece, N - k);
        const pics = [];
        for (let j = n - 1; j >= 0; j--) {
          const t = clamp(b - (k + j + 0.5) / FPS, 0, m.duration - 0.001);
          if (src) {
            const c = new OffscreenCanvas(W, H);
            src.draw(c.getContext('2d', { alpha: false }), await src.at(t), 0, 0, W, H);
            pics[j] = c.transferToImageBitmap();
            continue;
          }
          await Media.seekTo(v, t);
          pics[j] = await createImageBitmap(v, { resizeWidth: W, resizeHeight: H });
        }
        for (let j = 0; j < n; j++) { g.drawImage(pics[j], 0, 0, W, H); pics[j].close(); await enc.add(cv, (k + j) / FPS); }
        onProgress((k + n) / N);
      }
      const blob = await enc.finish();
      const nm = await Media.add(new File([blob], `${m.name.replace(/\.[^.]+$/, '')} (reversed).mp4`, { type: 'video/mp4' }));
      nm.revOf = m.id;
      await Store.putMedia(nm);
      return nm;
    } finally {
      if (src) src.close();
      enc.close();
      v.removeAttribute('src'); v.load(); v.remove();
    }
  },
};
