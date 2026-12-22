'use strict';

// Changing the order of the clips on the video track, and swapping shots for other moments.
// Shared by the desktop editor and the phone app (window.SnippyArrange, or require).

(function () {
  const PLACE = ['transition', 'transitionType', 'transitionDir', 'transitionSound'];

  // Random order: a new list of the same things (never the same order when there's a choice).
  function shuffled(list, rnd = Math.random) {
    const out = [...list];
    if (out.length < 2) return out;
    for (let tries = 0; tries < 8; tries++) {
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      if (out.some((x, i) => x !== list[i])) break;
    }
    // Two shots of the same file next to each other look like a skip: swapped apart where possible.
    for (let i = 1; i < out.length; i++) {
      if (!out[i].mediaId || out[i].mediaId !== out[i - 1].mediaId) continue;
      for (let j = 0; j < out.length; j++) {
        if (Math.abs(i - j) < 2) continue;
        const fits = (k, m) => [out[k - 1], out[k + 1]].every((n) => !n || n.mediaId !== m);
        if (fits(j, out[i].mediaId) && fits(i, out[j].mediaId)) { [out[i], out[j]] = [out[j], out[i]]; break; }
      }
    }
    return out;
  }

  // Oldest (or newest) first. dates: mediaId → ms, or null when not known: those go last, in the
  // order they were. Shots of the same file stay in the order they were filmed.
  function byDate(list, dates, newest = false) {
    const d = (c) => dates.get(c.mediaId) ?? null;
    return list.map((c, i) => ({ c, i })).sort((a, b) => {
      const x = d(a.c); const y = d(b.c);
      if (x == null || y == null) return (x == null) - (y == null) || a.i - b.i;
      if (x !== y) return newest ? y - x : x - y;
      if (a.c.mediaId === b.c.mediaId) return a.c.in - b.c.in;
      return a.i - b.i;
    }).map((x) => x.c);
  }

  // Are the cuts on the music's beats? (Then the rhythm is kept when shots change places.)
  // Long clips can land on beats by chance, so it only counts when the shots are short.
  function onBeat(cuts, beats, tol = 0.06) {
    if (cuts.length < 3 || !beats || beats.length < 4) return false;
    if (cuts[cuts.length - 1] / cuts.length > 6) return false;
    const hit = cuts.filter((t) => beats.some((b) => Math.abs(b - t) <= tol)).length;
    return hit / cuts.length >= 0.7;
  }

  // Puts the clips in a new order. Locked clips stay where they are; the transition belongs to the
  // place, not the clip. keepRhythm: each clip takes the length of its new place, so cuts stay put.
  // fit(clip, seconds): makes a clip last that long, true if it could (nothing changed if not).
  function reorder(clips, sortFree, { keepRhythm = false, len, fit } = {}) {
    const lens = clips.map(len);
    const trans = clips.map((c) => Object.fromEntries(PLACE.map((f) => [f, c[f]])));
    const free = clips.filter((c) => !c.lock);
    const next = sortFree(free);
    let k = 0;
    const out = clips.map((c) => (c.lock ? c : next[k++]));
    out.forEach((c, i) => {
      for (const f of PLACE) { if (trans[i][f] == null) delete c[f]; else c[f] = trans[i][f]; }
      if (keepRhythm && !c.lock) fit(c, lens[i]);
    });
    return out;
  }

  // New moments for the shots that aren't locked: same lengths and places, other bits of footage.
  // sources: [{ id, step, score }]; need(clip): seconds of footage the shot uses.
  // pick: pickHighlights. Returns a list as long as clips: null (locked) or { id, a, b }.
  function newMoments(clips, sources, need, pick) {
    const lens = clips.map(need);
    const kept = clips.map((c, i) => ({ c, i })).filter((x) => x.c.lock);
    // Moments the locked shots already use are marked right down, so they aren't shown twice.
    const src = sources.map((s) => {
      const score = s.score.map((v, k) => {
        const t = (k + 0.5) * s.step;
        return kept.some(({ c, i }) => c.mediaId === s.id && t > c.in - 1 && t < c.in + lens[i] + 1) ? v - 6 : v;
      });
      return { ...s, score };
    });
    const freeIdx = clips.map((c, i) => i).filter((i) => !clips[i].lock);
    const want = freeIdx.map((i) => lens[i]);
    // Files no locked shot shows come first, so everything still gets used.
    const usedByLocked = new Set(kept.map((x) => x.c.mediaId));
    const ordered = [...src.filter((s) => !usedByLocked.has(s.id)), ...src.filter((s) => usedByLocked.has(s.id))];
    const first = ordered.slice(0, Math.max(freeIdx.length, 1));
    let got = pick(first, want, 1, true);
    if (got.length < want.length) got = got.concat(pick(ordered, want.slice(got.length), 0));
    const out = clips.map(() => null);
    const pool = [...got];
    // Longest shots first take the moments long enough for them.
    for (const i of [...freeIdx].sort((a, b) => lens[b] - lens[a])) {
      let j = pool.findIndex((g) => g.b - g.a >= lens[i] - 0.02);
      if (j < 0) j = 0;
      const g = pool.splice(j, 1)[0];
      if (g) out[i] = { id: g.id, a: g.a, b: g.a + lens[i] };
    }
    // Same-length shots change places so one file isn't shown twice in a row.
    const idAt = (i) => (clips[i] ? (clips[i].lock ? clips[i].mediaId : out[i] && out[i].id) : null);
    for (const i of freeIdx) {
      if (i === 0 || idAt(i) !== idAt(i - 1)) continue;
      const j = freeIdx.find((q) => Math.abs(q - i) > 1 && Math.abs(lens[q] - lens[i]) < 0.05 && idAt(q) !== idAt(i - 1) && idAt(q) !== idAt(i + 1) && idAt(i) !== idAt(q - 1) && idAt(i) !== idAt(q + 1));
      if (j != null) [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  const api = { shuffled, byDate, onBeat, reorder, newMoments };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SnippyArrange = api;
}());
