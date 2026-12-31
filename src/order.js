'use strict';
/* global state, mediaById, clipLen, clipStarts, overlapOf, spd, isImage, clamp, toast, commit, ctxEdit, markDirty, renderAll, refreshPreview, pause, timelineBeats, trackLocked, linkedAudio, SnippyArrange, pickHighlights, acAnalyse, acScore, ac, jobWindow, cleanError, openCtx, PHOTO_LEN, h */
// The order of the video track: shuffle, sort by date, locked shots and new moments.
// Loaded before app.js (it only defines functions; they run once app.js is up). The rules are shared with the phone app (arrange.js).

// Makes a clip last s seconds on the timeline, keeping the middle of what it shows. False if it can't.
function fitClipTo(c, s) {
  const m = mediaById(c.mediaId);
  if (!m || c.compound || c.mode || c.ramp) return false;
  const need = s * spd(c);
  if (isImage(m)) { c.in = 0; c.out = need; return true; }
  if (m.duration < need - 0.01) return false;
  const a = clamp((c.in + c.out) / 2 - need / 2, 0, Math.max(0, m.duration - need));
  c.in = a;
  c.out = Math.min(m.duration, a + need);
  return true;
}

function orderReady() {
  if (trackLocked('video')) { toast('The video track is locked. Click its padlock to unlock it.'); return false; }
  if (state.clips.filter((c) => !c.lock).length < 2) {
    toast(state.clips.some((c) => c.lock) ? 'Unlock at least two shots first' : 'Add at least two videos or photos first');
    return false;
  }
  return true;
}

function reorderVideo(sortFree) {
  pause();
  const starts = clipStarts();
  const was = new Map(state.clips.map((c, i) => [c.id, starts[i]]));
  const cuts = starts.slice(1).map((t, i) => t + overlapOf(i + 1) / 2);
  const keepRhythm = SnippyArrange.onBeat(cuts, timelineBeats());
  commit();
  state.clips = SnippyArrange.reorder(state.clips, sortFree, { keepRhythm, len: clipLen, fit: fitClipTo });
  // Sound detached from a clip goes along with it.
  clipStarts().forEach((t, i) => {
    const a = linkedAudio(state.clips[i]);
    if (a) a.start = Math.max(0, a.start + t - was.get(state.clips[i].id));
  });
  markDirty();
  renderAll();
  refreshPreview();
}

function shuffleClips() {
  if (!orderReady()) return;
  reorderVideo((free) => SnippyArrange.shuffled(free));
  const n = state.clips.filter((c) => c.lock).length;
  toast(`Shuffled${n ? `, with ${n} locked shot${n === 1 ? '' : 's'} left in place` : ''}. Press it again for another order.`);
}

async function sortClipsByDate(newest) {
  if (!orderReady()) return;
  const dates = new Map();
  let unknown = 0;
  for (const id of new Set(state.clips.map((c) => c.mediaId))) {
    let d = null;
    try { d = await window.api.mediaDate(mediaById(id).path); } catch { /* not known */ }
    dates.set(id, d ? d.t : null);
    if (!d) unknown++;
  }
  reorderVideo((free) => SnippyArrange.byDate(free, dates, newest));
  toast(`Sorted by date, ${newest ? 'newest' : 'oldest'} first${unknown ? `. ${unknown} had no date, so ${unknown === 1 ? 'it is' : 'they are'} at the end` : ''}`);
}

function lockShots(list, on) {
  ctxEdit(() => { for (const c of list) { if (on) c.lock = true; else delete c.lock; } });
  toast(on ? 'Locked. Shuffle, Sort and Auto edit leave it as it is.' : list.length > 1 ? 'All shots unlocked' : 'Unlocked');
}

// Same song, same cuts, other bits of the footage in the shots that aren't locked. True if it worked.
async function newMomentsForShots() {
  if (ac.busy) return false;
  if (trackLocked('video')) { toast('The video track is locked. Click its padlock to unlock it.'); return false; }
  const special = (c) => Boolean(c.compound || c.mode || c.ramp);
  if (!state.clips.some((c) => !c.lock && !special(c))) { toast(state.clips.length ? 'Every shot is locked. Unlock the ones you want changed.' : 'Add your videos and photos first'); return false; }
  pause();
  const visual = state.media.filter((m) => m.kind !== 'audio' && !isPlain(m));
  ac.busy = true;
  ac.cancel = false;
  const win = jobWindow('New moments', () => { ac.cancel = true; });
  try {
    win.update('Watching your clips', 0);
    const analysis = await acAnalyse(visual.map((m) => m.id), win);
    if (ac.cancel) return false;
    const sources = visual.map((m) => {
      if (isImage(m)) return { id: m.id, step: 0.5, score: Array.from({ length: PHOTO_LEN * 2 }, () => Math.random() * 0.6) };
      const a = analysis.get(m.id);
      return { id: m.id, step: a.step, score: acScore(a).map((x) => x + (Math.random() - 0.5) * 1.6) };
    });
    // Reversed, speed-curved and combined clips are left as they are too.
    const list = state.clips.map((c) => (special(c) && !c.lock ? { ...c, lock: true } : c));
    const got = SnippyArrange.newMoments(list, sources, (c) => c.out - c.in, pickHighlights);
    commit();
    state.clips.forEach((c, i) => {
      const g = got[i];
      if (!g) return;
      const m = mediaById(g.id);
      const need = c.out - c.in;
      if (!isImage(m) && m.duration < need) return;
      c.mediaId = m.id;
      if (isImage(m)) { c.in = 0; delete c.stab; } else c.in = clamp(g.a, 0, m.duration - need);
      c.out = c.in + need;
    });
    markDirty();
    renderAll();
    refreshPreview();
    return true;
  } catch (err) {
    if (!ac.cancel) toast(`Couldn't do that: ${cleanError(err)}`);
    return false;
  } finally { ac.busy = false; win.close(); }
}

function orderMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const locked = state.clips.filter((c) => c.lock).length;
  openCtx(r.left, r.bottom + 4, [
    { title: 'Order of your videos and photos' },
    { label: 'By date, oldest first', onClick: () => sortClipsByDate(false) },
    { label: 'By date, newest first', onClick: () => sortClipsByDate(true) },
    { label: 'Shuffle', onClick: shuffleClips },
    '-',
    { label: locked ? 'New moments in the unlocked shots' : 'New moments, same cuts', onClick: async () => { if (await newMomentsForShots()) toast('Same cuts, new moments. Lock the shots you like, then try again for the rest.'); } },
    locked ? { label: `Unlock all locked shots (${locked})`, onClick: () => lockShots(state.clips, false) } : null,
  ]);
}

// The buttons next to Mute all, at the start of the video track.
function orderButtons() {
  const btn = (title, path, onClick, extra = {}) => {
    const b = h('button', { class: 'mute-all round', title, 'aria-label': title, onClick: (e) => { e.stopPropagation(); onClick(e); }, ...extra });
    b.innerHTML = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    return b;
  };
  return [
    btn('Shuffle: put your videos and photos in a random order', '<path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.8 0 3-1.3 4-3M13.5 10c1-1.7 2.2-3 4-3H21"/><path d="M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>', shuffleClips),
    btn('Sort by date, and more', '<path d="M7 4v16M7 20l-3-3M7 20l3-3M13 6h8M13 12h6M13 18h4"/>', orderMenu, { 'aria-haspopup': 'menu' }),
  ];
}
