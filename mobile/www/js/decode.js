'use strict';
// Reading videos frame by frame, straight from the file, with the phone's own video decoder.
// Much quicker than playing a video and waiting for its pictures, and it can't get stuck half way.
// Only MP4 and MOV files with a kind of video the phone can decode; anything else is played instead.

const Demux = (() => {
  const u16 = (b, o) => (b[o] << 8) | b[o + 1];
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const i32 = (b, o) => u32(b, o) | 0;
  const u64 = (b, o) => u32(b, o) * 2 ** 32 + u32(b, o + 4);
  const four = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

  // The boxes inside b between a and z: [{ type, a (contents start), z }]
  function boxes(b, a, z) {
    const out = [];
    while (a + 8 <= z) {
      let len = u32(b, a); let head = 8;
      if (len === 1) { len = u64(b, a + 8); head = 16; }
      if (len === 0) len = z - a;
      if (len < head) break;
      out.push({ type: four(b, a + 4), a: a + head, z: Math.min(z, a + len) });
      a += len;
    }
    return out;
  }
  const one = (b, box, type) => box && boxes(b, box.a, box.z).find((x) => x.type === type);
  const path = (b, box, ...types) => types.reduce((x, t) => one(b, x, t), box);
  const hex = (n) => n.toString(16).padStart(2, '0');

  // The codec name and setup bytes from the sample description.
  function describe(b, stsd) {
    const e = boxes(b, stsd.a + 8, stsd.z)[0];
    if (!e) return null;
    const width = u16(b, e.a + 24); const height = u16(b, e.a + 26);
    const inner = boxes(b, e.a + 78, e.z);
    const get = (t) => { const x = inner.find((y) => y.type === t); return x ? b.slice(x.a, x.z) : null; };
    if (e.type === 'avc1' || e.type === 'avc3') {
      const d = get('avcC');
      return d && { codec: `${e.type}.${hex(d[1])}${hex(d[2])}${hex(d[3])}`, description: d, width, height };
    }
    if (e.type === 'hvc1' || e.type === 'hev1') {
      const d = get('hvcC');
      if (!d) return null;
      const space = ['', 'A', 'B', 'C'][d[1] >> 6];
      let compat = u32(d, 2); let rev = 0;
      for (let i = 0; i < 32; i++) { rev = (rev << 1) | (compat & 1); compat >>>= 1; }
      let cons = [...d.slice(6, 12)];
      while (cons.length && !cons[cons.length - 1]) cons = cons.slice(0, -1);
      return { codec: [e.type, `${space}${d[1] & 31}`, (rev >>> 0).toString(16), `${d[1] & 32 ? 'H' : 'L'}${d[12]}`, ...cons.map((x) => x.toString(16))].join('.'), description: d, width, height };
    }
    if (e.type === 'av01') {
      const d = get('av1C');
      if (!d) return null;
      const depth = d[2] & 64 ? (d[2] & 32 ? 12 : 10) : 8;
      return { codec: `av01.${d[1] >> 5}.${String(d[1] & 31).padStart(2, '0')}${d[2] & 128 ? 'H' : 'M'}.${String(depth).padStart(2, '0')}`, width, height };
    }
    if (e.type === 'vp09') {
      const d = get('vpcC');
      // Clips filmed in the app don't give a level: a high one is asked for.
      return d && { codec: `vp09.${String(d[4]).padStart(2, '0')}.${String(d[5] || 51).padStart(2, '0')}.${String((d[6] >> 4) || 8).padStart(2, '0')}`, width, height };
    }
    return null;
  }

  // Quarter turns from the track's matrix.
  function turned(b, tkhd) {
    const o = tkhd.a + (b[tkhd.a] === 1 ? 52 : 40);
    const [m0, m1] = [i32(b, o) / 65536, i32(b, o + 4) / 65536];
    return ((Math.round(Math.atan2(m1, m0) / (Math.PI / 2)) * 90) + 360) % 360;
  }

  function table(b, stbl, TS) {
    const at = (t) => one(b, stbl, t);
    const stts = at('stts'); const stsz = at('stsz'); const stsc = at('stsc'); const co = at('stco') || at('co64'); const ctts = at('ctts'); const stss = at('stss');
    if (!stts || !stsz || !stsc || !co) return null;
    const fixed = u32(b, stsz.a + 4); const n = u32(b, stsz.a + 8);
    if (!n) return [];
    const S = new Array(n);
    let i = 0; let t = 0;
    for (let k = 0, o = stts.a + 8, c = u32(b, stts.a + 4); k < c; k++, o += 8) for (let j = u32(b, o), d = u32(b, o + 4); j > 0 && i < n; j--) { S[i++] = { t, c: 0, d, key: !stss, size: 0, off: 0 }; t += d; }
    if (i < n) return null;
    if (ctts) { i = 0; for (let k = 0, o = ctts.a + 8, c = u32(b, ctts.a + 4); k < c; k++, o += 8) for (let j = u32(b, o), d = i32(b, o + 4); j > 0 && i < n; j--) S[i++].c = d; }
    if (stss) for (let k = 0, o = stss.a + 8, c = u32(b, stss.a + 4); k < c; k++, o += 4) { const q = S[u32(b, o) - 1]; if (q) q.key = true; }
    for (i = 0; i < n; i++) S[i].size = fixed || u32(b, stsz.a + 12 + i * 4);
    const big = co.type === 'co64'; const chunks = u32(b, co.a + 4); const runs = u32(b, stsc.a + 4);
    i = 0;
    for (let r = 0; r < runs; r++) {
      const o = stsc.a + 8 + r * 12;
      const last = r + 1 < runs ? u32(b, o + 12) - 1 : chunks;
      for (let c = u32(b, o) - 1; c < last && i < n; c++) {
        let off = big ? u64(b, co.a + 8 + c * 8) : u32(b, co.a + 8 + c * 4);
        for (let k = u32(b, o + 4); k > 0 && i < n; k--) { S[i].off = off; off += S[i].size; i++; }
      }
    }
    if (i < n) return null;
    for (const s of S) { s.pts = (s.t + s.c) / TS; s.dur = s.d / TS; }
    return S;
  }

  // Videos recorded in pieces (moof boxes), as a camera recording in the app makes.
  async function pieces(read, size, from, id, TS, trex) {
    const S = [];
    let at = from; let clock = 0;
    while (at + 8 <= size) {
      const h = await read(at, Math.min(size, at + 16));
      let len = u32(h, 0); if (len === 1) len = u64(h, 8); if (!len) len = size - at;
      if (len < 8) break;
      if (four(h, 4) === 'moof') {
        const b = await read(at, at + len);
        for (const traf of boxes(b, 8, b.length).filter((x) => x.type === 'traf')) {
          const tf = one(b, traf, 'tfhd');
          if (!tf || u32(b, tf.a + 4) !== id) continue;
          const f = u32(b, tf.a) & 0xffffff; let o = tf.a + 8;
          let base = at; const def = { ...trex };
          if (f & 1) { base = u64(b, o); o += 8; }
          if (f & 2) o += 4;
          if (f & 8) { def.d = u32(b, o); o += 4; }
          if (f & 16) { def.size = u32(b, o); o += 4; }
          if (f & 32) def.flags = u32(b, o);
          const td = one(b, traf, 'tfdt');
          if (td) clock = b[td.a] ? u64(b, td.a + 4) : u32(b, td.a + 4);
          let pos = base;
          for (const tr of boxes(b, traf.a, traf.z).filter((x) => x.type === 'trun')) {
            const g = u32(b, tr.a) & 0xffffff; const n = u32(b, tr.a + 4); let q = tr.a + 8;
            if (g & 1) { pos = base + i32(b, q); q += 4; }
            let first = null;
            if (g & 4) { first = u32(b, q); q += 4; }
            for (let k = 0; k < n; k++) {
              const s = { d: def.d, size: def.size, c: 0 }; let fl = k === 0 && first != null ? first : def.flags;
              if (g & 0x100) { s.d = u32(b, q); q += 4; }
              if (g & 0x200) { s.size = u32(b, q); q += 4; }
              if (g & 0x400) { fl = u32(b, q); q += 4; }
              if (g & 0x800) { s.c = i32(b, q); q += 4; }
              S.push({ off: pos, size: s.size, key: !(fl & 0x10000), pts: (clock + s.c) / TS, dur: s.d / TS });
              pos += s.size; clock += s.d;
            }
          }
        }
      }
      at += len;
    }
    return S;
  }

  // Everything needed to decode a file's video: { codec, description, width, height, turn, samples } or null.
  async function open(blob) {
    const read = async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
    let at = 0; let moov = null; let after = 0;
    for (let k = 0; k < 400 && at + 8 <= blob.size; k++) {
      const h = await read(at, Math.min(blob.size, at + 16));
      let len = u32(h, 0); if (len === 1) len = u64(h, 8); if (!len) len = blob.size - at;
      if (len < 8) return null;
      if (four(h, 4) === 'moov') { moov = await read(at, at + len); after = at + len; break; }
      at += len;
    }
    if (!moov) return null;
    const root = boxes(moov, 0, moov.length)[0];
    for (const trak of boxes(moov, root.a, root.z).filter((x) => x.type === 'trak')) {
      const hdlr = path(moov, trak, 'mdia', 'hdlr');
      if (!hdlr || four(moov, hdlr.a + 8) !== 'vide') continue;
      const tkhd = one(moov, trak, 'tkhd'); const mdhd = path(moov, trak, 'mdia', 'mdhd'); const stbl = path(moov, trak, 'mdia', 'minf', 'stbl');
      const TS = u32(moov, mdhd.a + (moov[mdhd.a] === 1 ? 20 : 12));
      const d = describe(moov, one(moov, stbl, 'stsd'));
      if (!d) return null;
      let S = table(moov, stbl, TS);
      if (!S) return null;
      const id = u32(moov, tkhd.a + (moov[tkhd.a] === 1 ? 20 : 12));
      if (!S.length) {
        const tx = boxes(moov, root.a, root.z).filter((x) => x.type === 'mvex').flatMap((x) => boxes(moov, x.a, x.z)).find((x) => x.type === 'trex' && u32(moov, x.a + 4) === id);
        S = await pieces(read, blob.size, after, id, TS, tx ? { d: u32(moov, tx.a + 12), size: u32(moov, tx.a + 16), flags: u32(moov, tx.a + 20) } : { d: 0, size: 0, flags: 0 });
      }
      if (!S.length) return null;
      // The edit list says where in the track the video starts (hides frames kept only for look-ahead).
      let shift = 0;
      const elst = path(moov, trak, 'edts', 'elst');
      if (elst) {
        const v1 = moov[elst.a] === 1; const mvhd = one(moov, root, 'mvhd'); const MTS = u32(moov, mvhd.a + (moov[mvhd.a] === 1 ? 20 : 12)) || 1000;
        let o = elst.a + 8; let empty = 0;
        for (let k = 0, n = u32(moov, elst.a + 4); k < n; k++, o += v1 ? 20 : 12) {
          const dur = v1 ? u64(moov, o) : u32(moov, o);
          const start = v1 ? (u32(moov, o + 8) === 0xffffffff ? -1 : u64(moov, o + 8)) : i32(moov, o + 4);
          if (start === -1) { empty += dur / MTS; continue; }
          shift = start / TS - empty; break;
        }
      }
      for (const s of S) s.pts -= shift;
      return { ...d, turn: turned(moov, tkhd), samples: S };
    }
    return null;
  }
  return { open };
})();

