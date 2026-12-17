// MDPlayer – főfolyamat (ablak, fájlok, ffmpeg)
const { app, BrowserWindow, ipcMain, dialog, protocol, screen, powerSaveBlocker, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { Readable } = require('stream');
const { spawn } = require('child_process');
const { pathToFileURL, fileURLToPath } = require('url');
const crypto = require('crypto');

const APP_DIR = path.join(__dirname, 'app');
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const PDF_EXT = ['pdf'];
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mxf', 'wmv', 'mpg', 'mpeg'];
const IMAGE_EXT = ['gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp'];
const HTML_EXT = ['html', 'htm'];

const MIME = {
  html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm',
  bcmap: 'application/octet-stream', pfb: 'application/octet-stream', ttf: 'font/ttf', woff2: 'font/woff2',
  icc: 'application/octet-stream', wasm: 'application/wasm'
};

protocol.registerSchemesAsPrivileged([{
  scheme: 'mdplayer',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
}]);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

if (!app.requestSingleInstanceLock()) { app.quit(); return; }

let win = null;
let powerId = null;
let pendingFiles = [];

const extOf = p => (path.extname(p || '').slice(1) || '').toLowerCase();
function kindOf(p) {
  const e = extOf(p);
  if (PDF_EXT.includes(e)) return 'pdf';
  if (VIDEO_EXT.includes(e)) return 'video';
  if (IMAGE_EXT.includes(e)) return 'image';
  return null;
}
function filesFromArgv(argv) {
  return argv.slice(1).filter(a => !a.startsWith('-') && a !== '.' && (kindOf(a) || isDir(a)) && fs.existsSync(a));
}
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

// ---------- beállítások ----------
const settingsFile = () => path.join(app.getPath('userData'), 'beallitasok.json');
function loadJSON(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } }
function saveJSON(f, v) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch {} }

// ---------- ffmpeg ----------
// Kész programban a csomag resources/bin mappájából, fejlesztés közben az ffmpeg-static csomagból
function ffmpegPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  return require('ffmpeg-static');
}

function niceFps(f) {
  const known = [[23.976, 24000 / 1001], [29.97, 30000 / 1001], [59.94, 60000 / 1001], [47.95, 48000 / 1001]];
  for (const [k, v] of known) if (Math.abs(f - k) < 0.01) return v;
  return f;
}

function probe(p) {
  return new Promise(resolve => {
    let err = '';
    let ff;
    try { ff = spawn(ffmpegPath(), ['-hide_banner', '-i', p], { windowsHide: true }); }
    catch { return resolve({ ok: false }); }
    ff.stderr.on('data', d => { err += d; });
    ff.on('error', () => resolve({ ok: false }));
    ff.on('close', () => {
      const info = { ok: true };
      const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      if (d) info.duration = (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]);
      const vline = err.split('\n').find(l => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
      if (vline) {
        info.hasVideo = true;
        const c = /Video: ([\w-]+)/.exec(vline); if (c) info.vcodec = c[1].toLowerCase();
        const f = /([\d.]+) fps/.exec(vline) || /([\d.]+) tbr/.exec(vline);
        if (f) info.fps = niceFps(parseFloat(f[1]));
        const s = /, (\d{2,5})x(\d{2,5})/.exec(vline); if (s) { info.width = +s[1]; info.height = +s[2]; }
      }
      info.hasAudio = /Stream #.*Audio:/.test(err);
      resolve(info);
    });
  });
}

function cachePath(src, st) {
  const key = crypto.createHash('sha1').update(src + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 16);
  return path.join(app.getPath('userData'), 'atkodolt', key + '.mp4');
}
let converting = null;
async function convert(src, target, sender) {
  const st = await fsp.stat(src);
  let out;
  if (target === 'cache') {
    out = cachePath(src, st);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    if (isFile(out)) return { ok: true, path: out, cached: true };
  } else {
    const base = path.basename(src, path.extname(src)) + '_H264.mp4';
    out = path.join(path.dirname(src), base);
    try { await fsp.access(path.dirname(src), fs.constants.W_OK); }
    catch { out = path.join(app.getPath('videos'), base); }
  }
  const info = await probe(src);
  const tmp = out + '.reszleges';
  const args = ['-hide_banner', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac', '-b:a', '256k',
    '-movflags', '+faststart', '-f', 'mp4', tmp];
  return new Promise(resolve => {
    let tail = '';
    const ff = spawn(ffmpegPath(), args, { windowsHide: true });
    converting = ff;
    ff.stderr.on('data', d => {
      const s = d.toString(); tail = (tail + s).slice(-2000);
      const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
      if (m && info.duration && sender && !sender.isDestroyed()) {
        const t = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
        sender.send('convert:progress', { pct: Math.min(100, t / info.duration * 100) });
      }
    });
    ff.on('error', e => { converting = null; resolve({ ok: false, error: String(e) }); });
    ff.on('close', async code => {
      converting = null;
      if (code === 0) {
        try { await fsp.rename(tmp, out); resolve({ ok: true, path: out }); }
        catch (e) { resolve({ ok: false, error: String(e) }); }
      } else {
        fsp.unlink(tmp).catch(() => {});
        resolve({ ok: false, cancelled: code === null || code === 255, error: tail.split('\n').slice(-6).join('\n') });
      }
    });
  });
}

