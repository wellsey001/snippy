'use strict';
// AutoCut: pick clips and a song; Snippy finds the liveliest moments and cuts them to the beat.

const AC_STYLES = {
  Energetic: { pattern: [2], trans: [['none', 0], ['none', 0], ['none', 0], ['zoom', 0.3]], look: 'punch', mix: true, fx: 'beatzoom', fxK: 0.35 },
  Smooth: { pattern: [4], trans: [['fade', 0.5]], look: 'warm', mix: true },
  Cinematic: { pattern: [4, 8], trans: [['dip', 0.7], ['fade', 0.8]], look: 'faded', mix: false, endFade: 1 },
  Memories: { pattern: [4], trans: [['fade', 0.8]], look: 'vintage', mix: false, endFade: 1 },
};
const CUT_LEAD = 1 / 30; // cuts land a frame early: the eye is a touch slower than the ear

Sheets.autocut = function autocut(fromHome = false, preset = null) {
  const p = fromHome ? null : App.p;
  const st = {
    picks: p ? [...new Set(p.clips.map((c) => c.mediaId))] : [],
    song: null,
    style: 'Energetic',
    len: 'song',
    prompt: '',
  };
  try { st.prompt = localStorage.getItem('snippy.acPrompt') || ''; } catch { /* none */ }
  let pool = st.picks.map(Media.get).filter(Boolean);
  // Clips handed over by another app, with its suggested style and wording
  if (preset) {
    pool = preset.media;
    st.picks = preset.media.map((m) => m.id);
    if (preset.style) st.style = preset.style;
    if (preset.prompt != null) st.prompt = preset.prompt;
  }
  if (p) { const a = p.audio.find((x) => !x.voice); const s = a && Media.get(a.mediaId); if (s) st.song = s; }
  // The button at the bottom and the tick at the top both make the video
  const go = async () => {
    if (!st.picks.length) { toast('Pick at least one clip'); return; }
    if (!preset) try { localStorage.setItem('snippy.acPrompt', st.prompt); } catch { /* none */ }
    closeSheet(true);
    await AutoCut.make(st, p);
  };
  openSheet('AutoCut', (b) => {
    const list = h('div', { class: 'pick-list' });
    const drawPicks = () => {
      list.textContent = '';
      for (const m of pool) {
        list.append(h('button', { class: 'pick', style: { backgroundImage: m.thumb ? `url(${m.thumb})` : 'none' }, 'aria-pressed': String(st.picks.includes(m.id)), 'aria-label': m.name, onClick: (e) => {
          st.picks = st.picks.includes(m.id) ? st.picks.filter((x) => x !== m.id) : [...st.picks, m.id];
          e.currentTarget.setAttribute('aria-pressed', String(st.picks.includes(m.id)));
        } }, h('small', null, m.kind === 'image' ? 'Photo' : fmt(m.duration))));
      }
      list.append(h('button', { class: 'pick', style: { display: 'grid', placeItems: 'center', background: 'var(--panel-2)' }, 'aria-label': 'Add more', html: icon('plus', 26), onClick: async () => {
        const ms = (await importFiles(await pickFiles($('#pickMedia')))).filter((m) => m.kind !== 'audio');
        pool = [...pool, ...ms];
        st.picks = [...st.picks, ...ms.map((m) => m.id)];
        drawPicks();
      } }));
    };
    drawPicks();
    const songBtn = h('button', { class: 'song' });
    const drawSong = () => {
      songBtn.innerHTML = '';
      songBtn.append(h('span', { html: icon('music', 26) }), h('span', null, h('b', null, st.song ? st.song.name : 'Choose a song'), h('small', null, st.song ? `${fmt(st.song.duration)} · tap to change` : 'Optional: without one, the clips keep their own sound')));
    };
    songBtn.addEventListener('click', async () => {
      const ms = await cropSongs(await importFiles(await pickFiles($('#pickAudio')), 'Adding your song'));
      if (ms[0]) { st.song = ms[0]; drawSong(); }
    });
    drawSong();
    const ask = h('textarea', { class: 'input', rows: '2', maxlength: '400', placeholder: 'For example: 30 seconds, smooth, in order, add the title "Summer 2026"', 'aria-label': 'What do you want? (optional)' });
    ask.value = st.prompt;
    const understood = h('div', { class: 'understood' });
    const showAsk = () => {
      understood.textContent = '';
      const a = parsePrompt(ask.value);
      for (const u of a.understood) understood.append(h('span', { class: /^Leave out/.test(u) ? 'avoid' : '' }, u));
      if (needsLooking(a)) understood.append(h('span', { class: 'avoid' }, 'Finding things in the picture is in the desktop app for now'));
      if (needsListening(a)) understood.append(h('span', { class: 'avoid' }, 'Listening for words is in the desktop app for now'));
    };
    ask.addEventListener('input', () => { st.prompt = ask.value; showAsk(); });
    showAsk();
    b.append(
      preset ? h('p', { class: 'hint', style: { marginTop: '0' } }, `${preset.media.length} clips are in. Add a song if you like, then tap \u2713 or Make my video.`) : null,
      field('Clips', list),
      field('Music', songBtn),
      field('Style', chips(Object.keys(AC_STYLES).map((k) => [k, k]), st.style, (v) => { st.style = v; })),
      field('Length', chips([['song', 'Fit the song'], ['15', '15 s'], ['30', '30 s'], ['60', '1 min']], st.len, (v) => { st.len = v; })),
      field('What do you want? (optional)', ask, understood),
      h('button', { class: 'btn primary wide', style: { marginTop: '10px' }, onClick: go }, h('span', { html: icon('wand') }), 'Make my video'),
      p && p.clips.length ? h('p', { class: 'hint' }, 'This replaces what’s on your timeline. You can undo it.') : null);
  }, { tall: true, onDone: go });
};

