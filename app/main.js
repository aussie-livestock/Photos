// PhotosNext (formerly Gallery): a Windows photo library for iCloud Photos, OneDrive, Google Drive and other folders.
// The window shows gallery.html; this process does the file work the page can't:
// listing the library, reading files (which makes the cloud app download them),
// download progress, and opening files in Windows. It only touches files inside the chosen folders.
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, safeStorage } = require('electron');
const { ICloud } = require('./icloud');
const { videoDate } = require('./viddate');
const { OneDrive } = require('./clouds');
const { FaceModel } = require('./facemodel');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const path = require('path');
const os = require('os');
const fs = require('fs');
const fsp = fs.promises;
const { execFile, spawn } = require('child_process');

app.setAppUserModelId('Gallery.iCloudPhotos');
// Your library data stays in %APPDATA%\Gallery, the folder used since before the app was renamed.
app.setPath('userData', path.join(app.getPath('appData'), 'Gallery'));
// Ask Windows for the high-performance graphics card (used for finding faces).
app.commandLine.appendSwitch('force_high_performance_gpu');
// Lets the face engine use several CPU threads if it ever has to fall back to the processor.
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer');
// gal://app/... serves the app's own engine and model files to the page (browsers won't load
// WebAssembly engines or modules straight from disk). Nothing outside the app folder is served.
protocol.registerSchemesAsPrivileged([{ scheme: 'gal', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const MIME = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.json': 'application/json' };
if (!app.requestSingleInstanceLock()) { app.quit(); }

const MEDIA = /\.(jpe?g|png|heic|heif|gif|webp|bmp|mov|mp4|m4v)$/i;
const cfgFile = () => path.join(app.getPath('userData'), 'settings.json');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { cfg = {}; }
const saveCfg = () => { try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg)); } catch { } };

// ---- Library folders ("sources") ----
// Source "0" is the first folder (normally iCloud Photos). Its files keep plain relative paths, so
// everything already saved about them (people, favourites, dates) stays valid. Files in other
// folders are named "@<id>/<path inside that folder>".
function sources() {
  if (!Array.isArray(cfg.sources)) { cfg.sources = []; if (cfg.root) cfg.sources.push({ id: '0', path: cfg.root }); saveCfg(); }
  return cfg.sources;
}
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const under = (p, base) => { if (!base) return null; const a = path.resolve(p).toLowerCase(), b = path.resolve(base).toLowerCase(); return a === b ? '' : a.startsWith(b + path.sep) ? path.resolve(p).slice(path.resolve(base).length + 1) : null; };
// OneDrive (personal) keeps its folder in %OneDriveConsumer%; Google Drive for desktop shows "My Drive"
// on its own drive letter (streaming) or in your user folder (mirroring).
function oneDriveRoot() { return [process.env.OneDriveConsumer, process.env.OneDrive].find((p) => p && isDir(p)) || ''; }
function googleDriveRoots() {
  const out = [];
  if (process.platform === 'win32') for (const l of 'DEFGHIJKLMNOPQRSTUVWXYZ') { const p = `${l}:\\My Drive`; if (isDir(p)) out.push(p); }
  for (const p of [path.join(os.homedir(), 'My Drive'), path.join(os.homedir(), 'Google Drive', 'My Drive'), path.join(os.homedir(), 'Google Drive')]) if (isDir(p)) out.push(p);
  return out;
}
// What kind of folder this is, and where it sits in that cloud (for OneDrive and Google Drive).
function kindOf(p) {
  if (/icloud ?photos/i.test(p)) return { kind: 'icloud', cloudPath: '' };
  const od = oneDriveRoot(), r = under(p, od);
  if (r != null) return { kind: 'onedrive', cloudPath: r.split(path.sep).join('/') };
  const parts = path.resolve(p).split(path.sep), i = parts.findIndex((x) => /^my drive$/i.test(x));
  if (i >= 0) return { kind: 'gdrive', cloudPath: parts.slice(i + 1).join('/') };
  return { kind: 'folder', cloudPath: '' };
}
const KIND_LABEL = { icloud: 'iCloud Photos', onedrive: 'OneDrive', gdrive: 'Google Drive', folder: 'Folder' };
function sourceInfo(s) { const k = kindOf(s.path); return { id: s.id, path: s.path, kind: k.kind, cloudPath: k.cloudPath, label: s.label || `${KIND_LABEL[k.kind]}${k.cloudPath ? ' · ' + k.cloudPath.split('/').pop() : ''}`, exists: isDir(s.path) }; }
function suggestions() {
  const have = sources().map((s) => path.resolve(s.path).toLowerCase());
  const c = [detectRoot()];
  const od = oneDriveRoot(); if (od) { const pics = ['Pictures', 'Photos'].map((x) => path.join(od, x)).find(isDir); c.push(pics || od); }
  c.push(...googleDriveRoots());
  return c.filter(Boolean).filter((p, i, a) => a.indexOf(p) === i && !have.includes(path.resolve(p).toLowerCase())).map((p) => ({ path: p, ...kindOf(p), label: KIND_LABEL[kindOf(p).kind] }));
}
function addSource(p) {
  const list = sources();
  if (list.some((s) => path.resolve(s.path).toLowerCase() === path.resolve(p).toLowerCase())) return null;
  const id = list.length ? (list.some((s) => s.id === '0') ? 's' + (1 + Math.max(0, ...list.map((s) => Number(String(s.id).slice(1)) || 0))) : '0') : '0';
  const s = { id, path: path.resolve(p) }; list.push(s); saveCfg(); return s;
}
function splitRel(rel) {
  if (typeof rel !== 'string') throw new Error('Bad path');
  const m = /^@([a-z0-9]+)\/([\s\S]*)$/.exec(rel);
  const id = m ? m[1] : '0', r = m ? m[2] : rel;
  const s = sources().find((x) => x.id === id);
  if (!s) throw new Error('No library folder');
  return { s, r };
}

