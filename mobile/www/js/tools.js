'use strict';
// Versions, Fix the sound, Freeze frame, Cut the pauses, the caption list and safe zones.

// ---------- versions: earlier copies of a project, to go back to
const Versions = {
  MAX: 20,
  key: (id) => `ver:${id}`,
  async list(id) { return (await Store.getCache(this.key(id)).catch(() => null)) || []; },
  bare(p) { const { updated, media, ...rest } = p; return JSON.stringify(rest); },

  // Keeps a copy of the project as it is now (unless the newest copy is the same).
  async keep(p, why) {
    if (!p || !p.clips.length) return false;
    const data = JSON.stringify({ ...p, media: mediaIn(p) });
    const all = await this.list(p.id);
    const same = this.bare(p);
    if (all.some((v) => this.bare(JSON.parse(v.data)) === same)) return false;
    const m = Media.get(p.clips[0].mediaId);
    all.unshift({ t: Date.now(), why, data, thumb: m ? m.thumb : null, length: videoLen(p), clips: p.clips.length });
    // The ones you saved yourself are the last to go.
    while (all.length > this.MAX) { let i = all.length - 1; for (let k = i; k > 0; k--) if (!all[k].mine) { i = k; break; } all.splice(i, 1); }
    try { await Store.putCache(this.key(p.id), all); } catch (e) { console.warn('versions', e); return false; }
    return true;
  },

  async restore(v) {
    const now = App.p;
    App.player.pause();
    await this.keep(now, 'Before going back');
    const p = JSON.parse(v.data);
    await Media.load(p.media || []);
    // A file that has gone since can't come back.
    const has = (x) => !x.mediaId || Media.get(x.mediaId);
    const lost = p.clips.filter((c) => !has(c)).length;
    p.clips = p.clips.filter(has); p.audio = (p.audio || []).filter(has); p.overlays = (p.overlays || []).filter(has);
    p.name = now.name;
    commit();
    App.p = p;
    App.sel = null;
    App.player.setProject(p);
    changed();
    toast(lost ? `Back to that version, but ${lost} clip${lost === 1 ? '\u2019s file has' : 's\u2019 files have'} gone` : 'Back to that version. Undo returns to where you were.', 4000);
  },

  async sheet() {
    const p = App.p;
    App.player.pause();
    const all = await this.list(p.id);
    openSheet('Versions', (b) => {
      b.append(h('p', { class: 'hint' }, 'Earlier copies of this project. Snippy keeps one when you open it and before big changes such as Auto edit.'),
        h('button', { class: 'btn primary wide', onClick: async () => {
          if (!p.clips.length) { toast('Add a clip first'); return; }
          let kept = await this.keep(p, 'Saved by you');
          const list = await this.list(p.id);
          const mine = list.find((v) => this.bare(JSON.parse(v.data)) === this.bare(p));
          if (mine && !mine.mine) { mine.mine = true; mine.why = 'Saved by you'; mine.t = Date.now(); list.sort((x, y) => y.t - x.t); await Store.putCache(this.key(p.id), list); kept = true; }
          closeSheet(true);
          toast(kept ? 'Saved this version' : 'This version is already saved');
        } }, 'Save this version'));
      const list = h('div', { class: 'ver-list' });
      for (const v of all) {
        const d = new Date(v.t);
        const day = d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
        list.append(h('button', { class: 'ver', onClick: () => { closeSheet(true); this.restore(v); } },
          h('span', { class: 'ver-pic', style: { backgroundImage: v.thumb ? `url(${v.thumb})` : 'none' } }),
          h('span', { class: 'ver-txt' }, h('b', null, `${day}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`), h('small', null, `${v.why} \u00b7 ${v.clips} clip${v.clips === 1 ? '' : 's'} \u00b7 ${fmt(v.length)}`)),
          h('span', { class: 'ver-go' }, 'Go back')));
      }
      b.append(all.length ? list : h('p', { class: 'hint' }, 'None yet.'));
    }, { tall: all.length > 3 });
  },
};

