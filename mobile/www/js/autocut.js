'use strict';
// AutoCut: pick clips and a song; Snippy finds the liveliest moments and cuts them to the beat.

const AC_STYLES = {
  Energetic: { pattern: [2], trans: [['none', 0], ['none', 0], ['none', 0], ['zoom', 0.3]], look: 'punch', mix: true, fx: 'beatzoom', fxK: 0.35 },
  Smooth: { pattern: [4], trans: [['fade', 0.5]], look: 'warm', mix: true },
  Cinematic: { pattern: [4, 8], trans: [['dip', 0.7], ['fade', 0.8]], look: 'faded', mix: false, endFade: 1 },
  Memories: { pattern: [4], trans: [['fade', 0.8]], look: 'vintage', mix: false, endFade: 1 },
};
const CUT_LEAD = 1 / 30; // cuts land a frame early: the eye is a touch slower than the ear

// Auto edit: everything in the project (or clips picked from the home screen) cut to the song. The main
// choices are up front; which clips, a length and a description are under More options.
Sheets.autocut = function autocut(fromHome = false, preset = null, carry = null) {
  const p = fromHome ? null : App.p;
  const cap = (n) => `${n} clip${n === 1 ? '' : 's'}`;
  const ids = p ? [...new Set([...(p.autoPicks || []), ...p.clips.map((c) => (c.revOf ? c.revOf.mediaId : c.mediaId))])] : [];
  const st = {
    picks: ids.filter((id) => { const m = Media.get(id); return m && m.kind !== 'audio' && !m.plain; }),
    song: null, part: null, partId: null,
    style: p && AC_STYLES[p.autoStyleName] ? p.autoStyleName : 'Energetic',
    beatFx: !p || p.autoBeatFx !== false,
    len: 'song', prompt: '', keepLocked: true,
  };
  if (p && !st.picks.length) { toast('Add your videos and photos first, then tap Auto edit'); return; }
  if (App.player) App.player.pause();
  let pool = st.picks.map(Media.get);
  // Clips handed over by another app, with its suggested style and wording
  if (preset) {
    pool = preset.media;
    st.picks = preset.media.map((m) => m.id);
    if (preset.style) st.style = preset.style;
    if (preset.prompt != null) st.prompt = preset.prompt;
  }
  if (p) {
    // The song an earlier Auto edit took a part of comes back, so its whole length can be picked again.
    const songs = p.audio.filter((x) => !x.voice).map((x) => Media.get(x.mediaId)).filter((m) => m && m.kind === 'audio').sort((x, y) => y.duration - x.duration);
    st.song = (p.autoSong && Media.get(p.autoSong)) || songs[0] || null;
    if (st.song && p.autoPart && p.autoSong === st.song.id) { st.part = p.autoPart; st.len = 'part'; }
  }
  // Coming back from Recap with what was picked there
  if (carry) { pool = [...new Set([...pool, ...carry.picks.map(Media.get)])].filter(Boolean); st.picks = carry.picks; if (carry.song && carry.song !== st.song) { st.song = carry.song; st.part = null; st.len = 'song'; } }
  const locked = p ? p.clips.filter((c) => c.lock).length : 0;
  // The button at the bottom and the tick at the top both make the video
  const go = async () => {
    if (!st.picks.length) { toast('Pick at least one clip'); return; }
    closeSheet(true);
    if (locked && st.keepLocked) {
      if (await Order.newMoments()) toast(`Kept your ${locked === 1 ? 'locked clip' : `${locked} locked clips`} and cut the rest again.`, 4500);
      return;
    }
    let song = st.song;
    if (song && st.len === 'part' && st.part) {
      const old = p && p.autoPartId && Media.get(p.autoPartId); const r = st.part;
      if (old && old.cropOf && p.autoSong === song.id && Math.abs(old.cropOf.a - r.a) < 0.05 && Math.abs(old.cropOf.b - r.b) < 0.05) song = old;
      else {
        Busy.show('Cutting the song', song.name, { cancel: false });
        try { song = await Media.cropped(song, r.a, r.b); } catch (err) { toast(`Couldn\u2019t cut the song, so all of it is used: ${err.message}`, 4000); } finally { Busy.hide(); }
      }
    }
    const keep = {};
    if (p) {
      Object.assign(keep, {
        autoPicks: pool.map((m) => m.id), autoStyleName: st.style, autoBeatFx: st.beatFx, // clips left out can be picked next time
        autoSong: st.song ? st.song.id : undefined, autoPart: st.len === 'part' && st.part ? st.part : undefined, autoPartId: song && song !== st.song ? song.id : undefined,
      });
      Object.assign(p, keep);
    }
    await AutoCut.make({
      picks: st.picks, song, style: st.style, len: st.len === 'part' ? 'song' : st.len, prompt: st.prompt, keepClipSound: p ? !p.muteClips : false, beatFx: st.beatFx,
      note: p && !st.prompt.trim() ? `Auto edit: ${st.style}${st.beatFx && song ? ' with the beat effect' : ''}${song ? `, cut to ${song.name}` : ''}. Undo takes you back.` : '',
    }, p);
    if (!p || App.p !== p) return;
    for (const [key, v] of Object.entries(keep)) if (v !== undefined) p[key] = v; else delete p[key];
    saveProject();
  };
  openSheet('Auto edit', (b) => {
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
    const lenBox = h('div');
    const drawLen = () => {
      lenBox.textContent = '';
      const o = [['song', st.song ? 'Whole song' : 'Fit my clips']];
      if (st.song && st.song.duration >= CROP_MIN_LEN) o.push(['part', st.part ? `Part: ${fmt(st.part.a)} to ${fmt(st.part.b)}` : 'Part of the song']);
      o.push(['15', '15 s'], ['30', '30 s'], ['60', '1 min']);
      lenBox.append(field('Length', chips(o, st.len, async (v) => {
        if (v !== 'part') { st.len = v; return; }
        const res = await Sheets.cropSong(st.song, { keep: true, init: st.part, title: 'Which part?', hint: 'Drag the handles to the part to use. Tap the song to listen.', whole: 'Whole song', crop: 'Use this part' });
        if (res === 'whole') { st.len = 'song'; st.part = null; } else if (res) { st.part = res; st.len = 'part'; }
        drawLen();
      })));
    };
    const drawSong = () => {
      songBtn.innerHTML = '';
      songBtn.append(h('span', { html: icon('music', 26) }), h('span', null, h('b', null, st.song ? st.song.name : 'Choose a song'), h('small', null, st.song ? `${fmt(st.song.duration)} \u00b7 tap to change` : 'Optional: without one, the clips keep their own sound')));
      drawLen();
    };
    songBtn.addEventListener('click', async () => {
      const ms = await importFiles(await pickFiles($('#pickAudio')), 'Adding your song');
      if (ms[0]) { st.song = ms[0]; st.part = null; st.len = 'song'; drawSong(); }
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
    const sw = (label, small, key) => { const x = h('input', { type: 'checkbox', class: 'switch', 'aria-label': label }); x.checked = st[key]; x.addEventListener('change', () => { st[key] = x.checked; }); return h('label', { class: 'switch-row' }, h('span', null, label, h('small', null, small)), x); };
    const askField = field('What do you want? (optional)', ask, understood);
    const more = h('details', { class: 'more-opts' }, h('summary', null, 'More options'));
    if (p) more.append(field('Clips to use', list));
    more.append(askField);
    if (preset && preset.prompt) more.open = true;
    b.append(
      h('div', { class: 'beta-note', role: 'note' }, h('b', null, 'BETA'), h('span', null, 'Auto edit is still being worked on, so some results may need a tidy up. Undo always takes you back.')),
      autoKind('beat', () => Sheets.recap(fromHome, { picks: st.picks, song: st.song })),
      preset ? h('p', { class: 'hint', style: { marginTop: '0' } }, `${cap(preset.media.length)} added. Add a song if you like, then tap \u2713 or Make my video.`)
        : p ? h('p', { class: 'hint', style: { marginTop: '0' } }, `Finds the best moments in your ${cap(st.picks.length)} and cuts them together.`) : null,
      locked ? sw(`Keep my ${locked === 1 ? 'locked clip' : `${locked} locked clips`}`, 'Keeps the cuts and changes what the other clips show', 'keepLocked') : null,
      p ? null : field('Clips', list),
      field('Music', songBtn),
      lenBox,
      field('Style', chips(Object.keys(AC_STYLES).map((k) => [k, k]), st.style, (v) => { st.style = v; })),
      sw('Beat effect', 'The picture pulses to the music', 'beatFx'),
      more,
      h('button', { class: 'btn primary wide', style: { marginTop: '10px' }, onClick: go }, h('span', { html: icon('wand') }), 'Make my video'),
      p && p.clips.length ? h('p', { class: 'hint' }, 'This replaces what\u2019s on your timeline. You can undo it.') : null);
  }, { tall: true, onDone: go });
};

// The two things Auto edit makes. other() opens the one that isn't showing.
function autoKind(now, other) {
  return field('What to make', chips([['beat', 'Cut to the beat'], ['recap', 'Recap']], now, (v) => { if (v !== now) other(); }));
}

const AutoCut = {
  async make(st, existing) {
    const ask = parsePrompt(st.prompt || '');
    const style = AC_STYLES[ask.style] || AC_STYLES[st.style];
    const ms = st.picks.map(Media.get).filter(Boolean);
    Busy.show('Auto edit', 'Watching your clips…');
    Previews.hold(true);
    try {
      if (App.p) await Versions.keep(App.p, 'Before Auto edit');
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
      else { p.name = 'Auto edit'; await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: Date.now(), thumb: Media.get(clips[0].mediaId).thumb, data: p }); await openProject(p); }
      const short = left > 0 ? ` ${left} of your clips didn\u2019t fit: try a longer part of the song.` : '';
      if (st.note) { toast(st.note + short, 5000); return; }
      toast(`${clips.length} shots${beats ? `, cut to ${Math.round(bpm)} beats a minute` : ''}.${short} Tap play!${unwatched ? ` (${unwatched} clip${unwatched === 1 ? '' : 's'} couldn\u2019t be watched, so they\u2019re used as they are.)` : ''}`, 4500);
    } catch (err) {
      Busy.hide();
      if (err.message !== 'cancelled') toast(`Auto edit didn’t finish: ${err.message}`, 5000);
    } finally { Previews.hold(false); }
  },
};