const AutoCut = {
  async make(st, existing) {
    const ask = parsePrompt(st.prompt || '');
    const style = AC_STYLES[ask.style] || AC_STYLES[st.style];
    const ms = st.picks.map(Media.get).filter(Boolean);
    Busy.show('AutoCut', 'Watching your clips…');
    Previews.hold(true);
    try {
      if (App.p) await Versions.keep(App.p, 'Before AutoCut');
      // 1. The lively moments in each clip.
      const sources = [];
      let unwatched = 0;
      for (let i = 0; i < ms.length; i++) {
        if (Busy.cancelled) throw new Error('cancelled');
        const m = ms[i];
        Busy.update(i / ms.length, `Watching ${i + 1} of ${ms.length}`);
        let a;
        try {
          a = await Media.liveliness(m, (q) => Busy.update((i + q) / ms.length));
        } catch {
          // One clip that won't load shouldn't sink the whole video: use it as it is, without the watching
          unwatched++;
          const n = Math.max(1, Math.floor((m.duration || 3) / 0.5));
          a = { step: 0.5, score: new Array(n).fill(0.5) };
        }
        sources.push({ id: m.id, step: a.step, score: a.score.map((v) => v + (Math.random() - 0.5) * 0.6), m });
        // Let the phone breathe between clips, so decoders and memory get handed back
        if (m.kind !== 'image') await sleep(60);
      }
      // 2. The beat.
      let beats = null; let bpm = 120; let first = 0;
      if (st.song) {
        Busy.update(1, 'Listening for the beat…');
        const r = await Media.beats(st.song);
        if (r.beats && r.beats.length > 8) { beats = r.beats; bpm = r.bpm; first = r.beats[0]; }
      }
      const footage = ms.reduce((s, m) => s + (m.kind === 'image' ? 3 : m.duration), 0);
      let maxLen = ask.length || (st.len === 'song' ? (st.song ? st.song.duration - first : Math.min(30, footage)) : Number(st.len));
      maxLen = Math.max(4, Math.min(maxLen, st.song ? st.song.duration - first : maxLen, 180));
      const rel = beats ? beats.map((b) => b - first) : null;
      let pattern = style.pattern;
      if (ask.slowmo === false && style.pattern.length > 1) pattern = [style.pattern[0]];
      let slots = templateSlots({ beats: rel, bpm, pattern, maxLen });
      if (!slots.length) slots.push(Math.min(maxLen, 3));
      // Every clip and photo you picked gets at least one shot: if there are more of them than shots,
      // the longest shots are split (still on the beat) to make room.
      slots = coverSlots(slots, sources.length);
      // 3. A moment for every shot (each clip's best moment first, then the best of the rest).
      let picked = pickHighlights(sources, slots, 1, true);
      const left = sources.length - new Set(picked.map((x) => x.id)).size;
      if (picked.length < slots.length) picked = picked.concat(pickHighlights(sources, slots.slice(picked.length), 0));
      while (picked.length < slots.length) picked.push(picked[picked.length % Math.max(1, picked.length)] || { id: ms[0].id, a: 0, b: slots[0] });
      const mix = ask.order === 'story' ? false : ask.order === 'mix' ? true : style.mix;
      if (mix) {
        // Take turns between clips, keeping each clip's moments in order.
        const by = new Map();
        for (const x of picked) { if (!by.has(x.id)) by.set(x.id, []); by.get(x.id).push(x); }
        const queues = [...by.values()];
        picked = [];
        while (queues.some((q) => q.length)) for (const q of queues) if (q.length) picked.push(q.shift());
      }
      const clips = slots.map((len, k) => {
        const x = picked[k];
        const m = Media.get(x.id);
        const a = m.kind === 'image' ? 0 : clamp(x.a, 0, Math.max(0, m.duration - len));
        // With a song the clips go quiet, unless Auto edit was asked to keep their sound under it.
        return { id: uid('c'), mediaId: m.id, in: a, out: m.kind === 'image' ? len : Math.min(m.duration, a + len), speed: 1, volume: st.song ? (st.keepClipSound ? 0.3 : 0) : 1, look: style.look };
      });
      // 4. Transitions, centred on the beat (the switch happens halfway through).
      clips.forEach((c, i) => {
        if (!i) return;
        const [type, tl] = style.trans[(i - 1) % style.trans.length];
        if (!type || type === 'none') return;
        const ov = Math.min(tl, slots[i - 1] * 0.4, slots[i] * 0.4);
        const half = ov / 2;
        c.transition = Number(ov.toFixed(3));
        c.transitionType = type;
        const prev = clips[i - 1];
        const pm = Media.get(prev.mediaId);
        if (pm.kind === 'image') prev.out += half;
        else { const over = Math.max(0, prev.out + half - pm.duration); prev.in = Math.max(0, prev.in - over); prev.out = Math.min(pm.duration, prev.out + half); }
        const cm = Media.get(c.mediaId);
        if (cm.kind === 'image') c.out += half;
        else if (c.in >= half) c.in -= half;
        else { const short = half - c.in; c.in = 0; c.out = Math.min(cm.duration, c.out + short); }
      });
      // 5. The project.
      const p = existing || newProject(existing ? existing.aspect : '9:16');
      if (existing) commit();
      p.clips = clips;
      p.effects = [];
      p.texts = p.texts.filter((x) => x.kind === 'caption');
      p.endFade = style.endFade || 0;
      const total = videoLen(p);
      p.audio = p.audio.filter((a) => a.voice); // your voiceovers stay
      if (st.song) {
        const lead = beats ? Math.min(first, CUT_LEAD) : 0;
        p.audio.push({ id: uid('a'), mediaId: st.song.id, start: beats ? Number((CUT_LEAD - lead).toFixed(3)) : 0, in: first - lead, out: Math.min(st.song.duration, first - lead + total), volume: 1, fadeIn: 0, fadeOut: Math.min(2, total / 4), beats: beats || undefined, bpm });
      }
      // The beat effect: the style's own, or a gentle beat zoom when asked for one (Auto edit).
      const beatFx = style.fx ? { effect: style.fx, k: style.fxK } : st.beatFx ? { effect: 'beatzoom', k: 0.22 } : null;
      if (beatFx && st.beatFx !== false) p.effects.push({ id: uid('e'), effect: beatFx.effect, start: 0, dur: total, k: beatFx.k });
      if (ask.title) p.texts.push({ id: uid('t'), kind: 'text', text: ask.title, start: 0, dur: Math.min(3, total), size: 9, position: 'center', color: '#FFFFFF', font: 'default', anim: 'zoom', out: 'fade', loop: 'none', wordFx: 'none', caps: true, box: false, hlColor: '#FFD84D', align: 'center' });
      p.media = mediaIn(p);
      Busy.hide();
      if (existing) { App.player.setProject(p); App.player.seek(0); select(null); changed(); }
      else { p.name = 'AutoCut video'; await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: Date.now(), thumb: Media.get(clips[0].mediaId).thumb, data: p }); await openProject(p); }
      const short = left > 0 ? ` ${left} of your clips didn\u2019t fit: try a longer part of the song.` : '';
      if (st.note) { toast(st.note + short, 5000); return; }
      toast(`${clips.length} shots${beats ? `, cut to ${Math.round(bpm)} beats a minute` : ''}.${short} Tap play!${unwatched ? ` (${unwatched} clip${unwatched === 1 ? '' : 's'} couldn\u2019t be watched, so they\u2019re used as they are.)` : ''}`, 4500);
    } catch (err) {
      Busy.hide();
      if (err.message !== 'cancelled') toast(`AutoCut didn’t finish: ${err.message}`, 5000);
    } finally { Previews.hold(false); }
  },
};