function detectRoot() {
  const h = os.homedir();
  const c = [
    path.join(h, 'iCloudPhotos', 'iCloud Photos', 'Photos'),
    path.join(h, 'iCloudPhotos', 'Photos'),
    path.join(h, 'Pictures', 'iCloud Photos', 'Photos'),
  ];
  return c.find(p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }) || '';
}
function root() { const s = sources()[0]; return s && isDir(s.path) ? s.path : ''; }
// Resolve a library path to the file on disk, refusing anything outside its library folder.
function full(rel) {
  const { s, r } = splitRel(rel);
  const base = path.resolve(s.path);
  const p = path.resolve(base, r);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error('Outside library');
  return p;
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 720, minHeight: 480,
    backgroundColor: '#131313', autoHideMenuBar: true, title: 'PhotosNext',
    icon: path.join(__dirname, 'gallery.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); } });
  win.loadFile(path.join(__dirname, 'gallery.html'));
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  protocol.handle('gal', async (req) => {
    const u = new URL(req.url);
    // gal://stream/<id>: a video streamed from iCloud, with the player's byte ranges passed through.
    if (u.host === 'stream') {
      const hit = streams.get(u.pathname.replace(/^\/+/, ''));
      if (!hit || (!hit.provider && !icloud)) return new Response('Not found', { status: 404 });
      try {
        const r = hit.provider ? await prov(hit.provider).stream(hit.id, req.headers.get('range')) : await icloud.stream(hit, req.headers.get('range'));
        const h = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };
        for (const k of ['content-length', 'content-range']) { const v = r.headers.get(k); if (v) h[k] = v; }
        return new Response(r.body, { status: r.status, headers: h });
      } catch (e) { return new Response(String(e.message || e), { status: 502 }); }
    }
    // The face model lives in the user's data folder (see facemodel.js), not with the app.
    const mm = u.host === 'app' && /^\/models\/arcface\/([\w.]+)$/.exec(decodeURIComponent(u.pathname));
    const p = mm ? faceModel().file(mm[1]) : path.resolve(__dirname, decodeURIComponent(u.pathname).replace(/^\/+/, ''));
    if (!p || (!mm && (u.host !== 'app' || !p.startsWith(__dirname + path.sep)))) return new Response('Not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(p).toString());
    return new Response(r.body, { status: r.status, headers: { 'content-type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
  });
  if (!sources().length) { const d = detectRoot(); if (d) addSource(d); }
  createWindow();
});
app.on('window-all-closed', () => app.quit());

// ---- Streaming videos from iCloud (see icloud.js) ----
let icloud = null;
const streams = new Map();
const ic = () => (icloud ||= new ICloud({ dir: app.getPath('userData'), safeStorage }));
const icTry = (f) => async (...a) => { try { return await f(...a); } catch (e) { return { error: String(e && e.message || e), signIn: !!(e && e.signIn), busy: !!(e && e.busy) }; } };
ipcMain.handle('icloud:status', icTry(() => ic().status()));
ipcMain.handle('icloud:signin', icTry((_e, account, password) => ic().signIn(account, password)));
ipcMain.handle('icloud:sms', icTry((_e, id) => ic().sendSms(id)));
ipcMain.handle('icloud:resend', icTry(() => ic().resendDevices()));
ipcMain.handle('icloud:code', icTry(async (e, code) => {
  const r = await ic().verify(code);
  // List the videos straight away so the first one plays without waiting.
  if (r.ok) ic().buildIndex((n) => { try { e.sender.send('icloud-index', n); } catch { } }).then(() => { try { e.sender.send('icloud-index', -1); } catch { } }).catch(() => { });
  return r;
}));
// Recorded dates from iCloud. mode 'saved': the list already on this PC (no network); 'new': add
// what's new in iCloud to it; 'full': fetch the whole list again.
ipcMain.handle('icloud:dates', icTry(async (e, mode) => {
  const I = ic();
  if (!I.status().signedIn) return { error: 'Not signed in', off: true };
  let d = I.loadDates();
  if (mode !== 'saved' || !d) {
    try { d = await I.buildDateIndex((n, total) => { try { e.sender.send('icloud-dates', n, total); } catch { } }, { newOnly: mode === 'new' && !!d }); }
    catch (err) { if (!d) throw err; } // keep using the saved list if iCloud can't be reached
  }
  return { v: d.v, at: d.at, count: d.count, items: d.items };
}));
// ---- OneDrive (see clouds.js) ----
// Google Drive needs no sign-in: Google Drive for desktop streams files on demand and can fetch just
// part of a file, so PhotosNext reads its folder like any other (see 'readhead' below).
// The app registrations (client IDs) for signing in live in oauth-config.json beside this file.
let OCFG = {}; try { OCFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'oauth-config.json'), 'utf8')); } catch { OCFG = {}; }
const openAuth = (url) => shell.openExternal(url);
let od = null;
const prov = (k) => k === 'onedrive' ? (od ||= new OneDrive({ dir: app.getPath('userData'), safeStorage, clientId: (OCFG.microsoft || {}).clientId, open: openAuth }))
  : null;