// ---------- fix the sound: voices evened out, noise cleaned, music under the talking
const FFT = (() => {
  const N = 1024;
  const cos = new Float32Array(N / 2); const sin = new Float32Array(N / 2); const rev = new Uint16Array(N);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < 10; b++) r |= ((i >> b) & 1) << (9 - b); rev[i] = r; }
  // In place; dir 1 = forwards, -1 = back (not scaled).
  function run(re, im, dir) {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len *= 2) {
      const half = len / 2; const step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step]; const s = -dir * sin[k * step];
          const a = i + k; const b = a + half;
          const x = re[b] * c - im[b] * s; const y = re[b] * s + im[b] * c;
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
    }
  }
  return { N, run };
})();

const SoundFix = {
  TARGET: -20, // how loud talking should be (dB, average while talking)

  // How loud the talking is between a and b seconds of a file, and its peaks.
  level(buf, ranges, a, b) {
    const x = buf.getChannelData(0); const sr = buf.sampleRate;
    let e = 0; let n = 0; const peaks = [];
    for (const [s0, e0] of ranges) {
      const i0 = Math.floor(Math.max(a, s0) * sr); const i1 = Math.min(x.length, Math.floor(Math.min(b, e0) * sr));
      for (let i = i0; i < i1; i += 1024) {
        let q = 0; let pk = 0; const z = Math.min(i1, i + 1024);
        for (let j = i; j < z; j += 2) { q += x[j] * x[j]; const v = Math.abs(x[j]); if (v > pk) pk = v; }
        e += q; n += (z - i) / 2; peaks.push(pk);
      }
    }
    if (n < sr * 0.15) return null;
    peaks.sort((p, q) => p - q);
    return { db: 10 * Math.log10(e / n + 1e-10), peak: peaks[Math.floor(peaks.length * 0.98)] || 0 };
  },
  gainFor(lv, max) { return clamp(Math.min(10 ** ((this.TARGET - lv.db) / 20), 1.1 / Math.max(0.01, lv.peak)), 0.15, max); },

  // Takes steady noise (hiss, hum, wind rumble, fans) out of a sound. What the noise is like comes from
  // the gaps between talking. Both channels go through together, so voices stay where they are.
  async clean(buf, ranges, { floor = 0.2, gain = 1, onProgress = () => {} } = {}) {
    const { N, run } = FFT; const hop = N / 4; const half = N / 2;
    const sr = buf.sampleRate; const len = buf.length;
    const L = buf.getChannelData(0); const two = buf.numberOfChannels > 1; const R = two ? buf.getChannelData(1) : L;
    const w = new Float32Array(N);
    for (let i = 0; i < N; i++) w[i] = Math.sin((Math.PI * (i + 0.5)) / N);
    const re = new Float32Array(N); const im = new Float32Array(N); const P = new Float32Array(half + 1);
    const read = (at) => {
      for (let i = 0; i < N; i++) { const j = at + i; const ok = j >= 0 && j < len; re[i] = ok ? L[j] * w[i] : 0; im[i] = ok ? R[j] * w[i] : 0; }
      run(re, im, 1);
      for (let k = 0; k <= half; k++) { const m = (N - k) % N; P[k] = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2; }
    };
    // 1. The noise: the usual level of each pitch while nobody's talking.
    const total = Math.ceil((len + N) / hop);
    const talking = (at) => { const t = (at + half) / sr; return ranges.some(([a, b]) => t > a - 0.05 && t < b + 0.05); };
    let quiet = [];
    for (let f = 0; f < total; f++) if (!talking((f - 3) * hop)) quiet.push(f);
    const energy = (f) => { const at = Math.max(0, (f - 3) * hop); let e = 0; for (let i = at; i < Math.min(len, at + N); i += 8) e += L[i] * L[i]; return e; };
    if (quiet.length < 60) quiet = Array.from({ length: total }, (_, f) => f);
    quiet = quiet.map((f) => [energy(f), f]).filter((x) => x[0] > 1e-7).sort((x, y) => x[0] - y[0]);
    quiet = quiet.slice(0, Math.max(30, Math.floor(quiet.length * (quiet.length === total ? 0.12 : 0.7)))).map((x) => x[1]);
    if (!quiet.length) return null;
    const pick = quiet.filter((_, i) => i % Math.ceil(quiet.length / 240) === 0);
    const seen = [];
    for (const f of pick) { read((f - 3) * hop); seen.push(P.slice()); }
    const noise = new Float32Array(half + 1); const col = new Float32Array(seen.length);
    for (let k = 0; k <= half; k++) { for (let i = 0; i < seen.length; i++) col[i] = seen[i][k]; col.sort(); noise[k] = (col[seen.length >> 1] / 0.693) * 1.4 + 1e-12; }
    // 2. Each moment: every pitch is kept as far as it stands out from the noise (changing smoothly, so
    // no watery warbling).
    const out = [new Float32Array(len), two ? new Float32Array(len) : null];
    const last = new Float32Array(half + 1).fill(1); const g = new Float32Array(half + 1);
    const scale = gain / N / 2;
    let t0 = performance.now();
    for (let f = 0; f < total; f++) {
      const at = (f - 3) * hop;
      read(at);
      for (let k = 0; k <= half; k++) {
        const post = P[k] / noise[k];
        const prior = 0.94 * last[k] + 0.06 * Math.max(0, post - 1);
        g[k] = prior / (1 + prior);
        last[k] = g[k] * g[k] * post;
        if (g[k] < floor) g[k] = floor;
      }
      for (let k = 0; k <= half; k++) {
        const q = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(half, k + 1)]) / 4;
        re[k] *= q; im[k] *= q;
        if (k && k < half) { re[N - k] *= q; im[N - k] *= q; }
      }
      run(re, im, -1);
      for (let i = 0; i < N; i++) { const j = at + i; if (j < 0 || j >= len) continue; out[0][j] += re[i] * w[i] * scale; if (two) out[1][j] += im[i] * w[i] * scale; }
      if (performance.now() - t0 > 40) { onProgress(f / total); await sleep(0); if (Busy.cancelled) throw new Error('cancelled'); t0 = performance.now(); }
    }
    // Loud peaks are rounded off rather than cut flat.
    for (const c of out) if (c) for (let i = 0; i < len; i++) { const v = c[i]; const a = Math.abs(v); if (a > 0.85) c[i] = Math.sign(v) * (0.85 + 0.14 * Math.tanh((a - 0.85) / 0.14)); }
    return { sampleRate: sr, length: len, duration: len / sr, numberOfChannels: two ? 2 : 1, getChannelData: (c) => out[c] };
  },

  sheet() {
    const p = App.p;
    if (!p.clips.length) { toast('Add a clip first'); return; }
    const st = { even: true, clean: 'gentle', dip: true };
    const sw = (label, small, k) => { const x = h('input', { type: 'checkbox', class: 'switch', 'aria-label': label }); x.checked = st[k]; x.addEventListener('change', () => { st[k] = x.checked; }); return h('label', { class: 'switch-row' }, h('span', null, label, h('small', null, small)), x); };
    openSheet('Fix the sound', (b) => {
      b.append(h('p', { class: 'hint' }, 'Snippy listens to your clips, voiceovers and music, and sorts out the sound in one go. Undo puts it all back.'),
        sw('Even out the voices', 'Quiet clips up, loud ones down', 'even'),
        sw('Music under the voices', 'Turns down while someone talks', 'dip'),
        field('Clean up background noise', chips([['off', 'Leave it'], ['gentle', 'Gently'], ['strong', 'Strongly']], st.clean, (v) => { st.clean = v; })),
        h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); this.run(st); } }, h('span', { html: icon('fixsound') }), 'Fix the sound'));
    });
  },

  async run({ even = true, clean = 'gentle', dip = true } = {}) {
    const p = App.p;
    App.player.pause();
    Busy.show('Fixing the sound', 'Listening\u2026');
    Previews.hold(true);
    let voices = 0; let cleaned = 0; const missed = [];
    const plan = []; // [item, changes], made all at once at the end
    try {
      await Versions.keep(p, 'Before Fix the sound');
      const items = [...(p.muteClips ? [] : p.clips), ...p.audio.filter((a) => a.voice)].filter((x) => { const m = Media.get(x.mediaId); return m && m.kind !== 'image' && (x.volume ?? 1) > 0; });
      const byMedia = new Map();
      for (const x of items) { if (!byMedia.has(x.mediaId)) byMedia.set(x.mediaId, []); byMedia.get(x.mediaId).push(x); }
      let n = 0;
      for (const [id, xs] of byMedia) {
        const m = Media.get(id);
        const at = n++ / byMedia.size; const share = 1 / byMedia.size;
        if (Busy.cancelled) throw new Error('cancelled');
        Busy.update(at, `Listening to ${m.name}\u2026`);
        const had = Media.hasSound(id);
        const buf = await Media.audioBuffer(m);
        const ranges = await Media.speech(m);
        const talk = xs.filter((x) => ranges.some(([a, b]) => Math.min(b, x.out) - Math.max(a, x.in) > 0.25));
        if (buf && talk.length) {
          const whole = this.level(buf, ranges, 0, buf.duration);
          const g = even && whole ? this.gainFor(whole, 8) : 1;
          let done = false;
          if (clean !== 'off') {
            const mark = `${clean}:${g.toFixed(3)}`;
            if (m.cl === mark) done = true;
            else {
              try {
                const out = await this.clean(buf, ranges, { floor: clean === 'strong' ? 0.09 : 0.25, gain: g, onProgress: (q) => Busy.update(at + q * share, `Cleaning ${m.name}\u2026`) });
                if (out) { await Media.setClean(m, new Blob([Media.wavOf(out, 0, out.duration)], { type: 'audio/wav' }), mark); done = true; }
              } catch (e) { if (e.message === 'cancelled') throw e; Log.add('clean', m.name, e); missed.push(m.name); }
            }
            if (done) cleaned++;
          }
          for (const x of talk) {
            const lv = even && this.level(buf, ranges, x.in, x.out);
            voices++;
            // The cleaned copy is already at the right level for the whole file; this evens out each part of it.
            const v = lv ? (done ? clamp(this.gainFor(lv, 16) / g, 0.4, 2) : this.gainFor(lv, 2)) : x.volume ?? 1;
            plan.push([x, { clean: done || undefined, cleanGain: done ? Number(g.toFixed(3)) : undefined, volume: Number(v.toFixed(2)) }]);
          }
        }
        if (!had) Media.dropSound(id);
      }
      // Songs louder than the voices come down to the same level (then dip under them).
      const songs = [];
      if (voices) {
        for (const a of p.audio.filter((x) => !x.voice)) {
          const m = Media.get(a.mediaId); const buf = m && await Media.audioBuffer(m);
          const lv = buf && this.level(buf, [[a.in, a.out]], a.in, a.out);
          if (lv) songs.push([a, clamp(10 ** ((this.TARGET + 2 - lv.db) / 20), 0.1, 1)]);
        }
      }
      if (App.p !== p) return;
      Busy.hide();
      if (!voices) { toast('No talking found in your clips or voiceovers, so there was nothing to fix', 4500); return; }
      commit();
      for (const [x, ch] of plan) for (const k in ch) { if (ch[k] === undefined) delete x[k]; else x[k] = ch[k]; }
      if (even) for (const [a, v] of songs) a.volume = Number(v.toFixed(2));
      if (dip && p.audio.some((a) => !a.voice)) { p.duck = true; p.duckTo = Math.min(p.duckTo ?? 0.25, 0.3); }
      changed();
      const bits = [];
      if (even) bits.push(`evened out ${voices} clip${voices === 1 ? '' : 's'}`);
      if (cleaned) bits.push('cleaned the background noise');
      if (dip && songs.length) bits.push('put the music under the voices');
      toast(`Done: ${bits.join(', ') || 'nothing needed changing'}.${missed.length ? ` Couldn\u2019t clean ${missed.join(', ')}.` : ''} Undo puts it back.`, 5000);
    } catch (e) {
      Busy.hide();
      if (e.message !== 'cancelled') { console.error('sound fix', e); toast(`Couldn\u2019t fix the sound: ${e.message}`, 5000); }
    } finally { Previews.hold(false); }
  },
};

