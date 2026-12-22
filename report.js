'use strict';
// "Report a problem": a short diary of errors and exports, kept in the app's own folder, that can be
// saved as a text file. File names and technical details only. Nothing is ever sent by itself.
const fs = require('fs');
const os = require('os');
const path = require('path');

let lines = [];
let file = null;
let timer = null;

function add(...parts) {
  const text = parts.map((x) => (x instanceof Error ? (x.stack || x.message).split('\n').slice(0, 3).join(' ') : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ').slice(0, 1500);
  lines.push(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} ${text}`);
  if (lines.length > 300) lines = lines.slice(-300);
  clearTimeout(timer);
  timer = setTimeout(() => { if (file) fs.writeFile(file, lines.join('\n'), () => {}); }, 500);
  if (timer.unref) timer.unref();
}

// Notes every error the app hands back to its window, and every warning.
function start(app, ipcMain) {
  try {
    file = path.join(app.getPath('userData'), 'diary.txt');
    lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(-250) : [];
  } catch { lines = []; }
  for (const k of ['warn', 'error']) { const real = console[k].bind(console); console[k] = (...a) => { real(...a); add(k, ...a); }; }
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (name, fn) => handle(name, async (...a) => {
    const t = Date.now();
    if (name === 'export:start') add('export started');
    try {
      const r = await fn(...a);
      if (name === 'export:start') add(`export finished in ${((Date.now() - t) / 1000).toFixed(1)} s`);
      return r;
    } catch (e) { if (e.message !== 'cancelled') add(`${name} failed:`, e); throw e; }
  });
  process.on('uncaughtExceptionMonitor', (e) => add('crash', e));
}

function text(app, about) {
  const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;
  return [
    `Snippy ${app.getVersion()} problem report, ${new Date().toString()}`, '',
    `Computer: ${os.version ? os.version() : os.platform()} ${os.release()}, ${(os.cpus()[0] || {}).model || '?'} x${os.cpus().length}, ${gb(os.totalmem())} memory (${gb(os.freemem())} free)`,
    ...(about.graphics ? [`Graphics: ${about.graphics}`] : []),
    '', ...(about.project ? String(about.project).slice(0, 20000).split('\n') : []),
    '', 'What happened (newest last):', ...lines,
  ].join('\r\n');
}

module.exports = { start, add, text };