ipcMain.handle('cloud:status', icTry(() => ({ onedrive: prov('onedrive').status() })));
ipcMain.handle('cloud:signin', icTry(async (_e, k) => { const P = prov(k); if (!P) return { error: 'Unknown service' }; const r = await P.signIn(); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } return r; }));
ipcMain.handle('cloud:cancel', icTry((_e, k) => { const P = prov(k); if (P) P.auth.cancel(); return { ok: true }; }));
ipcMain.handle('cloud:signout', icTry((_e, k) => { const P = prov(k); if (P) P.signOut(); return { ok: true }; }));
// Recorded dates for one OneDrive folder: [[path inside the folder (lower case), size, ms]]
ipcMain.handle('cloud:dates', icTry(async (e, id, maxAge) => {
  const s = sources().find((x) => x.id === id); if (!s) return { error: 'No such folder' };
  const info = sourceInfo(s), P = prov(info.kind);
  if (!P) return { error: 'Not a cloud folder', off: true };
  if (!P.auth.signedIn()) return { error: 'Not signed in', off: true };
  const d = await P.dates(id, info.cloudPath, maxAge || 0, (n) => { try { e.sender.send('cloud-dates', info.kind, n); } catch { } });
  return { at: d.at, items: d.items.map((x) => [x[0], x[1], x[2]]) };
}));