// Auto edit: one tap cuts everything in the project to the song on the timeline, in the style picked
// on the "how long?" screen (remembered), with the beat effect on or off. The clips keep their own
// sound under the music, unless Mute all is on.
async function autoEdit() {
  const p = App.p;
  if (!p) return;
  // Clips you've locked stay exactly as they are: only the others are cut again.
  const kept = p.clips.filter((c) => c.lock).length;
  if (kept) {
    if (await Order.newMoments()) toast(kept === 1 ? 'Kept your locked clip and cut the rest again. Unlock it to start from scratch.' : `Kept your ${kept} locked clips and cut the rest again. Unlock them to start from scratch.`, 4500);
    return;
  }
  App.player.pause && App.player.pause();
  const ids = [...new Set([...(p.autoPicks || []), ...p.clips.map((c) => (c.revOf ? c.revOf.mediaId : c.mediaId))])];
  const visual = ids.map(Media.get).filter((m) => m && m.kind !== 'audio');
  if (!visual.length) { toast('Add your videos and photos first, then tap Auto edit'); return; }
  const songs = p.audio.filter((a) => !a.voice).map((a) => Media.get(a.mediaId)).filter((m) => m && m.kind === 'audio').sort((x, y) => y.duration - x.duration);
  // The song an earlier Auto edit took a part of comes back, so its whole length can be picked again.
  const full = (p.autoSong && Media.get(p.autoSong)) || songs[0] || null;
  let song = full;
  const opt = { style: AC_STYLES[p.autoStyleName] ? p.autoStyleName : 'Energetic', beatFx: p.autoBeatFx !== false };
  const extra = h('div', { class: 'ae-opts' },
    field('Style', chips(Object.keys(AC_STYLES).map((k) => [k, k]), opt.style, (v) => { opt.style = v; })),
    h('label', { class: 'switch-row' }, h('span', null, h('b', null, 'Beat effect'), h('small', null, 'The picture pulses to the music')),
      (() => { const x = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Beat effect' }); x.checked = opt.beatFx; x.addEventListener('change', () => { opt.beatFx = x.checked; }); return x; })()));
  if (full && full.duration >= CROP_MIN_LEN) {
    const res = await Sheets.cropSong(full, {
      keep: true, init: p.autoPart || null, title: 'Auto edit', extra,
      hint: 'Use the whole song, or drag the handles to cut the video to just part of it. Tap the song to listen.',
      whole: `Whole song (${fmt(full.duration)})`, crop: 'Use this part',
    });
    if (!res) return;
    const oldPart = p.autoPartId && Media.get(p.autoPartId);
    if (res === 'whole') delete p.autoPart;
    else {
      p.autoPart = res;
      const same = oldPart && oldPart.cropOf && Math.abs(oldPart.cropOf.a - res.a) < 0.05 && Math.abs(oldPart.cropOf.b - res.b) < 0.05;
      if (same) song = oldPart;
      else {
        Busy.show('Cutting the song', full.name, { cancel: false });
        try { song = await Media.cropped(full, res.a, res.b); } catch (err) { toast(`Couldn\u2019t cut the song, so all of it is used: ${err.message}`, 4000); } finally { Busy.hide(); }
      }
    }
    p.autoSong = full.id;
    p.autoPartId = song !== full ? song.id : undefined;
  }
  // Everything it can choose from is remembered, so the next tap can use clips this one left out.
  p.autoPicks = visual.map((m) => m.id);
  p.autoStyleName = opt.style;
  p.autoBeatFx = opt.beatFx;
  const keep = {};
  for (const key of ['autoPicks', 'autoSong', 'autoPart', 'autoPartId', 'autoStyleName', 'autoBeatFx']) keep[key] = p[key];
  await AutoCut.make({
    picks: p.autoPicks, song, style: opt.style, len: 'song', prompt: '', keepClipSound: !p.muteClips, beatFx: opt.beatFx,
    note: `Auto edit: ${opt.style}${opt.beatFx && song ? ' with the beat effect' : ''}${song ? `, cut to ${song.name}` : ''}. Undo takes you back.`,
  }, p);
  for (const [key, v] of Object.entries(keep)) if (v !== undefined) App.p[key] = v; else delete App.p[key];
  saveProject();
}
