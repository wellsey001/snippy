'use strict';
// Media: bringing videos, photos and songs in from the phone, and everything Snippy learns
// about them (length, size, thumbnails, sound, beats, lively moments).

const Media = (() => {
  const items = new Map(); // id → media record
  const urls = new Map(); // id → object URL
  const audioBufs = new Map(); // id → Promise<AudioBuffer|null>

  const kindOf = (f) => (f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : f.type.startsWith('audio/') ? 'audio'
    : /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(f.name) ? 'video' : /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name) ? 'image' : /\.(mp3|m4a|aac|wav|ogg|flac|opus)$/i.test(f.name) ? 'audio' : null);

  async function url(id) {
    if (urls.has(id)) return urls.get(id);
    const blob = await Store.getBlob(id);
    if (!blob) return null;
    const u = URL.createObjectURL(blob);
    urls.set(id, u);
    return u;
  }
  const get = (id) => items.get(id);

  async function load(ids) {
    for (const id of ids) {
      if (items.has(id)) continue;
      const m = await Store.getMedia(id);
      if (m) { items.set(id, m); await url(id); }
    }
  }

  function once(el, ev, ms = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timed out waiting for ${ev}`)), ms);
      el.addEventListener(ev, () => { clearTimeout(t); resolve(); }, { once: true });
      el.addEventListener('error', () => { clearTimeout(t); reject(new Error('This file can’t be played on this phone')); }, { once: true });
    });
  }

  // A small JPEG of a video frame (or a photo).
  function snap(el, w, h, maxW = 160) {
    const sw = el.videoWidth || el.naturalWidth || w;
    const sh = el.videoHeight || el.naturalHeight || h;
    const s = Math.min(1, maxW / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(sw * s));
    c.height = Math.max(2, Math.round(sh * s));
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }

  async function seekTo(v, t) {
    if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return;
    v.currentTime = t;
    await once(v, 'seeked', 8000);
  }

  // Reads one file in. Returns its media record.
  // Adds a file, or throws an error with .code: 'kind' (not a file for Snippy), 'space' (the phone's
  // full) or 'open' (it can't be opened here as it is).
  async function add(file) {
    const bad = (code, msg, from) => Object.assign(new Error(`${file.name}: ${msg}`), { code, file, from });
    if (!file.size) throw bad('open', 'it\u2019s empty');
    let id = null;
    try { return await read(file, (x) => { id = x; }); } catch (e) {
      if (e.code) throw e;
      Log.add('add:', file.name, file.type, `${(file.size / 1e6).toFixed(1)} MB`, e);
      if (id) { if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } await Store.deleteBlob(id).catch(() => {}); }
      if (e.name === 'QuotaExceededError' || /quota|space/i.test(e.message || '')) throw bad('space', 'there isn\u2019t enough space left on your phone', e);
      throw bad('open', 'it can\u2019t be opened', e);
    }
  }
  async function read(file, made) {
    const kind = kindOf(file);
    if (!kind) throw new Error('not a kind the picker knows');
    const id = uid('m'); made(id);
    await Store.putBlob(id, file);
    const u = URL.createObjectURL(file);
    urls.set(id, u);
    const m = { id, name: file.name, kind, duration: 0, width: 0, height: 0, hasAudio: kind !== 'image', thumb: null, strip: [], size: file.size, added: Date.now() };
    if (kind === 'image') {
      const img = new Image();
      img.src = u;
      await img.decode();
      m.width = img.naturalWidth; m.height = img.naturalHeight; m.duration = 3;
      m.thumb = snap(img, m.width, m.height);
      m.strip = [m.thumb];
    } else if (kind === 'audio') {
      const a = new Audio();
      a.preload = 'metadata';
      a.src = u;
      await once(a, 'loadedmetadata');
      m.duration = a.duration;
    } else {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.src = u;
      await once(v, 'loadedmetadata');
      // Videos filmed in the app don't say how long they are until they've been read to the end.
      if (!Number.isFinite(v.duration)) {
        const d = await Demux.open(file).catch(() => null);
        if (d) m.duration = d.samples.reduce((e, s) => Math.max(e, s.pts + s.dur), 0);
        else { v.currentTime = 1e7; await once(v, 'seeked', 20000).catch(() => {}); m.duration = Number.isFinite(v.duration) ? v.duration : v.currentTime; }
      } else m.duration = v.duration;
      m.width = v.videoWidth; m.height = v.videoHeight;
      // Some videos open but have no picture this phone can show: better to say so now than in an edit.
      if (!v.videoWidth) throw new Error('no picture');
      if (v.readyState < 2) await once(v, 'loadeddata').catch(() => {});
      if (v.error) throw new Error(v.error.message || 'the picture can\u2019t be read');
      await seekTo(v, Math.min(0.15, m.duration / 2)).catch(() => {});
      m.thumb = snap(v);
      v.removeAttribute('src'); v.load();
    }
    await Store.putMedia(m);
    items.set(id, m);
    return m;
  }

  // A row of frames across the video, for the timeline (made in the background).
  async function strip(m, n = 10) {
    if (m.kind !== 'video' || (m.strip && m.strip.length >= n)) return m.strip;
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.src = await previewUrl(m.id);
    try {
      await once(v, 'loadeddata');
      const out = [];
      for (let i = 0; i < n; i++) {
        await seekTo(v, Math.min(m.duration - 0.05, ((i + 0.5) / n) * m.duration));
        out.push(snap(v, 0, 0, 120));
      }
      m.strip = out;
      await Store.putMedia(m);
    } catch { /* keep the thumbnail only */ }
    v.removeAttribute('src'); v.load();
    return m.strip;
  }

  // The sound of a video or song, decoded (null when it has none).
  function audioBuffer(m) {
    if (!audioBufs.has(m.id)) {
      audioBufs.set(m.id, (async () => {
        if (m.kind === 'image') return null;
        try {
          const blob = await Store.getBlob(m.id);
          const ab = await blob.arrayBuffer();
          const ctx = new OfflineAudioContext(2, 2, 48000);
          const buf = await ctx.decodeAudioData(ab);
          let peak = 0;
          const ch = buf.getChannelData(0);
          for (let i = 0; i < ch.length; i += 97) peak = Math.max(peak, Math.abs(ch[i]));
          if (peak < 1e-4) { m.hasAudio = false; return null; }
          return buf;
        } catch {
          m.hasAudio = false;
          return null;
        }
      })());
    }
    return audioBufs.get(m.id);
  }

  // A copy with the background noise taken out (Fix the sound), and the sound an item on the timeline uses.
  const cleanId = (id) => `${id}:cl`;
  async function setClean(m, blob, mark) {
    await Store.putBlob(cleanId(m.id), blob);
    if (urls.has(cleanId(m.id))) { URL.revokeObjectURL(urls.get(cleanId(m.id))); urls.delete(cleanId(m.id)); }
    audioBufs.delete(cleanId(m.id));
    m.cl = mark;
    await Store.putMedia(m);
    window.dispatchEvent(new CustomEvent('snippy-clean', { detail: m.id }));
  }
  const isClean = (x) => { const m = x.clean && items.get(x.mediaId); return Boolean(m && m.cl); };
  async function soundOf(x) {
    const m = items.get(x.mediaId);
    if (isClean(x)) { const b = await audioBuffer({ id: cleanId(m.id), kind: 'audio' }); if (b) return b; }
    return audioBuffer(m);
  }

  // Mono samples at a lower rate (for beat finding and speech).
  function mono(buf, rate, from = 0, to = Infinity) {
    const a = Math.max(0, Math.floor(from * buf.sampleRate));
    const b = Math.min(buf.length, Math.floor(Math.min(to, buf.duration) * buf.sampleRate));
    const ratio = buf.sampleRate / rate;
    const n = Math.max(0, Math.floor((b - a) / ratio));
    const out = new Float32Array(n);
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    for (let i = 0; i < n; i++) {
      const s0 = a + Math.floor(i * ratio);
      const s1 = Math.min(b, a + Math.floor((i + 1) * ratio));
      let sum = 0; let cnt = 0;
      for (let s = s0; s < s1; s++) for (const ch of chans) { sum += ch[s]; cnt++; }
      out[i] = cnt ? sum / cnt : 0;
    }
    return out;
  }

  async function beats(m) {
    const key = `beats2:${m.id}`;
    const hit = await Store.getCache(key);
    if (hit) return hit;
    const buf = await audioBuffer(m);
    if (!buf) return { bpm: 0, beats: [] };
    const r = SnippyBeats.detectBeats(mono(buf, 16000), 16000);
    await Store.putCache(key, r);
    return r;
  }

  // How lively each moment of a video is (every `step` seconds): movement and loudness, with
  // dark and blurry moments marked down. For AutoCut.
  // One video element for all the watching. Phones only have a few video decoders, and a new element
  // per clip can run them out on a long AutoCut (the next clip then never loads and times out).
  let probe = null;
  function probeVideo(fresh) {
    if (fresh && probe) { probe.removeAttribute('src'); probe.load(); probe = null; }
    if (!probe) { probe = document.createElement('video'); probe.muted = true; probe.playsInline = true; probe.preload = 'auto'; }
    return probe;
  }

  async function liveliness(m, onProgress, step = 0.5) {
    const key = `lively1:${m.id}`;
    const hit = await Store.getCache(key);
    if (hit) return hit;
    if (m.kind === 'image') return { step: m.duration, score: [0.5] };
    let v = probeVideo(false);
    try {
      v.src = await previewUrl(m.id);
      await once(v, 'loadeddata');
    } catch {
      // A stuck decoder: start again with a fresh element, once
      v = probeVideo(true);
      v.src = await previewUrl(m.id);
      await once(v, 'loadeddata', 25000);
    }
    const W = 64; const H = 36;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    const n = Math.max(1, Math.floor(m.duration / step));
    const motion = []; const bright = []; const sharp = [];
    let prev = null;
    for (let k = 0; k < n; k++) {
      await seekTo(v, Math.min(m.duration - 0.05, k * step + step / 2));
      g.drawImage(v, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      const lum = new Float32Array(W * H);
      let sum = 0;
      for (let i = 0; i < W * H; i++) { lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += lum[i]; }
      let lap = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; lap += Math.abs(4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - W] - lum[i + W]); }
      let mo = 0;
      if (prev) for (let i = 0; i < lum.length; i++) mo += Math.abs(lum[i] - prev[i]);
      prev = lum;
      bright.push(sum / lum.length);
      sharp.push(lap / ((W - 2) * (H - 2)));
      motion.push(k ? mo / lum.length : 0);
      if (onProgress) onProgress((k + 1) / n);
    }
    if (motion.length > 1) motion[0] = motion[1];
    v.removeAttribute('src'); v.load();
    // Loudness per step. The decoded sound is let go afterwards unless something else already had it:
    // kept for every clip of a long AutoCut, it runs the phone out of memory.
    const loud = new Array(n).fill(-40);
    const had = audioBufs.has(m.id);
    const buf = await audioBuffer(m);
    if (!had) audioBufs.delete(m.id);
    if (buf) {
      const ch = buf.getChannelData(0);
      for (let k = 0; k < n; k++) {
        const a = Math.floor(k * step * buf.sampleRate);
        const b = Math.min(ch.length, Math.floor((k + 1) * step * buf.sampleRate));
        let s = 0;
        for (let i = a; i < b; i += 4) s += ch[i] * ch[i];
        loud[k] = 10 * Math.log10(s / Math.max(1, (b - a) / 4) + 1e-9);
      }
    }
    const base = livelyScore(loud, motion);
    const score = base.map((v, k) => v - (bright[k] < 35 ? 1.5 : 0) - (sharp[k] < 4 ? 1 : 0));
    const r = { step, score };
    await Store.putCache(key, r);
    return r;
  }

  // Part of a sound (a to b seconds) as a .wav file. Tiny fades keep the ends from clicking.
  function wavOf(buf, a, b) {
    const sr = buf.sampleRate;
    const i0 = Math.max(0, Math.floor(a * sr));
    const i1 = Math.min(buf.length, Math.floor(b * sr));
    const n = Math.max(1, i1 - i0);
    const chans = Math.min(2, buf.numberOfChannels);
    const data = [];
    for (let c = 0; c < chans; c++) data.push(buf.getChannelData(c));
    const wav = new DataView(new ArrayBuffer(44 + n * chans * 2));
    const str = (o, t) => { for (let i = 0; i < t.length; i++) wav.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); wav.setUint32(4, 36 + n * chans * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, chans, true); wav.setUint32(24, sr, true);
    wav.setUint32(28, sr * chans * 2, true); wav.setUint16(32, chans * 2, true); wav.setUint16(34, 16, true);
    str(36, 'data'); wav.setUint32(40, n * chans * 2, true);
    const fade = Math.min(Math.floor(sr * 0.02), Math.floor(n / 4));
    let o = 44;
    for (let i = 0; i < n; i++) {
      const g = i < fade ? i / fade : i >= n - fade ? (n - 1 - i) / fade : 1;
      for (let c = 0; c < chans; c++) {
        const v = Math.max(-1, Math.min(1, (data[c][i0 + i] || 0) * g));
        wav.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        o += 2;
      }
    }
    return wav.buffer;
  }

  // A cropped copy of a song (from a to b seconds), as its own media.
  async function cropped(m, a, b) {
    const buf = await audioBuffer(m);
    if (!buf) throw new Error('This song couldn\u2019t be read');
    const base = m.name.replace(/\.[^.]+$/, '');
    const label = `${base} (${fmt(Math.round(a))}\u2013${fmt(Math.round(b))})`;
    const nm = await add(new File([wavOf(buf, a, b)], `${base} cropped.wav`, { type: 'audio/wav' }));
    nm.name = label;
    nm.cropOf = { name: m.name, a, b };
    await Store.putMedia(nm);
    return nm;
  }

  // When someone's talking: [[from, to], …] in seconds. Talking comes and goes well above the
  // quiet parts, in the voice's range; steady noise and wind don't count.
  async function speech(m) {
    if (m.kind === 'image') return [];
    const key = `speech1:${m.id}`;
    const hit = await Store.getCache(key);
    if (hit) return hit;
    const had = audioBufs.has(m.id);
    const buf = await audioBuffer(m);
    if (!had) audioBufs.delete(m.id);
    let out = [];
    if (buf) {
      const R = 8000;
      const x = mono(buf, R);
      const hop = R * 0.05;
      const n = Math.floor(x.length / hop);
      const db = new Float32Array(n);
      let lp = 0; // takes out rumble below about 200 Hz
      const a = 1 - Math.exp((-2 * Math.PI * 200) / R);
      for (let k = 0; k < n; k++) {
        let e = 0;
        for (let i = k * hop; i < (k + 1) * hop; i++) { lp += a * (x[i] - lp); const y = x[i] - lp; e += y * y; }
        db[k] = 10 * Math.log10(e / hop + 1e-10);
      }
      const sorted = Float32Array.from(db).sort();
      const floor = sorted[Math.floor(n * 0.15)] || -100;
      const th = Math.max(floor + 11, -44);
      let from = -1;
      for (let k = 0; k <= n; k++) {
        const on = k < n && db[k] > th;
        if (on && from < 0) from = k;
        if (!on && from >= 0) { out.push([from * 0.05, k * 0.05]); from = -1; }
      }
      const merged = [];
      for (const r of out) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 0.45) l[1] = r[1]; else merged.push(r); }
      out = merged.filter((r) => r[1] - r[0] >= 0.25).map(([s, e]) => [Math.max(0, s - 0.08), e + 0.1]);
    }
    await Store.putCache(key, out);
    return out;
  }

  // When it was taken (ms), or null. A file's own date only counts if it isn't just "a moment ago"
  // (some phones give a picked file the time it was picked).
  async function dateOf(m) {
    if (m.taken !== undefined) return m.taken;
    const blob = await Store.getBlob(m.revOf || m.id).catch(() => null);
    const src = m.revOf ? items.get(m.revOf) || m : m;
    let t = null;
    if (blob) {
      const own = blob.lastModified && Date.now() - blob.lastModified > 6e5 && Math.abs((m.added || 0) - blob.lastModified) > 6e5 ? blob.lastModified : null;
      const r = await SnippyDates.mediaDate({ kind: src.kind, name: src.name, size: blob.size, read: async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()), fileTime: own });
      t = r ? r.t : null;
    }
    m.taken = t;
    await Store.putMedia(m);
    return t;
  }

  // The small preview copy if there is one, else the video itself.
  async function previewUrl(id) {
    const m = items.get(id);
    if (!m || !m.pv) return url(id);
    const key = `${id}:pv`;
    if (urls.has(key)) return urls.get(key);
    const blob = await Store.getBlob(key);
    if (!blob) { m.pv = false; return url(id); }
    const u = URL.createObjectURL(blob);
    urls.set(key, u);
    return u;
  }

  // Lets go of media nothing uses (a song that was swapped for its cropped copy).
  async function forget(id) {
    items.delete(id);
    audioBufs.delete(id);
    if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
    await Store.deleteMedia(id).catch(() => {});
    await Store.deleteBlob(id).catch(() => {});
    await Store.deleteBlob(`${id}:pv`).catch(() => {});
    await Store.deleteBlob(cleanId(id)).catch(() => {});
  }

  return { add, load, get, url, strip, audioBuffer, mono, beats, liveliness, items, kindOf, seekTo, once, cropped, forget, wavOf, speech, setClean, isClean, soundOf, cleanId, dateOf, previewUrl, hasSound: (id) => audioBufs.has(id), dropSound: (id) => { audioBufs.delete(id); } };
})();