// The first bytes of a file (where a photo keeps its camera date), without reading the rest. Used for
// Google Drive folders, whose app fetches just the part that's asked for.
ipcMain.handle('readhead', async (_e, rel, n) => {
  let fh;
  try { fh = await fsp.open(full(rel), 'r'); const b = Buffer.alloc(Math.min(Math.max(Number(n) || 0, 1024), 1024 * 1024)); const { bytesRead } = await fh.read(b, 0, b.length, 0); return b.subarray(0, bytesRead); }
  catch { return null; } finally { if (fh) await fh.close().catch(() => { }); }
});
// When a video on this PC was recorded, from its own metadata. Never used on iCloud placeholders,
// because reading one would download it.
ipcMain.handle('videodate', async (_e, rel) => {
  try { const r = await videoDate(full(rel)); return r && r.d ? { d: r.d, src: r.src, dur: r.dur } : null; } catch { return null; }
});
ipcMain.handle('icloud:signout', icTry(() => { ic().signOut(); streams.clear(); return { ok: true }; }));
ipcMain.handle('icloud:index', icTry(async (e) => { const x = await ic().buildIndex((n) => { try { e.sender.send('icloud-index', n); } catch { } }); return { videos: x.items.length }; }));
// A link the video player can stream this file from, or why not.
ipcMain.handle('icloud:video', icTry(async (_e, rel, size) => {
  const { s, r } = splitRel(rel), info = sourceInfo(s);
  if (info.kind === 'onedrive') {
    const P = prov(info.kind);
    if (!P.auth.signedIn()) return { error: 'Not signed in', signIn: true, off: true };
    let fid = P.find(s.id, r, size);
    const d = P.loadList(s.id);
    if (!fid && (!d || Date.now() - d.at > 10 * 60 * 1000)) { await P.dates(s.id, info.cloudPath, 0); fid = P.find(s.id, r, size); }
    if (!fid) return { error: `This video isn’t in your ${P.name} list` };
    const id = crypto.randomUUID();
    streams.set(id, { provider: info.kind, id: fid });
    if (streams.size > 50) streams.delete(streams.keys().next().value);
    return { url: 'gal://stream/' + id };
  }
  if (info.kind !== 'icloud') return { error: 'Not a cloud folder', off: true };
  const I = ic();
  if (!I.status().signedIn) return { error: 'Not signed in', signIn: true, off: true };
  const hit = await I.findVideo(rel, size);
  if (!hit) return { error: 'This video isn’t in your iCloud Photos list' };
  await I.videoUrl(hit);
  const id = crypto.randomUUID();
  streams.set(id, hit);
  if (streams.size > 50) streams.delete(streams.keys().next().value);
  return { url: 'gal://stream/' + id };
}));
// A Live Photo's video, streamed from iCloud (iCloud for Windows doesn't save these as files).
ipcMain.handle('icloud:live', icTry(async (_e, m, zi, name) => {
  const I = ic();
  if (!I.status().signedIn) return { error: 'Not signed in', signIn: true, off: true };
  const hit = I.liveHit(String(m), Number(zi), String(name || 'live.mov'));
  if (!hit) return { error: 'This Live Photo isn’t in your iCloud Photos list yet' };
  await I.videoUrl(hit);
  const id = crypto.randomUUID();
  streams.set(id, hit);
  if (streams.size > 50) streams.delete(streams.keys().next().value);
  return { url: 'gal://stream/' + id };
}));
// Whether a file is already on this PC (not an iCloud placeholder), without reading it, because
// reading a placeholder would make iCloud download the whole thing.
ipcMain.handle('islocal', async (_e, rel) => {
  let p; try { p = full(rel); } catch { return null; }
  if (process.platform !== 'win32') return true;
  const a = await windowsAttrs(p);
  if (a == null) return null;
  return !(a & 0x400000) && !(a & 0x40000) && !(a & 0x1000); // recall on data access / on open, offline
});

