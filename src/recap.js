'use strict';
// The recap (of a year, a month, a trip or anything else): a black screen with "and with that, 2026 comes to an end", then the year's photos and
// videos in order, cut fast to the music from where it kicks in, then a goodnight. Shared by both apps.
(function () {
  // From October it's this year's recap; before that, last year's.
  const yearOf = (d = new Date()) => (d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1);
  // What it can be a recap of: { id, name, line (the opening words), next (the other way to say goodbye) }.
  const occasions = ({ year = yearOf(), month = '' } = {}) => [
    { id: 'year', name: 'A year', line: `and with that,\n${year}\ncomes to an end`, next: `see you in ${year + 1}` },
    { id: 'month', name: 'A month', line: `and with that,\n${month || 'this month'}\ncomes to an end`, next: 'see you next month' },
    { id: 'season', name: 'A season', line: `and with that,\nthe ${year} season\ncomes to an end`, next: 'see you next season' },
    { id: 'trip', name: 'A trip', line: 'and with that,\nthe trip\ncomes to an end', next: 'until next time' },
    { id: 'party', name: 'An event', line: 'and with that,\nthe party\nis over', next: 'until next time' },
    { id: 'own', name: 'Something else', line: '', next: 'the end' },
  ];
  // From when the photos and videos were taken: a year's worth or a month's, and which.
  function about(times, locale = undefined) {
    const ts = times.filter((t) => t != null).sort((a, b) => a - b);
    if (!ts.length) return { id: 'year', year: yearOf(), month: '' };
    const mid = new Date(ts[Math.floor(ts.length / 2)]); const span = (ts[ts.length - 1] - ts[0]) / 864e5;
    return { id: span > 45 ? 'year' : 'month', year: mid.getFullYear(), month: mid.toLocaleDateString(locale, { month: 'long' }) };
  }
  const TARGET = 0.68; // seconds a shot, as the best-known versions have it (35 in about 24 seconds)

  // Where a song kicks in: the biggest step up from quiet to loud that lasts. levels: loudness (0-1) every
  // step seconds. need: how much of the song has to be left after it.
  function dropAt(levels, step, need = 20) {
    const n = levels.length; const w = Math.max(1, Math.round(6 / step)); const b = Math.max(1, Math.round(4 / step));
    const sum = [0]; for (const v of levels) sum.push(sum[sum.length - 1] + v);
    const mean = (i, j) => (sum[Math.min(n, j)] - sum[Math.max(0, i)]) / Math.max(1, Math.min(n, j) - Math.max(0, i));
    const top = Math.max(1e-6, ...levels.map((_, i) => mean(i, i + w)));
    let best = 0; let score = -1;
    for (let i = b; i + need / step <= n; i++) {
      const s = (mean(i, i + w) - mean(i - b, i)) / top + 0.35 * (mean(i, i + w) / top);
      if (s > score) { score = s; best = i; }
    }
    return score > 0.4 ? best * step : 0;
  }

  // items: [{ id, kind, duration, t (when it was taken, or null), best (seconds in, or null) }].
  // beats: the song's beats in seconds; from: where the song should kick in; song: its length.
  // slack: how rough from is (the beat it means may be that much earlier).
  // len: seconds of pictures wanted (0 = everything once). Gives { from, shots: [{ id, in, dur, t }] }.
  function plan({ items, beats = null, bpm = 120, from = 0, song = 0, len = 0, slack = 0.12 }) {
    const list = items.map((x, i) => ({ ...x, i })).sort((a, b) => (a.t == null) - (b.t == null) || (a.t || 0) - (b.t || 0) || a.i - b.i);
    const n = list.length;
    if (!n) return { from, shots: [] };
    const target = len ? Math.min(1.2, Math.max(0.45, len / n)) : Math.min(1.2, Math.max(0.45, n >= 35 ? TARGET : 24 / n));
    const gap = 60 / (bpm || 120);
    const B = beats && beats.length > 8 ? beats.filter((b) => b >= from - slack) : null;
    const start = B && B.length > 4 ? B[0] : from;
    // A whole number of beats a shot, or half a beat when the song is slow.
    const per = [0.5, 1, 2, 3, 4].reduce((a, k) => (Math.abs(Math.log((k * gap) / target)) < Math.abs(Math.log((a * gap) / target)) ? k : a), 1);
    const at = (q) => { // q in beats from the start
      if (!B || B.length <= 4) return q * gap;
      const i = Math.floor(q); const last = B.length - 1;
      const b = (k) => (k <= last ? B[k] : B[last] + (k - last) * gap) - start;
      return b(i) + (b(i + 1) - b(i)) * (q - i);
    };
    const most = song ? song - start - 0.3 : 180;
    const cuts = [0];
    while (cuts.length - 1 < (len ? 400 : Math.min(n, 150))) { const t = at(cuts.length * per); if (t > Math.min(most, len ? len + 0.2 : 180)) break; cuts.push(t); }
    if (cuts.length < 2) cuts.push(Math.min(Math.max(0.5, most), 2));
    const k = cuts.length - 1;
    // Too many for the time: evenly through the year. Too few: round again, showing another part.
    const used = new Map();
    const pick = k <= n ? Array.from({ length: k }, (_, i) => list[Math.floor(((i + 0.5) * n) / k)]) : list.flatMap((x, i) => { const m = Math.floor(((i + 1) * k) / n) - Math.floor((i * k) / n); return Array(m).fill(x); });
    const shots = pick.map((x, i) => {
      const dur = cuts[i + 1] - cuts[i]; const times = used.get(x.id) || 0; used.set(x.id, times + 1);
      if (x.kind === 'image') return { id: x.id, in: 0, dur, t: x.t };
      const room = Math.max(0, x.duration - dur);
      const a = times ? (room * ((times * 0.37 + 0.1) % 1)) : x.best != null ? x.best : room * 0.35;
      return { id: x.id, in: Math.min(room, Math.max(0, a)), dur, t: x.t };
    });
    return { from: start, shots };
  }

  // The best second or so of a video, from how lively each half second is.
  function bestIn(score, step, dur) {
    if (!score || !score.length) return null;
    const n = Math.max(1, Math.round(dur / step)); let at = 0; let top = -Infinity;
    for (let i = 0; i + n <= Math.max(n, score.length); i++) { let s = 0; for (let k = 0; k < n; k++) s += score[i + k] ?? -1; if (s > top) { top = s; at = i; } }
    return at * step;
  }

  // Month names over the pictures: [{ text, start, dur }], when the dates are known.
  function months(shots, offset = 0, locale = undefined) {
    const out = []; let t = offset; let last = null;
    for (const s of shots) {
      const d = s.t == null ? null : new Date(s.t); const key = d ? `${d.getFullYear()}-${d.getMonth()}` : null;
      if (key && key !== last) { out.push({ text: d.toLocaleDateString(locale, { month: 'long' }).toLowerCase(), start: t, dur: 0 }); last = key; }
      if (key && out.length) out[out.length - 1].dur = t + s.dur - out[out.length - 1].start;
      t += s.dur;
    }
    return out;
  }

  const api = { yearOf, occasions, about, dropAt, plan, bestIn, months };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyRecap = api;
}());
