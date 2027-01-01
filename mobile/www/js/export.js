'use strict';
// Exporting: every frame is drawn by the same renderer as the preview and encoded by the phone's
// own video encoder; the sound is mixed separately (exactly, not played) and encoded alongside;
// then both are packed into an .mp4 and saved to the gallery.

const Exporter = {
  async pickVideoConfig(W, H, fps, bitrate) {
    const level = W * H > 1920 * 1088 ? '33' : fps > 30 ? '2A' : '28';
    for (const codec of [`avc1.6400${level}`, `avc1.4D00${level}`, `avc1.4200${level}`, 'avc1.640033', 'avc1.42E01F']) {
      for (const hw of ['prefer-hardware', 'no-preference']) {
        const cfg = { codec, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' }, hardwareAcceleration: hw, bitrateMode: 'variable', latencyMode: 'quality' };
        try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return r.config; } catch { /* next */ }
      }
    }
    return null;
  },

  async pickAudioConfig() {
    if (typeof AudioEncoder === 'undefined') return null;
    for (const [codec, kind] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: kind === 'aac' ? 192000 : 160000 };
      try { const r = await AudioEncoder.isConfigSupported(cfg); if (r.supported) return { config: r.config, kind }; } catch { /* next */ }
    }
    return null;
  },

  // The whole soundtrack, mixed exactly: clips' own sound (with crossfades), music and sounds.
  async renderAudio(p, total, rate = 48000) {
    const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * rate)), rate);
    const master = ctx.createGain();
    master.connect(ctx.destination);
    if (p.endFade) { master.gain.setValueAtTime(1, Math.max(0, total - p.endFade)); master.gain.linearRampToValueAtTime(0, total); }
    const starts = clipStarts(p);
    for (let i = 0; i < p.clips.length; i++) {
      const c = p.clips[i];
      const vol = p.muteClips ? 0 : (c.volume ?? 1);
      const m = Media.get(c.mediaId);
      if (!m || m.kind !== 'video' || vol <= 0) continue;
      const buf = await Media.soundOf(c);
      if (!buf) continue;
      const s = starts[i];
      const L = clipLen(c);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (hasRamp(c)) {
        const n = Math.max(2, Math.ceil(L * 40));
        src.playbackRate.setValueCurveAtTime(Float32Array.from({ length: n }, (_, k) => speedAt(c, (k / (n - 1)) * L)), s, L);
      } else src.playbackRate.value = c.speed || 1;
      const g = ctx.createGain();
      const ovIn = overlapOf(p, i);
      const ovOut = i + 1 < p.clips.length ? overlapOf(p, i + 1) : 0;
      g.gain.setValueAtTime(ovIn ? 0 : vol, s);
      if (ovIn) g.gain.linearRampToValueAtTime(vol, s + ovIn);
      if (ovOut) { g.gain.setValueAtTime(vol, s + L - ovOut); g.gain.linearRampToValueAtTime(0, s + L); }
      src.connect(g).connect(master);
      src.start(s, c.in);
      src.stop(s + L);
    }
    for (const o of p.overlays || []) {
      const m = o.mediaId && Media.get(o.mediaId);
      if (!m || m.kind !== 'video' || p.muteClips || (o.volume ?? 1) <= 0 || o.start >= total) continue;
      const buf = await Media.audioBuffer(m);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = o.volume ?? 1;
      src.connect(g).connect(master);
      src.start(o.start, o.in);
      src.stop(Math.min(total, o.start + overLen(o)));
    }
    // Music dips under talking: one volume curve for all of it.
    const dip = ctx.createGain();
    dip.connect(master);
    if (p.duck) {
      await Ducker.prepare(p);
      const n = Math.max(2, Math.ceil(total * 25));
      dip.gain.setValueCurveAtTime(Float32Array.from({ length: n }, (_, k) => Ducker.gain(p, (k / (n - 1)) * total)), 0, total);
    }
    for (const a of p.audio) {
      const m = Media.get(a.mediaId);
      if (!m) continue;
      const buf = await Media.soundOf(a);
      if (!buf) continue;
      const len = Math.min(a.out - a.in, total - a.start);
      if (len <= 0) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const vol = a.volume ?? 1;
      const end = a.start + len;
      const fi = Math.min(a.fadeIn || 0, len / 2);
      const fo = Math.min(a.fadeOut || 0, len / 2);
      g.gain.setValueAtTime(fi ? 0 : vol, a.start);
      if (fi) g.gain.linearRampToValueAtTime(vol, a.start + fi);
      // The music always fades a little if the video ends in the middle of it.
      const cut = a.start + (a.out - a.in) > total + 0.05;
      const fade = cut ? Math.max(fo, Math.min(1, len / 4)) : fo;
      if (fade) { g.gain.setValueAtTime(vol, end - fade); g.gain.linearRampToValueAtTime(0, end); }
      src.connect(g).connect(a.voice ? master : dip);
      src.start(a.start, a.in);
      src.stop(end);
    }
    return ctx.startRendering();
  },

  async run(p, { short = 1080, fps = 30, quality = 'standard' } = {}) {
    if (typeof VideoEncoder === 'undefined') { toast('This phone’s web view is too old to export. Update “Android System WebView” from the Play Store, then try again.', 6000); return; }
    const { W, H } = frameSize(p.aspect, short);
    const total = videoLen(p);
    const bpp = { small: 0.06, standard: 0.1, high: 0.16 }[quality] || 0.1;
    const bitrate = Math.round(W * H * fps * bpp);
    Busy.show('Exporting', 'Getting ready…');
    App.player.pause();
    Previews.hold(true);
    // The preview's players let go of their videos, so the export has the phone's decoders to itself.
    if (App.player.renderer) App.player.renderer.release([], performance.now(), true);
    // hold: a clip that can't be read shows the last good picture rather than black.
    const R = new Renderer(W, H, { muted: true, hold: true });
    this.bad = new Set(); // videos and photos that wouldn't give a picture: not waited for again
    this.played = new Set(); // videos that can't be read straight from the file, so they're played
    this.infos = new Map();
    this.noDirect = 0;
    this.small = new Set(); // videos exported from their small preview copy
    this.at = null; // what's being worked on: { k, t, clip, m, stage }
    this.skipWait = null;
    let lastK = -1; let lastMove = performance.now();
    // If the export stays on the same frame for 10 seconds, say which file it's stuck on.
    const watch = setInterval(() => {
      const a = this.at;
      if (!a) return;
      if (a.k !== lastK) { lastK = a.k; lastMove = performance.now(); this.hideStuck(); return; }
      if (performance.now() - lastMove > 10000) this.showStuck(p, a);
    }, 1000);
    let venc = null; let aenc = null;
    const t0 = performance.now();
    Log.add(`export: ${W}x${H} ${fps} fps ${quality}, ${total.toFixed(1)} s, ${p.clips.length} clips`);
    Log.job('An export', 'at the start');
    try {
      const vcfg = await this.pickVideoConfig(W, H, fps, bitrate);
      if (!vcfg) throw new Error(`This phone can’t encode ${H}p video. Try 720p.`);
      const acfg = await this.pickAudioConfig();
      const mux = new Mp4Muxer({ video: { width: W, height: H }, audio: acfg ? { codec: acfg.kind, sampleRate: 48000, channels: 2 } : null });
      let failed = null;
      venc = new VideoEncoder({ output: (chunk, meta) => mux.addVideo(chunk, meta), error: (e) => { failed = e; } });
      venc.configure(vcfg);
      // Sound first (quick): mixed, then encoded.
      if (acfg) {
        Busy.update(0, 'Mixing the sound…');
        const buf = await this.renderAudio(p, total);
        aenc = new AudioEncoder({ output: (chunk, meta) => mux.addAudio(chunk, meta), error: (e) => { failed = e; } });
        aenc.configure(acfg.config);
        const n = buf.length;
        const L = buf.getChannelData(0);
        const Rr = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
        const step = 4800;
        for (let i = 0; i < n; i += step) {
          const m = Math.min(step, n - i);
          const data = new Float32Array(m * 2);
          data.set(L.subarray(i, i + m), 0);
          data.set(Rr.subarray(i, i + m), m);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
          aenc.encode(ad);
          ad.close();
          if (aenc.encodeQueueSize > 20) await sleep(1);
        }
        await aenc.flush();
      } else toast('This phone can’t encode sound here, so the video will be silent.', 5000);
      // Pictures.
      const N = Math.max(1, Math.round(total * fps));
      const back = p.bg && p.bg.photo && Media.get(p.bg.photo);
      if (back) await R.image(back).decode().catch(() => new Promise((r) => { setTimeout(r, 800); }));
      const people = p.clips.some((c) => wantsPerson(p, c)) || (p.overlays || []).some((o) => o.cut);
      if (people) {
        Busy.update(0, 'Getting the person finder ready\u2026');
        try { await People.load(); } catch { toast('The person finder couldn\u2019t start, so backgrounds are left as they are', 5000); }
      }
      for (let k = 0; k < N; k++) {
        if (Busy.cancelled) throw new Error('cancelled');
        if (failed) throw failed;
        const t = Math.min(total - 0.0005, k / fps);
        this.at = { k, t, clip: null, m: null, stage: 'frame' };
        await this.ready(p, R, t, fps);
        if (people) await R.findPeople(p, t);
        R.frame(p, t);
        const frame = new VideoFrame(R.canvas, { timestamp: Math.round((k * 1e6) / fps), duration: Math.round(1e6 / fps) });
        venc.encode(frame, { keyFrame: k % (fps * 2) === 0 });
        frame.close();
        this.at.stage = 'encoder';
        while (venc.encodeQueueSize > 3) { if (Busy.cancelled) throw new Error('cancelled'); await sleep(2); }
        if (k % 60 === 0) Log.job('An export', `${Math.round((100 * k) / N)}%, on ${this.at.m ? this.at.m.name : 'a frame'}`);
        if (k % 5 === 0) {
          const done = (k + 1) / N;
          const el = (performance.now() - t0) / 1000;
          const left = done > 0.05 ? Math.max(0, el / done - el) : null;
          Busy.update(done, `${Math.round(done * 100)}%${left != null ? ` · about ${fmt(left)} left` : ''}`);
        }
      }
      await venc.flush();
      if (failed) throw failed;
      R.destroy();
      Busy.update(1, 'Saving…');
      Log.add(`export: pictures done in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${this.played.size} played, ${this.bad.size} unreadable`);
      const blob = mux.finish();
      const name = `${(p.name || 'Snippy').replace(/[^\w\- ]+/g, '').trim() || 'Snippy'} ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.mp4`;
      const saved = await Saver.save(blob, name);
      Log.add(`export: saved ${(blob.size / 1e6).toFixed(1)} MB after ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      Busy.hide();
      if (p.problemMedia) { delete p.problemMedia; changed(); }
      this.done(saved, blob, name);
      if (!this.bad.size && this.small.size) toast(`${this.small.size === 1 ? 'One video was' : `${this.small.size} videos were`} too heavy for the phone at full size, so a lighter copy was used there.`, 6000);
      if (this.bad.size) toast(`${this.bad.size === 1 ? 'One video' : `${this.bad.size} videos`} couldn\u2019t be read by the phone, so the picture before stays up there.`, 6000);
    } catch (err) {
      R.destroy();
      Busy.hide();
      if (err && err.message === 'cancelled') {
        const sh = this.showing;
        this.showing = null;
        if (sh) this.highlight(p, sh); else toast('Export stopped');
      }
      else { console.error('export:', err); toast(`Export didn’t finish: ${err && err.message ? err.message : err}`, 6000); }
    } finally {
      clearInterval(watch);
      Log.job(null);
      this.hideStuck();
      this.at = null;
      if (App.player) App.player.changed();
      Previews.hold(false);
      try { if (venc && venc.state !== 'closed') venc.close(); } catch { /* closed */ }
      try { if (aenc && aenc.state !== 'closed') aenc.close(); } catch { /* closed */ }
    }
  },

  // Waits until every video showing at time t has the right frame up (playing along in real time
  // where it can, slowing the video down if drawing falls behind).
  async ready(p, R, t, fps) {
    const starts = clipStarts(p);
    const on = clipsAt(p, t, starts);
    const keep = on.map((x) => x.clip.id);
    const last = on[on.length - 1];
    const next = last && last.i + 1 < p.clips.length && starts[last.i + 1] - t < 1 ? { clip: p.clips[last.i + 1], src: p.clips[last.i + 1].in } : null;
    if (next) keep.push(next.clip.id);
    const used = [];
    // Overlay videos are waited for like clips, with a player each.
    const over = (p.overlays || []).filter((o) => o.mediaId && t >= o.start && t < o.start + overLen(o)).map((o) => ({ clip: o, src: o.in + t - o.start, u: t - o.start, over: true }));
    keep.push(...over.map((x) => x.clip.id));
    R.max = Renderer.MAX_PLAYERS + over.length;
    for (const x of [...on, ...over]) {
      const m = Media.get(x.clip.mediaId);
      const sp = x.over ? 1 : clamp(speedAt(x.clip, x.u), 0.0625, 16);
      if (this.at) Object.assign(this.at, { clip: x.clip, m, stage: m && m.kind === 'image' ? 'photo' : 'video' });
      if (!m || this.bad.has(m.id)) continue;
      if (m.kind === 'video' && await this.direct(R, x, m)) continue;
      if (m.kind !== 'video') { if (m.kind === 'image' && !(await this.imageReady(R, m))) this.bad.add(m.id); continue; }
      let el = R.elementFor(x.clip, keep);
      used.push(el);
      if (await this.frameAt(el, x.src, sp, fps, m.id)) continue;
      if (this.bad.has(m.id) || Busy.cancelled) continue; // skipped, or stopping
      // No picture in time: the player may be stuck (out of decoders). One more go with a fresh one,
      // then the video is given up on, so one bad clip can't stall the whole export.
      const fresh = R.renewEl(el);
      used.splice(used.indexOf(el), 1, fresh);
      el = fresh;
      if (await this.frameAt(el, x.src, sp, fps, m.id)) { this.hideStuck(); continue; }
      // Still nothing: its small preview copy opens much more easily, so that's used if there is one.
      if (m.pv && !R.useLight.has(m.id) && !Busy.cancelled) {
        R.useLight.add(m.id);
        const small = R.renewEl(el);
        used.splice(used.indexOf(el), 1, small);
        this.small.add(m.id);
        if (await this.frameAt(small, x.src, sp, fps, m.id)) { this.hideStuck(); continue; }
      }
      this.bad.add(m.id);
      console.warn('Export: gave up on', m.name);
      this.hideStuck();
    }
    for (const [id, d] of R.direct) if (!keep.includes(id)) { d.src.close(); R.direct.delete(id); }
    // The next clip waits, ready at its first frame.
    if (next) {
      const m = Media.get(next.clip.mediaId);
      if (m && m.kind === 'video' && !this.bad.has(m.id) && this.played.has(m.id)) {
        const el = R.elementFor(next.clip, keep);
        if (!used.includes(el)) {
          used.push(el);
          if (!el.paused) el.pause();
          if (el.readyState >= 1 && Math.abs(el.currentTime - next.src) > 0.02 && !el.seeking) { try { el.currentTime = next.src; } catch { /* later */ } }
        }
      }
    }
    R.pausedAll(used);
    R.release(used, performance.now(), true);
  },

  // Gets the clip's picture straight from its file. False when that isn't possible (it's played instead).
  async direct(R, x, m) {
    if (this.played.has(m.id) || this.noDirect >= 3) { this.played.add(m.id); return false; }
    let d = R.direct.get(x.clip.id);
    try {
      if (!d) {
        const src = await FrameSource.open(m, this.infos);
        if (!src) { this.played.add(m.id); Log.add('export: playing', m.name, '(can\u2019t be read directly)'); return false; }
        d = { src, pic: null };
        R.direct.set(x.clip.id, d);
      }
      const f = await d.src.at(Math.min(x.src, m.duration), () => Busy.cancelled || this.bad.has(m.id));
      if (!f) return true;
      if (d.src.info.turn) {
        if (!d.cv) { d.cv = document.createElement('canvas'); d.cv.width = d.src.w; d.cv.height = d.src.h; d.g = d.cv.getContext('2d', { alpha: false }); }
        d.src.draw(d.g, f, 0, 0, d.src.w, d.src.h);
        d.pic = d.cv;
      } else d.pic = f;
      return true;
    } catch (e) {
      Log.add('export: reading', m.name, 'failed, playing it instead:', e);
      if (d) { d.src.close(); R.direct.delete(x.clip.id); }
      this.played.add(m.id);
      this.noDirect++; // three files failing means this phone's decoder isn't up to it: no more waiting
      return false;
    }
  },

  // True once the photo is ready to draw; false if it can't be opened (then it's not waited for again).
  async imageReady(R, m) {
    const img = R.image(m);
    if (img.complete && img.naturalWidth) return true;
    if (img.complete && img.src) return false; // finished loading, but nothing in it: a broken file
    await Promise.race([new Promise((r) => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, 8000); }), this.skipped()]);
    return Boolean(img.complete && img.naturalWidth);
  },

  // Resolves when Skip is tapped on the stuck message.
  skipped() {
    if (!this.skipWait) this.skipWait = new Promise((r) => { this.skipNow = r; });
    return this.skipWait;
  },

  // The stuck message: which file, where it is in the video, and what can be done.
  showStuck(p, a) {
    const box = $('#busyStuck') || (() => {
      const el = h('div', { id: 'busyStuck', class: 'busy-stuck' });
      $('#busyCancel').before(el);
      return el;
    })();
    const key = `${a.k}|${a.stage}|${a.m ? a.m.id : ''}`;
    if (box.dataset.key === key && !box.hidden) return;
    box.dataset.key = key;
    box.textContent = '';
    box.hidden = false;
    const m = a.m;
    const at = a.clip && p.clips.includes(a.clip) ? clipStarts(p)[p.clips.indexOf(a.clip)] : a.clip && a.clip.start != null ? a.clip.start : a.t;
    if (a.stage === 'encoder' || !m) {
      box.append(h('b', null, 'Stuck for over 10 seconds'), h('p', null, 'The phone\u2019s video encoder has stopped answering. Cancel, close Snippy fully and try again, or export at 720p.'));
      return;
    }
    const what = m.kind === 'image' ? 'photo' : 'video';
    Log.add(`export: stuck for 10 s on ${what} ${m.name}, frame ${a.k}, ${a.stage}`);
    box.append(
      h('div', { class: 'stuck-row' },
        h('span', { class: 'stuck-thumb', style: { backgroundImage: m.thumb ? `url(${m.thumb})` : 'none' } }),
        h('span', null, h('b', null, `Stuck on this ${what}`), h('small', null, m.name), h('small', null, `The shot at ${fmt(at || 0, true)} in your video`))),
      h('p', null, `The phone hasn\u2019t been able to open this ${what} for 10 seconds.`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onClick: () => { this.bad.add(m.id); if (this.skipNow) this.skipNow(); this.skipWait = null; box.hidden = true; } }, `Skip this ${what}`),
        h('button', { class: 'btn primary', onClick: () => { this.showing = { mediaId: m.id, clipId: a.clip && a.clip.id }; Busy.cancelled = true; if (this.skipNow) this.skipNow(); this.skipWait = null; } }, 'Show me')));
  },
  // Marks the file that held the export up on the timeline, and goes to it.
  highlight(p, { mediaId, clipId }) {
    p.problemMedia = mediaId;
    const c = p.clips.find((x) => x.id === clipId) || p.clips.find((x) => x.mediaId === mediaId);
    if (c) {
      App.player.seek(clipStarts(p)[p.clips.indexOf(c)] + 0.01);
      select('clip', c.id);
    }
    changed();
    const m = Media.get(mediaId);
    toast(`${m ? m.name : 'This file'} is marked in red on the timeline. Delete it or swap it for another copy, then export again.`, 7000);
  },
  hideStuck() { const b = $('#busyStuck'); if (b) b.hidden = true; },

  async frameAt(el, src, speed, fps, mid) {
    if (!el._snippyWatch) {
      el._snippyWatch = true;
      el._mt = -1;
      if (el.requestVideoFrameCallback) {
        const cb = (_now, meta) => { el._mt = meta.mediaTime; el.requestVideoFrameCallback(cb); };
        el.requestVideoFrameCallback(cb);
      }
    }
    const shown = () => (el.requestVideoFrameCallback ? el._mt : el.currentTime);
    const deadline = performance.now() + 8000;
    if (el.readyState < 1) await Promise.race([Media.once(el, 'loadedmetadata', 8000).catch(() => {}), this.skipped()]);
    if (el.readyState < 1) return false;
    const half = (0.5 / fps) * speed;
    let seeks = 0;
    for (;;) {
      // Stopped because it had run ahead: its picture stays until the export catches up with it.
      if (el._held) {
        const m0 = shown();
        if (m0 >= src - half && m0 < src + 0.5 * speed) {
          if (m0 < src + half) { el._held = false; el.play().catch(() => {}); }
          return true;
        }
        el._held = false;
      }
      const cur = el.currentTime;
      // Way off (a new clip, or far behind): jump there and play on.
      if ((el.paused && Math.abs(cur - src) > 0.05) || cur > src + 0.35 * speed || cur < src - 1.0 * speed) {
        if (seeks++ > 3) break;
        el.pause();
        el.currentTime = src;
        await Promise.race([Media.once(el, 'seeked', 6000).catch(() => {}), this.skipped()]);
        el._mt = el.currentTime;
      }
      if (el._rate == null) el._rate = speed;
      if (el.paused) { el.playbackRate = el._rate; await el.play().catch(() => {}); }
      const mt = shown();
      if (mt >= src - half) {
        // Drawing slower than the video plays: the video plays slower too, so frames stay in step.
        if (mt > src + 2 * half) el._rate = Math.max(0.2 * speed, el._rate * 0.85);
        else el._rate = Math.min(speed, el._rate * 1.02);
        if (Math.abs(el.playbackRate - el._rate) > 0.01) el.playbackRate = el._rate;
        if (mt > src + 3 * half) { el.pause(); el._held = true; }
        return true;
      }
      // Waiting for the video: it may play a little faster again.
      el._rate = Math.min(speed, el._rate * 1.05);
      if (Math.abs(el.playbackRate - el._rate) > 0.01) el.playbackRate = el._rate;
      if (performance.now() > deadline || Busy.cancelled || this.bad.has(mid)) return false;
      // A stalled video never calls back with a frame, so this never waits more than a moment.
      await new Promise((r) => { if (el.requestVideoFrameCallback) el.requestVideoFrameCallback(() => r()); setTimeout(r, el.requestVideoFrameCallback ? 120 : 8); });
    }
  },

  done(saved, blob, name) {
    openSheet('Your video is ready', (b) => {
      const url = URL.createObjectURL(blob);
      const v = h('video', { src: url, controls: true, playsinline: true, style: { width: '100%', maxHeight: '42vh', borderRadius: '14px', background: '#000' } });
      b.append(v,
        h('p', { class: 'hint' }, saved.native ? 'Saved to your gallery, in the Snippy album (Movies/Snippy).' : `Downloaded as “${name}”.`),
        h('div', { class: 'btn-row' },
          saved.native ? h('button', { class: 'btn primary', onClick: () => Saver.share(saved) }, h('span', { html: icon('share') }), 'Share') : null,
          h('button', { class: 'btn', onClick: () => closeSheet() }, 'Done')));
    });
  },
};

// Saving to the phone's gallery (or downloading, in a browser).
const Saver = {
  // Writes a file into the app's own cache folder, a piece at a time. Gives its address.
  async cache(blob, path, onProgress = () => {}) {
    const FS = nativePlugin('Filesystem'); const CH = 3 * 1024 * 1024;
    for (let i = 0; i < blob.size; i += CH) {
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob.slice(i, i + CH));
      });
      if (i === 0) await FS.writeFile({ path, data: b64, directory: 'CACHE', recursive: true });
      else await FS.appendFile({ path, data: b64, directory: 'CACHE' });
      onProgress(Math.min(blob.size, i + CH) / blob.size);
    }
    return (await FS.getUri({ path, directory: 'CACHE' })).uri;
  },
  async save(blob, name) {
    const FS = nativePlugin('Filesystem');
    const SV = nativePlugin('SnippySave');
    if (FS && SV) {
      const path = `exports/${name}`;
      const uri = await this.cache(blob, path, (q) => Busy.update(null, `Saving\u2026 ${Math.round(q * 100)}%`));
      const r = await SV.saveVideo({ path: uri, name });
      return { native: true, uri: r && r.uri, file: uri, name };
    }
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    return { native: false, name };
  },
  async share(saved) {
    const Share = nativePlugin('Share');
    if (!Share) return;
    try { await Share.share({ title: 'My Snippy video', files: [saved.file], dialogTitle: 'Share your video' }); } catch { /* closed */ }
  },
};