ipcMain.handle('root:get', () => ({ root: root(), sources: sources().map(sourceInfo) }));
// First folder (when there's none yet): pick it.
ipcMain.handle('root:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a photos folder', defaultPath: root() || detectRoot() || app.getPath('pictures'), properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return '';
  if (!sources().length) addSource(r.filePaths[0]); else { sources()[0].path = path.resolve(r.filePaths[0]); saveCfg(); }
  return root();
});
ipcMain.handle('sources:get', () => ({ sources: sources().map(sourceInfo), suggestions: suggestions() }));
// Add a folder: one of the suggestions, or one you pick.
ipcMain.handle('sources:add', async (_e, p) => {
  if (!p) {
    const r = await dialog.showOpenDialog(win, { title: 'Add a photos folder', defaultPath: oneDriveRoot() || app.getPath('pictures'), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { cancelled: true };
    p = r.filePaths[0];
  }
  if (!isDir(p)) return { error: 'That folder doesn’t exist.' };
  const s = addSource(p);
  if (!s) return { error: 'That folder is already in your library.' };
  // A folder inside another one would list the same files twice.
  const clash = sources().find((x) => x !== s && (under(s.path, x.path) != null || under(x.path, s.path) != null));
  if (clash) { cfg.sources = sources().filter((x) => x !== s); saveCfg(); return { error: 'That folder overlaps one already in your library: ' + clash.path }; }
  return { ok: true, source: sourceInfo(s) };
});
ipcMain.handle('sources:remove', (_e, id) => { cfg.sources = sources().filter((x) => x.id !== id); saveCfg(); return { ok: true }; });

// List every photo and video: [relativePath, size, modifiedMs]. Reads names and sizes only,
// so nothing is downloaded from iCloud.
ipcMain.handle('scan', async (e) => {
  const files = [];
  let lastSent = 0;
  for (const src of sources()) {
  const r = path.resolve(src.path); if (!isDir(r)) continue;
  const pre = src.id === '0' ? '' : `@${src.id}/`;
  const dirs = [r];
  while (dirs.length) {
    const d = dirs.pop();
    let ents = [];
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    const toStat = [];
    for (const ent of ents) {
      const n = ent.name;
      if (n[0] === '.' || /^desktop\.ini$/i.test(n)) continue;
      const p = path.join(d, n);
      if (ent.isDirectory()) dirs.push(p);
      else if (MEDIA.test(n)) toStat.push(p);
      else if (ent.isSymbolicLink()) { try { if ((await fsp.stat(p)).isDirectory()) dirs.push(p); } catch { } }
    }
    for (let i = 0; i < toStat.length; i += 256) {
      const part = toStat.slice(i, i + 256);
      const st = await Promise.all(part.map(p => fsp.stat(p).catch(() => null)));
      part.forEach((p, x) => { const s = st[x]; if (s && s.isFile()) files.push([pre + path.relative(r, p).split(path.sep).join('/'), s.size, Math.round(s.mtimeMs)]); });
      if (Date.now() - lastSent > 250) { lastSent = Date.now(); e.sender.send('scan-progress', files.length); }
    }
  }
  }
  return files;
});

// Read a whole file. If iCloud has only a placeholder, Windows downloads it first.
ipcMain.handle('read', async (_e, rel) => fsp.readFile(full(rel)));

// Downloads from iCloud. There is one download per file at a time: asking again for a file that's
// already downloading just follows the same download, and moving on to another photo or video
// cancels the one you left, so iCloud isn't kept busy with files you no longer want.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ATTRIB = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'attrib.exe');
const attrib = (args) => new Promise((res) => execFile(ATTRIB, args, { windowsHide: true }, (err, out) => res({ err, out: String(out || '') })));
function readable1(p, size) {
  return (async () => {
    try { const fh = await fsp.open(p, 'r'); try { await fh.read(Buffer.alloc(1), 0, 1, Math.max(0, size - 1)); return true; } finally { await fh.close(); } }
    catch { return false; }
  })();
}
// Whether the file's last byte can be read yet (gives up after 3 seconds rather than waiting on iCloud).
const readable = (p, size) => Promise.race([readable1(p, size), sleep(3000).then(() => false)]);

// Read the file through in 4 MB pieces, reporting progress. Works for files already on this PC, and
// sometimes makes iCloud download one. Gives up if iCloud holds the read open without sending.
function streamRead(job, firstWait) {
  return new Promise((resolve) => {
    let read = 0, last = 0, timer = null, done = false;
    const fin = (r) => { if (done) return; done = true; clearTimeout(timer); job.stream = null; resolve(r); };
    const s = fs.createReadStream(job.p, { highWaterMark: 4 * 1024 * 1024 });
    job.stream = s;
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => { s.destroy(); fin({ error: read ? 'iCloud stopped sending' : 'iCloud didn’t start sending', stalled: true }); }, ms); };
    arm(firstWait);
    s.on('data', (chunk) => {
      read += chunk.length; arm(30000);
      if (Date.now() - last > 200) { last = Date.now(); job.send({ read, size: job.size }); }
    });
    s.on('end', () => fin({ ok: true, size: job.size }));
    s.on('error', (err) => fin({ error: err.message }));
    s.on('close', () => fin({ error: job.cancelled ? 'cancelled' : 'closed' }));
  });
}

// Ask the Windows cloud-files service (the same one File Explorer uses) to download the file, 8 MB at
// a time so there's real progress. Each request waits until that part is here, or says why it can't.
const HYD_CS = `using System;using System.Runtime.InteropServices;using Microsoft.Win32.SafeHandles;
public static class GalHyd{
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFileW(string n,uint a,uint s,IntPtr sa,uint c,uint f,IntPtr t);
 [DllImport("cldapi.dll")] static extern int CfHydratePlaceholder(SafeFileHandle h,long off,long len,int flags,IntPtr ov);
 static string Msg(int hr){var x=Marshal.GetExceptionForHR(hr);return hr.ToString("X8")+" "+(x!=null?x.Message:("0x"+hr.ToString("X8")));}
 public static void Run(string p,long size){
  var h=CreateFileW(p,0x80000000u,7u,IntPtr.Zero,3u,0u,IntPtr.Zero);
  if(h.IsInvalid){Console.Out.WriteLine("ERR 0 "+new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()).Message);return;}
  try{
   long step=8L<<20;var t0=DateTime.UtcNow;
   for(long off=0;off<size;off+=step){
    long len=Math.Min(step,size-off);int hr;
    // iCloud often fetches the whole video before answering; Windows gives up on each request after
    // a minute, so keep asking (iCloud carries on downloading meanwhile), for up to 30 minutes.
    while((hr=CfHydratePlaceholder(h,off,len,0,IntPtr.Zero))==unchecked((int)0x800701AA)&&(DateTime.UtcNow-t0).TotalMinutes<30)
     Console.Out.WriteLine("W "+(long)(DateTime.UtcNow-t0).TotalMilliseconds);
    if(hr!=0){Console.Out.WriteLine("ERR "+Msg(hr));return;}
    Console.Out.WriteLine("P "+(off+len));
   }
   Console.Out.WriteLine("OK");
  }catch(Exception e){Console.Out.WriteLine("ERR 0 "+e.Message);}finally{h.Dispose();}
 }}`;