// ---------- freeze frame: the picture under the playhead held still for a moment
// Titles, effects, overlays and voiceovers that come after a point move along when time is added or cut.
function shiftAfter(p, fn) {
  for (const list of [p.texts, p.effects, p.overlays || [], p.audio.filter((a) => a.voice)]) for (const x of list) fn(x);
}
async function freezeFrame(c) {
  const p = App.p; const HOLD = 1.5;
  const t = App.player.t;
  App.player.pause();
  const hit = clipsAt(p, t).find((x) => x.clip.id === c.id);
  const m = Media.get(c.mediaId);
  if (!hit || !m || m.kind !== 'video') { toast('Move the playhead over this clip, on the picture to freeze'); return; }
  if (hasRamp(c) && hit.u > 0.1 && clipLen(c) - hit.u > 0.1) { toast('Set the speed curve to Steady to freeze a frame in the middle'); return; }
  Busy.show('Freezing the frame', '', { cancel: false });
  try {
    const cv = document.createElement('canvas'); cv.width = m.width; cv.height = m.height;
    const g = cv.getContext('2d', { alpha: false });
    let ok = false;
    const src = await FrameSource.open(m).catch(() => null);
    if (src) { try { src.draw(g, await src.at(hit.src), 0, 0, m.width, m.height); ok = true; } catch (e) { Log.add('freeze', e); } finally { src.close(); } }
    if (!ok) {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.src = await Media.url(m.id); await Media.once(v, 'loadeddata'); await Media.seekTo(v, hit.src);
      g.drawImage(v, 0, 0, m.width, m.height); v.removeAttribute('src'); v.load();
    }
    const blob = await new Promise((r) => { cv.toBlob(r, 'image/jpeg', 0.95); });
    const still = await Media.add(new File([blob], `${m.name.replace(/\.[^.]+$/, '')} (still).jpg`, { type: 'image/jpeg' }));
    still.taken = m.taken; await Store.putMedia(still);
    commit();
    const i = p.clips.indexOf(c);
    const place = placeAt(c, 'clip', hit.u);
    const f = { ...JSON.parse(JSON.stringify(c)), id: uid('c'), mediaId: still.id, in: 0, out: HOLD, speed: 1, ...place };
    for (const k of ['transition', 'transitionType', 'keys', 'ramp', 'revOf', 'lock', 'clean', 'cleanGain', 'animIn', 'animOut', 'animLoop']) delete f[k];
    let at = t;
    if (hit.u < 0.1) { p.clips.splice(i, 0, f); if (c.transition) { f.transition = c.transition; f.transitionType = c.transitionType; delete c.transition; delete c.transitionType; } at = hit.start; } else if (clipLen(c) - hit.u < 0.1) { p.clips.splice(i + 1, 0, f); at = hit.start + clipLen(c); } else {
      App.sel = { kind: 'clip', id: c.id };
      Edit.split();
      History.past.pop(); // one step to undo, not two
      p.clips.splice(p.clips.indexOf(c) + 1, 0, f);
    }
    shiftAfter(p, (x) => { if (x.start >= at - 0.01) x.start += HOLD; });
    select('clip', f.id);
    changed();
    toast('Froze the frame for 1.5 seconds. Drag its edge to change how long.', 3500);
  } catch (e) { console.error('freeze', e); toast(`Couldn\u2019t freeze that frame: ${e.message}`); } finally { Busy.hide(); }
}

