'use strict';
// Voiceover, and music that dips while someone's talking.

// When people talk, worked out from the sound: voiceovers, and clips that keep their own sound.
const Ducker = {
  key: '', ranges: [], job: null,
  DOWN: 0.25, UP: 0.6,

  keyOf(p) {
    return JSON.stringify([p.duck, p.muteClips, p.audio.filter((a) => a.voice).map((a) => [a.mediaId, a.start, a.in, a.out]),
      p.clips.map((c, i) => [c.mediaId, c.in, c.out, c.speed, c.ramp, c.volume > 0 || c.volume == null, i])]);
  },
  async prepare(p) {
    const key = this.keyOf(p);
    if (key === this.key) return this.job;
    this.key = key;
    this.job = (async () => {
      const out = [];
      if (p.duck) {
        for (const a of p.audio) {
          const m = a.voice && Media.get(a.mediaId);
          if (!m) continue;
          for (const [s, e] of await Media.speech(m)) if (e > a.in && s < a.out) out.push([a.start + Math.max(s, a.in) - a.in, a.start + Math.min(e, a.out) - a.in]);
        }
        const starts = clipStarts(p);
        for (let i = 0; !p.muteClips && i < p.clips.length; i++) {
          const c = p.clips[i];
          const m = Media.get(c.mediaId);
          if (!m || m.kind !== 'video' || !((c.volume ?? 1) > 0)) continue;
          for (const [s, e] of await Media.speech(m)) if (e > c.in && s < c.out) out.push([starts[i] + timeAtSrc(c, Math.max(s, c.in)), starts[i] + timeAtSrc(c, Math.min(e, c.out))]);
        }
      }
      out.sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const r of out) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 0.8) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
      if (this.key === key) { this.ranges = merged; if (App.player) App.player.dirty = true; }
    })().catch((e) => console.warn('[dip]', e));
    return this.job;
  },
  // How loud the music should be at time t (1 = as it is).
  gain(p, t) {
    if (!p.duck) return 1;
    const low = p.duckTo ?? 0.25;
    let g = 1;
    for (const [a, b] of this.ranges) {
      if (t < a - this.DOWN || t > b + this.UP) continue;
      const q = t < a ? (a - t) / this.DOWN : t > b ? (t - b) / this.UP : 0;
      g = Math.min(g, low + (1 - low) * q);
    }
    return g;
  },
};

const Voice = {
  rec: null,

  async start() {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('This phone can\u2019t record sound here'); return; }
    App.player.pause();
    if (App.player.t > videoLen(p) - 0.5) App.player.seek(0);
    let quiet = true;
    openSheet('Voiceover', (b) => {
      const x = h('input', { type: 'checkbox', role: 'switch' });
      x.addEventListener('change', () => { quiet = !x.checked; });
      b.append(h('p', { class: 'hint' }, `Records your voice from the playhead (${fmt(App.player.t, true)}) while the video plays. Move the playhead first to start somewhere else.`),
        h('label', { class: 'switch-row' }, h('span', null, 'Play the sound while I record', h('small', null, 'Only with headphones, or the microphone picks it up')), x),
        h('button', { class: 'btn primary wide', onClick: () => { closeSheet(); this.record(quiet).catch((e) => { this.end(); toast(e.message, 5000); }); } }, h('span', { html: icon('mic') }), 'Start recording'));
    });
  },

  async record(quiet) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: quiet, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      throw new Error(e && e.name === 'NotAllowedError' ? 'Snippy needs the microphone to record. Allow it in your phone\u2019s settings: Apps, Snippy, Permissions.' : 'The microphone couldn\u2019t be opened');
    }
    const p = App.p;
    const from = App.player.t;
    const label = h('b', null, '3');
    const time = h('span', { class: 'rec-time' }, 'Get ready');
    let level = null;
    const bar = h('div', { class: 'rec-level' }, level = h('i'));
    const stopBtn = h('button', { class: 'rec-stop', 'aria-label': 'Stop recording' }, label);
    const box = h('div', { class: 'rec-bar', role: 'dialog', 'aria-label': 'Recording a voiceover' },
      h('button', { class: 'btn ghost', onClick: () => finish(false) }, 'Cancel'), h('div', { class: 'rec-mid' }, stopBtn, time, bar), h('span', { class: 'rec-pad' }));
    document.body.append(box);
    const ac = new AudioContext();
    const an = ac.createAnalyser();
    an.fftSize = 512;
    ac.createMediaStreamSource(stream).connect(an);
    const data = new Float32Array(an.fftSize);
    let mr = null; let over = false; let t0 = 0; let raf = 0;
    const chunks = [];
    this.stream = stream; this.box = box; this.ac = ac;
    const finish = async (keep) => {
      if (over) return;
      over = true;
      cancelAnimationFrame(raf);
      App.player.pause();
      App.player.quiet = false;
      const got = mr && mr.state !== 'inactive' ? new Promise((r) => { mr.onstop = r; }) : null;
      if (got) { mr.stop(); await got; }
      this.end();
      if (!keep || !chunks.length) return;
      Busy.show('Saving your voiceover', '', { cancel: false });
      try {
        const raw = new Blob(chunks, { type: mr.mimeType });
        const buf = await new OfflineAudioContext(1, 2, 48000).decodeAudioData(await raw.arrayBuffer());
        const n = p.audio.filter((a) => a.voice).length + 1;
        const m = await Media.add(new File([Media.wavOf(buf, 0, buf.duration)], `Voiceover ${n}.wav`, { type: 'audio/wav' }));
        commit();
        const a = { id: uid('a'), mediaId: m.id, start: from, in: 0, out: m.duration, volume: 1, fadeIn: 0, fadeOut: 0, voice: true };
        p.audio.push(a);
        // Music dips under it, unless that's been turned off before.
        if (p.duck == null && p.audio.some((x) => !x.voice)) p.duck = true;
        changed();
        App.player.seek(from);
        select('audio', a.id);
        toast(p.duck ? 'Voiceover added. The music dips while you talk.' : 'Voiceover added');
      } catch (e) { toast(`The recording couldn\u2019t be saved: ${e.message}`, 5000); } finally { Busy.hide(); }
    };
    stopBtn.addEventListener('click', () => finish(true));
    for (let n = 3; n > 0; n--) { label.textContent = String(n); buzz(10); await sleep(800); if (over) return; }
    mr = new MediaRecorder(stream, { audioBitsPerSecond: 160000 });
    mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    App.player.quiet = quiet;
    mr.start(500);
    App.player.play();
    t0 = performance.now();
    label.textContent = '';
    stopBtn.classList.add('on');
    const tick = () => {
      if (over) return;
      an.getFloatTimeDomainData(data);
      let pk = 0;
      for (const x of data) pk = Math.max(pk, Math.abs(x));
      level.style.width = `${Math.min(100, Math.sqrt(pk) * 110)}%`;
      const s = (performance.now() - t0) / 1000;
      time.textContent = fmt(s, true);
      if (s > 0.5 && !App.player.playing) { finish(true); return; } // the video's over
      raf = requestAnimationFrame(tick);
    };
    tick();
  },

  end() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    if (this.box) this.box.remove();
    if (this.ac) this.ac.close().catch(() => {});
    this.stream = null; this.box = null; this.ac = null;
    if (App.player) App.player.quiet = false;
  },
};