function cfHydrate(job) {
  return new Promise((resolve) => {
    const ps = "$ErrorActionPreference='Stop';Add-Type -TypeDefinition $env:GAL_CS;[GalHyd]::Run($env:GAL_P,[long]$env:GAL_N)";
    const enc = Buffer.from(ps, 'utf16le').toString('base64');
    let c;
    try { c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true, env: { ...process.env, GAL_CS: HYD_CS, GAL_P: job.p, GAL_N: String(job.size) } }); }
    catch (e) { return resolve({ error: e.message, noAnswer: true }); }
    job.child = c;
    const t0 = Date.now(); let got = 0;
    const tick = setInterval(() => { if (!got) job.send({ read: 0, size: job.size, mode: 'pin', waited: Date.now() - (job.t0 || t0) }); }, 1000);
    c.on('close', () => clearInterval(tick));
    let buf = '', errOut = '', res = null;
    c.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line.startsWith('P ')) { got = 1; } if (line.startsWith('P ')) job.send({ read: Number(line.slice(2)), size: job.size });
        else if (line.startsWith('W ')) job.send({ read: 0, size: job.size, mode: 'pin', waited: Date.now() - (job.t0 || t0) });
        else if (line === 'OK') res = { ok: true, size: job.size };
        else if (line.startsWith('ERR ')) { const m = /^ERR (\S+) (.*)$/.exec(line) || []; res = { code: (m[1] || '0').toUpperCase(), error: (m[2] || line.slice(4)).replace(/\s*\(Exception from HRESULT: 0x[0-9A-F]+\)\.?$/i, '').trim() }; }
      }
    });
    c.stderr.on('data', (d) => { errOut += d; });
    c.on('error', (e) => { res = res || { error: e.message, noAnswer: true }; });
    c.on('close', () => {
      job.child = null;
      if (job.cancelled) return resolve({ error: 'cancelled' });
      resolve(res || { error: errOut.trim().split(/\r?\n/)[0] || 'no answer', noAnswer: true });
    });
  });
}

// Last resort if the request above can't run: mark it "Always keep on this device" and wait.
async function pinWait(job) {
  const a = await attrib(['+P', job.p]);
  if (a.err) return { error: a.err.message };
  const start = Date.now();
  try {
    while (!job.cancelled && Date.now() - start < 15 * 60 * 1000) {
      await sleep(1000);
      if (await readable(job.p, job.size)) return { ok: true, size: job.size };
      job.send({ read: 0, size: job.size, mode: 'pin', waited: Date.now() - start });
    }
    return { error: job.cancelled ? 'cancelled' : 'iCloud didn’t download it within 15 minutes' };
  } finally { await attrib(['-P', job.p]); }
}

// iCloud often refuses or times out for a while ("network unavailable", "not completed before the
// time-out period", "the cloud operation was unsuccessful", "provider not running") and then works.
// Those are retried quietly, waiting a little longer each time, for up to 20 minutes. Meanwhile the
// file is also marked "Always keep on this device" so iCloud keeps working on it in its own queue.
const RETRY = new Set(['80070184', '800701AA', '80070185', '8007016A']);
let busy = null;
async function fetchWithRetries(job) {
  const { p, size } = job, t0 = job.t0 = Date.now();
  let attempt = 0, pinnedHere = false;
  try {
    while (!job.cancelled) {
      attempt++;
      job.send({ read: 0, size, mode: 'pin', waited: Date.now() - t0, attempt });
      const cf = await cfHydrate(job);
      if (cf.ok || job.cancelled) return cf;
      if (await readable(p, size)) return { ok: true, size };
      if (cf.noAnswer) { const r = await pinWait(job); return r.ok ? r : { error: `${r.error} (${cf.error})` }; }
      if (!RETRY.has(cf.code)) return { error: cf.error };
      if (Date.now() - t0 > 20 * 60 * 1000) return { error: `iCloud still couldn’t download it after ${attempt} tries: ${cf.error}` };
      if (!pinnedHere) { pinnedHere = !(await attrib(['+P', p])).err; }
      const wait = Math.min(30000, 3000 * 2 ** (attempt - 1)), w0 = Date.now();
      while (!job.cancelled && Date.now() - w0 < wait) {
        job.send({ read: 0, size, mode: 'retry', attempt, waited: Date.now() - t0 });
        await sleep(1000);
        if (await readable(p, size)) return { ok: true, size };
      }
    }
    return { error: 'cancelled' };
  } finally { if (pinnedHere) await attrib(['-P', p]); }
}