// ---------- cut the pauses: the gaps between talking, taken out
const Pauses = {
  // What would be cut, for gaps longer than min seconds: Map clip → kept [{ s, e }] in the file.
  async find(clips, min) {
    const p = App.p; const plan = new Map(); let gaps = 0; let time = 0;
    for (const c of clips) {
      const m = Media.get(c.mediaId);
      if (!m || m.kind !== 'video' || c.lock || hasRamp(c)) continue;
      const talk = (await Media.speech(m)).filter(([a, b]) => b > c.in && a < c.out);
      if (!talk.length) continue; // nobody talks in it: left alone
      const quiet = []; let t = c.in;
      for (const [a, b] of talk) { if (a - t > min) quiet.push({ s: t, e: a }); t = Math.max(t, b); }
      if (c.out - t > min) quiet.push({ s: t, e: c.out });
      if (!quiet.length) continue;
      const keep = keptRanges(c.in, c.out, quiet, { pad: 0.08 });
      if (!keep.length || (keep.length === 1 && keep[0].e - keep[0].s > c.out - c.in - 0.05)) continue;
      plan.set(c, keep);
      gaps += quiet.length;
      time += (c.out - c.in - keep.reduce((s, k) => s + k.e - k.s, 0)) / (c.speed || 1);
    }
    return { plan, gaps, time, p };
  },
  async sheet(only) {
    const p = App.p;
    const clips = only ? [only] : p.clips;
    if (!clips.length) { toast('Add a clip first'); return; }
    App.player.pause();
    Busy.show('Listening for pauses', '');
    let found;
    try { found = await this.find(clips, 0.6); } catch (e) { toast(e.message); return; } finally { Busy.hide(); }
    openSheet('Cut the pauses', (b) => {
      const say = h('p', { class: 'hint' });
      const go = h('button', { class: 'btn primary wide', onClick: () => { closeSheet(true); this.cut(found); } }, h('span', { html: icon('pauses') }), 'Cut them out');
      const show = () => {
        say.textContent = found.gaps ? `${found.gaps} pause${found.gaps === 1 ? '' : 's'} found. Cutting them makes the video ${found.time.toFixed(1)} seconds shorter.` : 'No pauses that long. Clips where nobody talks are left alone.';
        go.disabled = !found.gaps;
      };
      show();
      b.append(h('p', { class: 'hint' }, 'Takes out the silent gaps between sentences, so talking flows. Titles and effects move along with the pictures.'),
        field('Cut pauses longer than', chips([['0.35', 'A breath'], ['0.6', 'Half a second'], ['1.2', 'A second or more']], '0.6', async (v) => { found = await this.find(clips, Number(v)); show(); })), say, go);
    });
  },
  async cut({ plan, gaps, time }) {
    const p = App.p;
    await Versions.keep(p, 'Before cutting the pauses');
    commit();
    const starts = clipStarts(p); const removed = [];
    p.clips.forEach((c, i) => {
      const keep = plan.get(c); if (!keep) return;
      let t = c.in;
      for (const k of [...keep, { s: c.out, e: c.out }]) { if (k.s - t > 0.01) removed.push({ a: starts[i] + timeAtSrc(c, t), b: starts[i] + timeAtSrc(c, k.s) }); t = k.e; }
    });
    p.clips = p.clips.flatMap((c) => {
      const keep = plan.get(c);
      if (!keep) return [c];
      return keep.map((k, n) => {
        const u0 = timeAtSrc(c, k.s);
        const x = { ...JSON.parse(JSON.stringify(c)), id: n ? uid('c') : c.id, in: k.s, out: k.e };
        if (c.keys) x.keys = [{ t: 0, ...placeAt(c, 'clip', u0) }, ...c.keys.filter((q) => q.t > u0 + 0.05 && q.t < u0 + clipLen(x)).map((q) => ({ ...q, t: q.t - u0 }))];
        if (n) { delete x.transition; delete x.transitionType; delete x.animIn; }
        if (n < keep.length - 1) delete x.animOut;
        return x;
      });
    });
    shiftAfter(p, (x) => {
      const a = rippleTime(x.start, removed);
      if (x.dur != null) x.dur = Math.max(x.kind === 'caption' ? 0.2 : Math.min(x.dur, 1.2), rippleTime(x.start + x.dur, removed) - a);
      x.start = a;
    });
    p.texts = p.texts.filter((x) => !(x.kind === 'caption' && x.dur <= 0.2 && !x.text.trim()));
    select(null);
    App.player.seek(rippleTime(App.player.t, removed));
    changed();
    toast(`Cut ${gaps} pause${gaps === 1 ? '' : 's'}: ${time.toFixed(1)} seconds shorter. Undo puts them back.`, 4000);
  },
};

