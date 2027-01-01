'use strict';

// When a photo or video was taken: from the details saved inside the file, else from its name
// (IMG_20261222_153000, IMG-20261222-WA0001, Screenshot 2026-12-22…), else the file's own date.
// read(from, to) gives a Promise of a Uint8Array. Shared by both apps.

(function () {
  const local = (y, mo, d, h = 12, mi = 0, s = 0) => {
    [y, mo, d, h, mi, s] = [y, mo, d, h, mi, s].map(Number);
    if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
    return new Date(y, mo - 1, d, h, mi, s).getTime();
  };

  function fromName(name) {
    const m = /(?:^|\D)((?:19|20)\d\d)[-_. ]?([01]\d)[-_. ]?([0-3]\d)(?:(?:[-_ T.]|at|,)*([0-2]\d)[-_.: ]?([0-5]\d)[-_.: ]?([0-5]\d)(?=\D|$|\d{3}\D))?/i.exec(name || '');
    if (!m) return null;
    return m[4] ? local(m[1], m[2], m[3], m[4], m[5], m[6]) : local(m[1], m[2], m[3]);
  }

  // Photos (JPEG, HEIC, PNG…) keep it as plain text, "2026:12:22 15:30:00". When there are several
  // (edited later, say), the earliest is when it was taken.
  function fromPhoto(bytes) {
    let best = null;
    const digit = (c) => c >= 48 && c <= 57;
    for (let i = 0; i + 19 <= bytes.length; i++) {
      if (bytes[i + 4] !== 58 || bytes[i + 7] !== 58 || bytes[i + 13] !== 58 || bytes[i + 16] !== 58 || bytes[i + 10] !== 32 || !digit(bytes[i])) continue;
      const t = String.fromCharCode(...bytes.subarray(i, i + 19));
      const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(t);
      const v = m && local(...m.slice(1));
      if (v && (best == null || v < best)) best = v;
    }
    return best;
  }

  // MP4 and MOV: the movie header's creation time (seconds since 1904, UTC).
  async function fromMovie(read, size) {
    const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    const type = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    let at = 0;
    let end = size;
    for (let steps = 0; at + 8 <= end && steps < 200; steps++) {
      const b = await read(at, Math.min(size, at + 40));
      if (b.length < 8) return null;
      let len = u32(b, 0);
      let head = 8;
      if (len === 1) { len = u32(b, 8) * 2 ** 32 + u32(b, 12); head = 16; }
      if (len === 0) len = end - at;
      const k = type(b, 4);
      if (k === 'moov') { end = at + len; at += head; continue; }
      if (k === 'mvhd') {
        const v = b[head];
        const secs = v === 1 ? u32(b, head + 4) * 2 ** 32 + u32(b, head + 8) : u32(b, head + 4);
        const ms = (secs - 2082844800) * 1000;
        return ms > Date.UTC(1990, 0, 1) && ms < Date.now() + 864e5 * 2 ? ms : null;
      }
      if (len < head) return null;
      at += len;
    }
    return null;
  }

  // Returns { t, from: 'inside' | 'name' | 'file' } or null. fileTime: the file's own date, if any.
  async function mediaDate({ kind, name, size, read, fileTime }) {
    let t = null;
    try {
      const K = 768 * 1024;
      t = kind === 'image' ? fromPhoto(await read(0, Math.min(size, K))) : await fromMovie(read, size);
      if (!t && kind === 'image' && size > K) t = fromPhoto(await read(Math.max(K, size - K), size)); // some HEIC photos keep it at the end
    } catch { /* not in there */ }
    if (t) return { t, from: 'inside' };
    t = fromName(name);
    if (t) return { t, from: 'name' };
    return fileTime ? { t: fileTime, from: 'file' } : null;
  }

  const api = { mediaDate, fromName, fromPhoto, fromMovie };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyDates = api;
}());