// ---------- fájlkiszolgálás (videóléptetéshez Range-támogatással) ----------
async function serveFile(p, req) {
  let st;
  try { st = await fsp.stat(p); if (!st.isFile()) throw 0; } catch { return new Response('Nem található', { status: 404 }); }
  const size = st.size;
  const type = MIME[extOf(p)] || 'application/octet-stream';
  const range = req.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = 0, end = size - 1;
    if (m) {
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, size - +m[2]); }
      else { start = +m[1] || 0; if (m[2] !== '') end = Math.min(size - 1, +m[2]); }
    }
    if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' }
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(p)), {
    status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' }
  });
}

// ---------- PDF-ben hivatkozott fájl megkeresése ----------
function resolveMedia(base, raw) {
  const dir = path.dirname(base);
  let s = String(raw || '').trim();
  const cand = [];
  // "http://sc0010.mp4" – ha a szerkesztőprogram előtagot tett elé
  const h = /^https?:\/\/([^/?#]+)\/?$/i.exec(s);
  if (h && /\.\w{2,4}$/.test(h[1])) s = h[1];
  try { if (/^file:/i.test(s)) cand.push(fileURLToPath(s)); } catch {}
  let dec = s; try { dec = decodeURIComponent(s); } catch {}
  dec = dec.replace(/^file:(\/\/)?/i, '');
  for (const v of [dec, s]) {
    if (path.isAbsolute(v)) cand.push(v); else cand.push(path.resolve(dir, v));
  }
  const w = /^\/+([A-Za-z]):?[\\/](.*)$/.exec(dec);
  if (w) cand.push(`${w[1]}:\\${w[2]}`);
  // végső eset: ugyanilyen nevű fájl a PDF mellett vagy egy almappájában
  const bn = dec.replace(/\\/g, '/').replace(/:/g, '/').split('/').pop();
  if (bn) {
    cand.push(path.join(dir, bn));
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) cand.push(path.join(dir, e.name, bn));
    } catch {}
  }
  for (const c of cand) if (isFile(c)) return { path: c };
  return { path: null };
}

// ---------- ablak ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 500,
    backgroundColor: '#111111', show: false, title: 'MDPlayer', autoHideMenuBar: true,
    icon: fs.existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false,
      spellcheck: false, backgroundThrottling: false
    }
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (e, input) => {
    // nagyítás és fejlesztői billentyűk letiltása
    if ((input.control || input.meta) && ['+', '-', '=', '0', 'r', 'R'].includes(input.key)) e.preventDefault();
    if (input.key === 'F12') e.preventDefault();
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}));
  win.on('enter-full-screen', () => win.webContents.send('win:fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('win:fullscreen', false));
  win.loadURL('mdplayer://app/index.html');
}

app.on('open-file', (e, p) => {
  e.preventDefault();
  if (win && !win.isDestroyed()) win.webContents.send('files:open', [p]);
  else pendingFiles.push(p);
});

app.on('second-instance', (e, argv) => {
  const files = filesFromArgv(argv);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
    if (files.length) win.webContents.send('files:open', files);
  }
});

