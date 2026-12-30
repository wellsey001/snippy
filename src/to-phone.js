'use strict';
/* global state, serialize, projectName, projectPath, mediaById, jobWindow, toast, cleanError, pause, $ */
// "To phone": the project and every file it uses, saved as one .snippypack file for the phone app.
async function saveForPhone() {
  if (!state.clips.length) { toast('Add some clips first'); return; }
  pause();
  const project = JSON.parse(serialize());
  const used = new Set([...state.clips, ...state.audio, ...state.overlays].map((x) => x.mediaId).concat(state.bg && state.bg.photo ? [state.bg.photo] : []));
  project.media = project.media.filter((m) => used.has(m.id));
  const files = project.media.map((m) => ({ id: m.id, path: m.path, kind: (mediaById(m.id) || {}).kind }));
  const name = projectPath ? projectName() : 'My video';
  const win = jobWindow('Saving for your phone', null);
  $('#jobCancel').hidden = true;
  const off = window.api.onPackProgress((p) => win.update('Packing your videos, photos and music', p));
  try {
    const r = await window.api.savePack(name, project, files);
    if (r) toast(`Saved (${(r.size / 1e6).toFixed(0)} MB). Copy it to your phone, then choose "Open a project file" on Snippy's home screen.`);
  } catch (err) { toast(`Couldn't save it: ${cleanError(err)}`); } finally { off(); win.close(); $('#jobCancel').hidden = false; }
}
