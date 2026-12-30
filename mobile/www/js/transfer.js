'use strict';
// Moving projects between the phone and the PC: one .snippypack file with everything in it
// (the format and the translation between the apps are shared: shared/bridge.js).

const Transfer = {
  // Packs a project and hands it to the phone's share sheet (Drive, a cable, Nearby Share, email\u2026).
  async send(p) {
    Busy.show('Packing your project', p.name);
    try {
      const d = JSON.parse(JSON.stringify(p));
      for (const k of ['autoPicks', 'autoSong', 'autoPart', 'autoPartId', 'problemMedia']) delete d[k];
      // Reversed clips travel as their originals: the desktop app reverses them itself. The phone copies go
      // too, so the project also opens on another phone.
      const ids = [...new Set([...d.clips.flatMap((c) => [c.mediaId, c.revOf && c.revOf.mediaId]), ...d.audio.map((a) => a.mediaId), ...d.overlays.map((o) => o.mediaId), d.bg && d.bg.photo])].filter(Boolean);
      const files = []; const blobs = [];
      for (const id of ids) {
        const m = Media.get(id) || await Store.getMedia(id);
        const blob = await Store.getBlob(id);
        if (!m || !blob) continue;
        const ext = (/\.[a-z0-9]{2,5}$/i.exec(blob.name || '') || /\.[a-z0-9]{2,5}$/i.exec(m.name) || [{ 'video/mp4': '.mp4', 'image/jpeg': '.jpg', 'audio/mpeg': '.mp3', 'audio/wav': '.wav' }[blob.type] || ''])[0];
        files.push({ id, name: m.name.toLowerCase().endsWith(ext.toLowerCase()) ? m.name : m.name + ext, kind: m.kind, type: blob.type, size: blob.size, cropOf: m.cropOf });
        blobs.push(blob);
      }
      const pack = new Blob([SnippyBridge.header({ from: 'phone', name: p.name, project: d, files }), ...blobs], { type: 'application/octet-stream' });
      const name = `${(p.name || 'Snippy').replace(/[^\w\- ]+/g, '').trim() || 'Snippy'}.snippypack`;
      await this.give(pack, name);
    } catch (e) { if (e.message !== 'cancelled') toast(`Couldn\u2019t pack it: ${e.message}`, 5000); } finally { Busy.hide(); }
  },

  async give(blob, name, title = 'Send to your PC') {
    const FS = nativePlugin('Filesystem');
    const Share = nativePlugin('Share');
    if (!FS || !Share) {
      const a = h('a', { href: URL.createObjectURL(blob), download: name });
      document.body.append(a); a.click(); a.remove();
      toast(`Saved as ${name}`);
      return;
    }
    const path = `packs/${name}`;
    await FS.rmdir({ path: 'packs', directory: 'CACHE', recursive: true }).catch(() => {}); // the last one sent
    const CH = 3 * 1024 * 1024;
    for (let i = 0; i < blob.size; i += CH) {
      if (Busy.cancelled) throw new Error('cancelled');
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob.slice(i, i + CH));
      });
      if (i === 0) await FS.writeFile({ path, data: b64, directory: 'CACHE', recursive: true });
      else await FS.appendFile({ path, data: b64, directory: 'CACHE' });
      Busy.update(Math.min(1, (i + CH) / blob.size), `${Math.round(blob.size / 1e6)} MB`);
    }
    const { uri } = await FS.getUri({ path, directory: 'CACHE' });
    Busy.hide();
    try { await Share.share({ title: name, files: [uri], dialogTitle: title }); } catch { /* closed */ }
  },

  async openFile(file) {
    Busy.show('Opening', file.name);
    const added = [];
    try {
      const meta = await SnippyBridge.open(async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()), file.size);
      const r = meta.from === 'desktop' ? SnippyBridge.toPhone(meta.project, { name: meta.name, isNew: SnippyFx.isNew }) : { project: meta.project, notes: [] };
      const p = { ...newProject(r.project.aspect), ...r.project };
      p.id = uid('p'); p.created = p.updated = Date.now();
      if (!ASPECTS[p.aspect]) p.aspect = '9:16';
      const map = new Map(); const lost = [];
      for (const [i, f] of meta.files.entries()) {
        if (Busy.cancelled) throw new Error('cancelled');
        Busy.update(i / meta.files.length, `${i + 1} of ${meta.files.length}: ${f.name}`);
        const type = f.type || { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', bmp: 'image/bmp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg' }[f.name.split('.').pop().toLowerCase()] || '';
        try {
          const m = await Media.add(new File([file.slice(f.from, f.to, type)], f.name, { type }));
          if (f.cropOf) { m.cropOf = f.cropOf; await Store.putMedia(m); }
          map.set(f.id, m.id); added.push(m.id);
        } catch { lost.push(f.name); }
      }
      const move = (x) => { if (!x.mediaId) return true; if (!map.has(x.mediaId)) return false; x.mediaId = map.get(x.mediaId); return true; };
      for (const k of ['clips', 'audio', 'overlays']) p[k] = p[k].filter(move);
      for (const c of p.clips) if (c.revOf) { if (map.has(c.revOf.mediaId)) c.revOf.mediaId = map.get(c.revOf.mediaId); else delete c.revOf; }
      for (const c of p.clips) { const m = Media.get(c.mediaId); if (m.kind === 'video') { c.out = Math.min(c.out, m.duration); c.in = Math.min(c.in, Math.max(0, c.out - 0.1)); } }
      if (!p.clips.length) throw new Error('none of its videos or photos could be opened on this phone');
      p.media = [...map.values()];
      const m0 = Media.get(p.clips[0].mediaId);
      await Store.putProject({ id: p.id, name: p.name, aspect: p.aspect, updated: p.updated, thumb: m0.thumb, length: videoLen(p), data: p });
      Busy.hide();
      await openProject(p);
      const say = [...(lost.length ? [`${lost.join(', ')} couldn\u2019t be opened`] : []), ...r.notes];
      toast(say.length ? `Opened. A few things differ here: ${say.join('; ')}.` : `Opened ${p.name}`, say.length ? 9000 : 2600);
    } catch (e) {
      Busy.hide();
      for (const id of added) await Media.forget(id);
      if (e.message !== 'cancelled') toast(`Couldn\u2019t open it: ${e.message}`, 6000);
    }
  },
};
$('#openPack').addEventListener('click', async () => { const [f] = await pickFiles($('#pickPack')); if (f) Transfer.openFile(f); });