app.whenReady().then(() => {
  pendingFiles = [...pendingFiles, ...filesFromArgv(process.argv)];
  // semmilyen hálózati letöltés (pl. helyesírási szótár) ne induljon
  try { session.defaultSession.setSpellCheckerEnabled(false); session.defaultSession.setSpellCheckerLanguages([]); } catch {}
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'MDPlayer', submenu: [{ role: 'hide', label: 'Elrejtés' }, { type: 'separator' }, { role: 'quit', label: 'Kilépés' }] },
      { label: 'Szerkesztés', submenu: [{ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }

  protocol.handle('mdplayer', async req => {
    const u = new URL(req.url);
    if (u.host === 'app') {
      let rel = decodeURIComponent(u.pathname);
      if (!rel || rel === '/') rel = '/index.html';
      const p = path.normalize(path.join(APP_DIR, rel));
      if (!p.startsWith(APP_DIR)) return new Response('Tiltott', { status: 403 });
      return serveFile(p, req);
    }
    if (u.host === 'local') {
      const p = u.searchParams.get('p');
      if (!p) return new Response('Hiányzó útvonal', { status: 400 });
      return serveFile(p, req);
    }
    return new Response('Ismeretlen', { status: 404 });
  });

  // ---- IPC ----
  ipcMain.handle('settings:get', () => loadJSON(settingsFile(), {}));
  ipcMain.handle('settings:set', (e, v) => saveJSON(settingsFile(), v));
  ipcMain.handle('startup:files', () => { const f = pendingFiles; pendingFiles = []; return f; });

  ipcMain.handle('dialog:open', async (e, mode) => {
    const filters = mode === 'convert'
      ? [{ name: 'Videók', extensions: VIDEO_EXT }]
      : [{ name: 'PDF, videó, kép', extensions: [...PDF_EXT, ...VIDEO_EXT, ...IMAGE_EXT] }];
    const r = await dialog.showOpenDialog(win, {
      title: mode === 'folder' ? 'Mappa megnyitása' : mode === 'convert' ? 'Átkódolandó videók' : 'Fájlok megnyitása',
      properties: mode === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters: mode === 'folder' ? undefined : filters
    });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('fs:expand', async (e, paths) => {
    const out = [];
    const coll = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' });
    for (const p of paths || []) {
      if (isDir(p)) {
        let names = [];
        try { names = fs.readdirSync(p).filter(n => !n.startsWith('.') && kindOf(n) && isFile(path.join(p, n))); } catch {}
        names.sort(coll.compare);
        for (const n of names) out.push({ path: path.join(p, n), name: n, kind: kindOf(n) });
      } else if (kindOf(p) && isFile(p)) {
        out.push({ path: p, name: path.basename(p), kind: kindOf(p) });
      }
    }
    return out;
  });

  ipcMain.handle('fs:read', async (e, p) => new Uint8Array(await fsp.readFile(p)));
  ipcMain.handle('fs:fileUrl', (e, p) => pathToFileURL(p).href);
  ipcMain.handle('fs:exists', (e, p) => isFile(p));
  ipcMain.handle('media:resolve', (e, { base, raw }) => resolveMedia(base, raw));
  ipcMain.handle('media:probe', (e, p) => probe(p));
  ipcMain.handle('media:convert', (e, { src, target }) => convert(src, target, e.sender));
  ipcMain.handle('media:cached', async (e, src) => {
    try { const c = cachePath(src, await fsp.stat(src)); return isFile(c) ? c : null; } catch { return null; }
  });
  ipcMain.handle('media:cancel', () => { if (converting) converting.kill(); });

  ipcMain.handle('screens:list', () => {
    const prim = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `${i + 1}. kijelző${d.label ? ' – ' + d.label : ''} (${Math.round(d.size.width * d.scaleFactor)}×${Math.round(d.size.height * d.scaleFactor)})${d.id === prim ? ' – fő' : ''}`
    }));
  });

  ipcMain.handle('win:present', async (e, displayId) => {
    const all = screen.getAllDisplays();
    const target = all.find(d => d.id === displayId);
    const curD = screen.getDisplayMatching(win.getBounds());
    if (target && target.id !== curD.id) {
      if (win.isFullScreen()) { win.setFullScreen(false); await new Promise(r => setTimeout(r, 500)); }
      const wa = target.workArea;
      win.setBounds({ x: wa.x + 40, y: wa.y + 40, width: Math.min(1200, wa.width - 80), height: Math.min(800, wa.height - 80) });
    }
    win.setFullScreen(true);
    if (powerId === null) powerId = powerSaveBlocker.start('prevent-display-sleep');
  });
  ipcMain.handle('win:leave', () => {
    if (win.isFullScreen()) win.setFullScreen(false);
    if (powerId !== null) { powerSaveBlocker.stop(powerId); powerId = null; }
  });
  ipcMain.handle('win:toggleFullscreen', () => win.setFullScreen(!win.isFullScreen()));

  ipcMain.handle('web:open', (e, { url, file }) => {
    const d = screen.getDisplayMatching(win.getBounds()).bounds;
    const w = new BrowserWindow({
      x: d.x, y: d.y, width: d.width, height: d.height, fullscreen: true, backgroundColor: '#000000',
      autoHideMenuBar: true, parent: undefined,
      webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false }
    });
    w.setMenu(null);
    w.webContents.on('before-input-event', (ev, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); w.close(); }
    });
    w.webContents.setWindowOpenHandler(({ url }) => { w.loadURL(url); return { action: 'deny' }; });
    w.on('closed', () => { if (win && !win.isDestroyed()) win.focus(); });
    if (file) w.loadFile(file); else w.loadURL(url);
  });

  createWindow();
});

app.on('window-all-closed', () => app.quit());