// ---------- every caption in one list, to read through and fix
// A changed caption keeps its word timing: exactly if the number of words is the same, else shared out by length.
function rewordCaption(x, text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  x.text = words.join(' ');
  if (!x.words) return;
  if (words.length === x.words.length) { x.words = x.words.map((w, i) => ({ ...w, text: words[i] })); return; }
  const a = x.words.length ? x.words[0].s : 0; const b = x.words.length ? x.words[x.words.length - 1].e : x.dur;
  const size = words.reduce((s, w) => s + w.length + 1, 0) || 1;
  let t = a;
  x.words = words.map((w) => { const e = t + ((b - a) * (w.length + 1)) / size; const o = { text: w, s: t, e }; t = e; return o; });
}
Sheets.captionList = function captionList() {
  const p = App.p;
  const caps = () => p.texts.filter((x) => x.kind === 'caption').sort((a, b) => a.start - b.start);
  App.player.pause();
  let told = false; const once = () => { if (!told) { told = true; commit(); } };
  openSheet('Captions', (b) => {
    const list = h('div', { class: 'cap-list' });
    const find = h('input', { class: 'input', type: 'text', placeholder: 'Find', 'aria-label': 'Find' });
    const swap = h('input', { class: 'input', type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with' });
    const draw = () => {
      list.textContent = '';
      for (const x of caps()) {
        const input = h('textarea', { class: 'input cap-text', rows: '1', 'aria-label': `Caption at ${fmt(x.start)}` });
        input.value = x.text;
        const fit = () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight + 2}px`; };
        input.addEventListener('focus', () => App.player.seek(x.start + Math.min(0.3, x.dur / 2)));
        input.addEventListener('input', () => { once(); rewordCaption(x, input.value); fit(); changed({ timeline: false }); });
        const row = h('div', { class: 'cap-row' }, h('button', { class: 'cap-time', 'aria-label': `Go to ${fmt(x.start)}`, onClick: () => App.player.seek(x.start + 0.05) }, fmt(x.start)), input,
          h('button', { class: 'icon-btn', 'aria-label': 'Delete caption', html: icon('trash', 18), onClick: () => { once(); p.texts.splice(p.texts.indexOf(x), 1); row.remove(); changed(); } }));
        list.append(row);
        requestAnimationFrame(fit);
      }
    };
    b.append(h('p', { class: 'hint' }, 'Tap a caption to fix it. The timing of the words is kept.'),
      h('div', { class: 'cap-find' }, find, swap, h('button', { class: 'btn', onClick: () => {
        const q = find.value.trim(); if (!q) { find.focus(); return; }
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); let n = 0;
        for (const x of caps()) if (rx.test(x.text)) { rx.lastIndex = 0; once(); rewordCaption(x, x.text.replace(rx, () => { n++; return swap.value; })); }
        p.texts = p.texts.filter((x) => x.kind !== 'caption' || x.text);
        changed(); draw(); toast(n ? `Changed ${n}` : `\u201c${q}\u201d isn\u2019t in your captions`);
      } }, 'Change all')), list,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => Sheets.captions() }, 'Make them again'),
        h('button', { class: 'btn', style: { color: '#fca5a5' }, onClick: () => { once(); p.texts = p.texts.filter((x) => x.kind !== 'caption'); closeSheet(); toast('Captions removed. Undo brings them back.'); } }, 'Remove all')));
    draw();
  }, { tall: true });
};

// ---------- safe zones: where an app's own buttons cover the video
const Safe = {
  id: null,
  init() { try { this.id = localStorage.getItem('snippy.safe') || null; } catch { /* off */ } if (!SAFE_ZONES[this.id]) this.id = null; },
  set(id) {
    this.id = SAFE_ZONES[id] ? id : null;
    try { if (this.id) localStorage.setItem('snippy.safe', this.id); else localStorage.removeItem('snippy.safe'); } catch { /* not kept */ }
    this.draw();
    if (this.id && App.p.aspect !== '9:16') toast(`Only for 9:16 videos; this one is ${App.p.aspect}`);
  },
  draw() {
    let box = $('#safeZones');
    const cv = $('#stage .preview-canvas');
    const on = this.id && cv && App.p && App.p.aspect === '9:16';
    if (!box) { if (!on) return; box = h('div', { id: 'safeZones', class: 'safe-zones', 'aria-hidden': 'true' }); $('#stage').append(box); }
    box.hidden = !on;
    if (!on) return;
    Object.assign(box.style, { left: `${cv.offsetLeft}px`, top: `${cv.offsetTop}px`, width: `${cv.offsetWidth}px`, height: `${cv.offsetHeight}px` });
    box.textContent = '';
    for (const z of SAFE_ZONES[this.id].zones) box.append(h('div', { class: `safe-zone${z.w < 0.3 ? ' side' : ''}`, style: { left: `${z.x * 100}%`, top: `${z.y * 100}%`, width: `${z.w * 100}%`, height: `${z.h * 100}%` } }, h('span', null, z.label)));
  },
};
Safe.init();
window.addEventListener('resize', () => requestAnimationFrame(() => Safe.draw()));

// ---------- the space around videos that are another shape
// Zooms every clip in until it covers the frame, or puts back the whole picture.
function fillFrame(on) {
  const p = App.p; const a = ASPECTS[p.aspect];
  for (const c of p.clips) {
    const scale = (r) => { c.zoom = Number(((c.zoom || 1) * r).toFixed(4)); for (const k of c.keys || []) if (k.zoom != null) k.zoom = Number((k.zoom * r).toFixed(4)); };
    if (c.filled) { scale(1 / c.filled); delete c.filled; }
    const m = Media.get(c.mediaId); if (!on || !m || !m.width) continue;
    const r = Math.max(a.w / m.width, a.h / m.height) / Math.min(a.w / m.width, a.h / m.height);
    if (r > 1.002) { scale(r); c.filled = r; }
  }
}
Sheets.backdrop = function backdrop() {
  const p = App.p;
  App.player.pause();
  let told = false; const once = () => { if (!told) { told = true; commit(); } };
  openSheet('Background', (b) => {
    const more = h('div');
    const set = (v, redraw = false) => { once(); p.bg = { ...SnippyBackdrop.norm(p.bg), ...v }; changed({ timeline: false }); if (redraw) draw(); };
    const swatches = (key, now) => h('div', { class: 'swatches' }, ...SnippyBackdrop.COLORS.map((x) => h('button', { class: 'swatch', style: { background: x }, 'aria-label': `Colour ${x}`, 'aria-pressed': String(x === now), onClick: () => set({ [key]: x }, true) })),
      (() => { const i = h('input', { type: 'color', class: 'swatch any', value: now, 'aria-label': 'Any colour' }); i.addEventListener('input', () => set({ [key]: i.value })); return i; })());
    const choose = async () => {
      const [m] = (await importFiles((await pickFiles($('#pickMedia'))).slice(0, 1), 'Adding the photo')).filter((x) => x.kind === 'image');
      if (m) set({ photo: m.id }, true); else toast('Pick a photo for the background');
    };
    const draw = () => {
      const bd = SnippyBackdrop.norm(p.bg);
      more.textContent = '';
      if (bd.mode === 'blur') more.append(slider('Blur', { min: 0, max: 1, step: 0.05, value: bd.blur, format: pct, onInput: (v) => set({ blur: v }) }));
      if (SnippyBackdrop.moving(bd)) more.append(slider('Darken', { min: 0, max: 0.9, step: 0.05, value: bd.dark, format: pct, onInput: (v) => set({ dark: v }) }));
      if (bd.mode === 'color') more.append(field('Colour', swatches('color', bd.color)));
      if (bd.mode === 'grad') {
        more.append(field('Ready-made', h('div', { class: 'swatches' }, ...SnippyBackdrop.GRADS.map(([x, y]) => h('button', { class: 'swatch', style: { background: `linear-gradient(160deg, ${x}, ${y})` }, 'aria-label': `${x} to ${y}`, 'aria-pressed': String(x === bd.color && y === bd.color2), onClick: () => set({ color: x, color2: y }, true) })))),
          field('Top', swatches('color', bd.color)), field('Bottom', swatches('color2', bd.color2)));
      }
      if (bd.mode === 'photo') more.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: choose }, bd.photo && Media.get(bd.photo) ? 'Choose another photo' : 'Choose a photo')));
    };
    b.append(h('p', { class: 'hint' }, `Fills the space around videos and photos that aren\u2019t ${p.aspect}.${(p.overlays || []).some((o) => o.hide) ? ' As you\u2019ve hidden something with a blur box, blurred and mirrored backgrounds are kept strongly blurred, so it can\u2019t be seen there.' : ''}`),
      chips(SnippyBackdrop.MODES, SnippyBackdrop.norm(p.bg).mode, (v) => { set({ mode: v }, true); if (v === 'photo' && !SnippyBackdrop.norm(p.bg).photo) choose(); }), more,
      field('Or have no space at all', chips([['whole', 'Show the whole picture'], ['fill', 'Zoom in to fill']], p.clips.some((c) => c.filled) ? 'fill' : 'whole', (v) => { once(); fillFrame(v === 'fill'); changed(); })));
    draw();
  });
};