const jobs = new Map();
function startJob(p, size) {
  const job = { p, size, subs: new Map(), cancelled: false, stream: null, child: null };
  job.send = (m) => { for (const [id, wc] of job.subs) { try { if (!wc.isDestroyed()) wc.send('hydrate-progress', { ...m, id }); } catch { } } };
  job.cancel = () => { job.cancelled = true; try { job.stream && job.stream.destroy(); } catch { } try { job.child && job.child.kill(); } catch { } };
  job.promise = (async () => {
    const first = await streamRead(job, process.platform === 'win32' ? 5000 : 20000);
    if (first.ok || job.cancelled || process.platform !== 'win32') return first;
    // One iCloud download at a time, so iCloud isn't asked for several things at once.
    while (busy && busy !== job && !job.cancelled) { job.send({ read: 0, size, mode: 'queue' }); await sleep(500); }
    if (job.cancelled) return { error: 'cancelled' };
    busy = job;
    try { return await fetchWithRetries(job); } finally { if (busy === job) busy = null; }
  })().then((r) => { if (r.ok) job.send({ read: size, size, done: true }); return r; }).finally(() => { if (jobs.get(p) === job) jobs.delete(p); });
  return job;
}
ipcMain.handle('hydrate', async (e, rel, id) => {
  let p, size;
  try { p = full(rel); size = fs.statSync(p).size; } catch (err) { return { error: err.message }; }
  let job = jobs.get(p);
  if (!job || job.cancelled) { job = startJob(p, size); jobs.set(p, job); }
  job.subs.set(id, e.sender);
  try { return await job.promise; } finally { job.subs.delete(id); }
});
// You moved on: stop downloading that file.
ipcMain.handle('hydrate:cancel', (_e, rel) => {
  let p; try { p = full(rel); } catch { return false; }
  const job = jobs.get(p); if (!job) return false;
  job.cancel(); jobs.delete(p); return true;
});
// Older versions kept viewed files pinned; nothing is pinned now, but this still clears any left over.
const pinned = new Set();
ipcMain.handle('release', async (_e, rel) => {
  let p; try { p = full(rel); } catch { return false; }
  if (!pinned.has(p)) return false;
  pinned.delete(p); await attrib(['-P', p]); return true;
});
app.on('before-quit', () => {
  for (const j of jobs.values()) j.cancel();
  for (const p of pinned) { try { require('child_process').execFileSync(ATTRIB, ['-P', p], { windowsHide: true }); } catch { } }
  pinned.clear();
});