// One video being read forwards (jumping when asked for somewhere else).
class FrameSource {
  static supported() { return typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined'; }

  // known: a Map that remembers each file's details, for opening it again.
  static async open(m, known = new Map()) {
    if (!this.supported()) return null;
    const blob = await Store.getBlob(m.id);
    if (!known.has(m.id)) known.set(m.id, blob ? await Demux.open(blob) : null);
    const info = known.get(m.id);
    if (!info) return null;
    const base = { codec: info.codec, codedWidth: info.width, codedHeight: info.height, ...(info.description ? { description: info.description } : {}) };
    for (const hw of ['prefer-hardware', 'no-preference']) {
      const cfg = { ...base, hardwareAcceleration: hw };
      try { if ((await VideoDecoder.isConfigSupported(cfg)).supported) return new FrameSource(m, blob, info, cfg); } catch { /* next */ }
    }
    return null;
  }

  constructor(m, blob, info, cfg) {
    Object.assign(this, { m, blob, info, cfg, S: info.samples, frames: [], next: 0, dec: null, error: null, wake: null, buf: null, bufAt: 0, flushed: false });
    this.w = info.turn % 180 ? info.height : info.width;
    this.h = info.turn % 180 ? info.width : info.height;
    this.first = Math.min(...this.S.slice(0, 32).map((s) => s.pts));
  }

  start() {
    this.dec = new VideoDecoder({
      output: (f) => { this.frames.push(f); this.poke(); },
      error: (e) => { this.error = e; this.poke(); },
    });
    this.dec.configure(this.cfg);
  }
  poke() { if (this.wake) { const w = this.wake; this.wake = null; w(); } }

  drop() { for (const f of this.frames) f.close(); this.frames = []; }

  async data(s) {
    if (!this.buf || s.off < this.bufAt || s.off + s.size > this.bufAt + this.buf.length) {
      this.bufAt = s.off;
      this.buf = new Uint8Array(await this.blob.slice(s.off, Math.max(s.off + s.size, s.off + 4 * 1024 * 1024)).arrayBuffer());
    }
    return this.buf.subarray(s.off - this.bufAt, s.off - this.bufAt + s.size);
  }

  // The stand-alone picture at or before time t (samples are in decoding order).
  keyBefore(t) {
    let k = 0;
    for (let i = 0; i < this.S.length; i++) if (this.S[i].key) { if (this.S[i].pts <= t + 1e-4) k = i; else break; }
    return k;
  }

  // The picture showing at time t, as a VideoFrame that stays good until the next call.
  async at(t, stop = () => false) {
    t = Math.max(t, this.first) + 0.0005;
    const us = t * 1e6;
    const cur = this.frames[0];
    const kb = this.keyBefore(t);
    // Behind where it is, or far enough ahead that starting from a later stand-alone picture is quicker.
    if (!this.dec || (cur && us < cur.timestamp) || (!cur && this.want != null && t < this.want) || kb > this.next + 2) {
      if (this.dec && this.dec.state !== 'closed') this.dec.close();
      this.drop();
      this.error = null; this.flushed = false;
      this.start();
      this.next = kb;
    }
    this.want = t;
    const deadline = performance.now() + 5000;
    for (;;) {
      if (this.error) throw this.error;
      while (this.frames.length > 1 && this.frames[1].timestamp <= us) this.frames.shift().close();
      if (this.frames.length > 1 || (this.frames.length && this.done)) return this.frames[0];
      if (stop()) return null;
      if (performance.now() > deadline) throw new Error('the decoder stopped answering');
      if (this.next < this.S.length) {
        this.done = false;
        if (this.dec.decodeQueueSize < 6) {
          const s = this.S[this.next++];
          this.dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.pts * 1e6), duration: Math.round(s.dur * 1e6), data: await this.data(s) }));
          if (this.dec.decodeQueueSize < 3) continue;
        }
      } else if (!this.flushed) {
        this.flushed = true;
        await Promise.race([this.dec.flush(), sleep(5000)]);
        this.done = true;
        continue;
      } else if (!this.frames.length) throw new Error('no picture at the end');
      await new Promise((r) => { this.wake = r; setTimeout(r, 15); });
    }
  }

  // Draws a frame the right way up.
  draw(g, f, x, y, w, h) {
    const r = this.info.turn;
    if (!r) { g.drawImage(f, x, y, w, h); return; }
    g.save();
    g.translate(x + w / 2, y + h / 2);
    g.rotate((r * Math.PI) / 180);
    if (r % 180) g.drawImage(f, -h / 2, -w / 2, h, w); else g.drawImage(f, -w / 2, -h / 2, w, h);
    g.restore();
  }

  close() {
    this.drop();
    if (this.dec && this.dec.state !== 'closed') this.dec.close();
    this.dec = null; this.buf = null;
  }
}