// Windows' own thumbnail for a file, from the same thumbnail service File Explorer uses.
// For iCloud files that's the preview iCloud provides, so nothing is downloaded.
// A small PowerShell process does the Windows call; PhotosNext talks to it over stdin/stdout.
const THUMB_PS = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class GalleryThumb {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx; public int cy; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static string Get(string path, int size) {
    IShellItemImageFactory f;
    SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    try {
      IntPtr hb;
      SIZE s = new SIZE(); s.cx = size; s.cy = size;
      int hr = f.GetImage(s, 0x1 | 0x8, out hb);
      if (hr != 0 || hb == IntPtr.Zero) return null;
      try {
        using (Bitmap bmp = Image.FromHbitmap(hb))
        using (MemoryStream ms = new MemoryStream()) { bmp.Save(ms, ImageFormat.Jpeg); return Convert.ToBase64String(ms.ToArray()); }
      } finally { DeleteObject(hb); }
    } finally { Marshal.ReleaseComObject(f); }
  }
}
'@
[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $parts = $line.Split([char]9, 3)
  $r = $null
  $why = 'no thumbnail'
  if ($parts[1] -eq 'A') { try { [Console]::Out.WriteLine($parts[0] + [char]9 + 'AT' + [char]9 + [int][System.IO.File]::GetAttributes($parts[2])) } catch { [Console]::Out.WriteLine($parts[0] + [char]9 + 'ERR' + [char]9 + 'x') }; [Console]::Out.Flush(); continue }
  try { $r = [GalleryThumb]::Get($parts[2], [int]$parts[1]) } catch { $why = $_.Exception.Message -replace '[\r\n\t]', ' ' }
  if ($r) { [Console]::Out.WriteLine($parts[0] + [char]9 + 'OK' + [char]9 + $r) } else { [Console]::Out.WriteLine($parts[0] + [char]9 + 'ERR' + [char]9 + $why) }
  [Console]::Out.Flush()
}
`;
// A small pool of these processes, so several previews are fetched at once. Face scanning gets
// about a quarter of the PC's threads: most go to these preview processes, the rest to the app itself.
const THUMB_PROCS = Math.max(1, Math.min(4, Math.round(os.cpus().length * 0.25) - 2));
let thumbSeq = 0;
const thumbSlots = Array.from({ length: THUMB_PROCS }, () => ({ proc: null, ready: null, starts: 0, buf: '', wait: new Map() }));
function startSlot(sl) {
  if (sl.ready) return sl.ready;
  if (process.platform !== 'win32' || sl.starts >= 3) return Promise.resolve(false);
  sl.starts++;
  sl.ready = new Promise((resolve) => {
    let ready = false;
    const enc = Buffer.from(THUMB_PS, 'utf16le').toString('base64');
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    sl.proc = p;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      sl.buf += d;
      let i;
      while ((i = sl.buf.indexOf('\n')) >= 0) {
        const line = sl.buf.slice(0, i).replace(/\r$/, ''); sl.buf = sl.buf.slice(i + 1);
        if (line === 'READY') { ready = true; resolve(true); continue; }
        const [id, st, b64] = line.split('\t');
        const w = sl.wait.get(id);
        if (w) { sl.wait.delete(id); w(st === 'AT' ? Number(b64) : st === 'OK' && b64 ? Buffer.from(b64, 'base64') : null); }
      }
    });
    p.stderr.on('data', () => { });
    p.stdin.on('error', () => { });
    p.on('error', () => { if (!ready) resolve(false); });
    p.on('exit', () => {
      sl.proc = null; sl.buf = '';
      for (const w of sl.wait.values()) w(null);
      sl.wait.clear();
      if (!ready) resolve(false); else sl.ready = null;
    });
    setTimeout(() => { if (!ready) resolve(false); }, 30000);
  });
  return sl.ready;
}
function windowsAttrs(p) { return windowsThumb(p, 'A', 5000); }
// The helper processes (Windows PowerShell, about 80 MB each) are closed after a minute and a half
// with nothing to do, and started again when the next preview is needed.
let thumbIdle = null;
function thumbsIdleLater() {
  clearTimeout(thumbIdle);
  thumbIdle = setTimeout(() => { for (const sl of thumbSlots) if (sl.proc && !sl.wait.size) { sl.starts = 0; try { sl.proc.kill(); } catch { } } }, 90000);
}
async function windowsThumb(p, size, timeout) {
  thumbsIdleLater();
  // Use the least busy process; start the first one straight away and the rest as they're needed.
  const sl = thumbSlots.reduce((a, b) => (b.wait.size < a.wait.size ? b : a));
  let ok = await startSlot(sl), use = sl;
  if (!ok || !use.proc) { use = thumbSlots.find((x) => x.proc); if (!use) return null; }
  return new Promise((res) => {
    const id = String(++thumbSeq);
    const t = setTimeout(() => { use.wait.delete(id); res(null); }, timeout || 20000);
    use.wait.set(id, (b) => { clearTimeout(t); thumbsIdleLater(); res(b); });
    use.proc.stdin.write(id + '\t' + (size || 440) + '\t' + p + '\n', 'utf8');
  });
}
ipcMain.handle('shellthumb', async (_e, rel, size) => {
  let p; try { p = full(rel); } catch { return null; }
  const s = Math.max(96, Math.min(1600, Number(size) || 440));
  return windowsThumb(p, s);
});
// ---- Face recognition model: downloaded on first use, with the user's say-so ----
let fm = null;
const faceModel = () => (fm ||= Object.assign(new FaceModel({
  dir: path.join(app.getPath('userData'), 'models', 'arcface'),
  legacy: path.join(__dirname, 'models', 'arcface'), // put there by the 1.0–1.1 installers
  fetch: (u, o) => net.fetch(u, o),
}), { onProgress: (st) => { if (win && !win.isDestroyed()) win.webContents.send('facemodel', st); } }));
ipcMain.handle('facemodel:status', () => faceModel().status());
ipcMain.handle('facemodel:get', async () => { try { await faceModel().get(); return { ok: true }; } catch (e) { return { ok: false, error: String(e.message || e) }; } });
// Open a file in its usual app, or show it selected in File Explorer.
ipcMain.handle('shell:open', async (_e, rel) => {
  let p; try { p = full(rel); } catch { return 'This file isn’t in one of your folders.'; }
  const err = await shell.openPath(p);
  return err ? `Windows couldn’t open it: ${err}` : '';
});
ipcMain.handle('shell:show', (_e, rel) => { try { shell.showItemInFolder(full(rel)); return ''; } catch { return 'This file isn’t in one of your folders.'; } });
app.on('will-quit', () => { for (const sl of thumbSlots) if (sl.proc) { try { sl.proc.kill(); } catch { } } });
