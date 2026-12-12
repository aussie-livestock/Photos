// OneDrive (personal Microsoft accounts) and Google Drive: recorded dates and video streaming.
// Both work the same way for Gallery: after you sign in, Gallery lists the photos and videos under
// the folder you added (names, sizes, recorded dates) so it can sort them without downloading
// anything, and it can stream a video that's only in the cloud. Read-only: nothing in OneDrive or
// Google Drive is ever changed.
'use strict';
const fs = require('fs');
const path = require('path');
const { OAuthSession } = require('./oauth');

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const norm = (p) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();

class Provider {
  constructor(name, dir, kind) { this.name = name; this.kind = kind; this.dir = dir; this.links = new Map(); }
  listFile(srcId) { return path.join(this.dir, `${this.kind}-list-${srcId}.json`); }
  status() { return { configured: this.auth.configured(), signedIn: this.auth.signedIn(), account: (this.auth.t && this.auth.t.account) || '' }; }
  async signIn() {
    const r = await this.auth.signIn();
    if (r.ok) { try { this.auth.t.account = await this.accountName(); this.auth.save(); } catch { } }
    return r;
  }
  signOut() {
    this.auth.signOut(); this.links.clear();
    try { for (const f of fs.readdirSync(this.dir)) if (f.startsWith(`${this.kind}-list-`)) fs.unlinkSync(path.join(this.dir, f)); } catch { }
  }
  loadList(srcId) { try { const d = JSON.parse(fs.readFileSync(this.listFile(srcId), 'utf8')); return d.v === 1 ? d : null; } catch { return null; } }
  saveList(srcId, d) { try { fs.writeFileSync(this.listFile(srcId), JSON.stringify(d)); } catch { } }
  // The folder's media list: [[path below the folder (lower case), size, recorded ms or 0, id]]
  async dates(srcId, cloudPath, maxAge, onProgress) {
    let d = this.loadList(srcId);
    if (!d || d.path !== norm(cloudPath) || Date.now() - d.at > maxAge) {
      try { d = { v: 1, at: Date.now(), path: norm(cloudPath), items: await this.list(cloudPath, onProgress) }; this.saveList(srcId, d); }
      catch (e) { if (!d || e.signIn) throw e; }
    }
    return d;
  }
  // A video's id from the saved list, or none.
  find(srcId, rel, size) {
    const d = this.loadList(srcId); if (!d) return null;
    const k = norm(rel);
    const hit = d.items.find((x) => x[0] === k && (!size || !x[1] || x[1] === size)) || d.items.find((x) => x[0] === k);
    return hit ? hit[3] : null;
  }
}

/* ---------------- OneDrive (Microsoft Graph, personal accounts) ---------------- */
class OneDrive extends Provider {
  constructor({ dir, safeStorage, clientId, open, endpoints }) {
    super('OneDrive', dir, 'onedrive');
    const ep = endpoints || {};
    this.graph = ep.graph || 'https://graph.microsoft.com/v1.0';
    const login = ep.login || 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
    this.auth = new OAuthSession({
      name: 'OneDrive', file: path.join(dir, 'onedrive-session.bin'), safeStorage, clientId, open,
      authorizeUrl: `${login}/authorize`, tokenUrl: `${login}/token`, host: 'localhost',
      scope: 'Files.Read User.Read offline_access', extraAuth: { prompt: 'select_account' },
    });
  }
  async accountName() { const me = await this.auth.json(`${this.graph}/me?$select=displayName,userPrincipalName,mail`); return me.userPrincipalName || me.mail || me.displayName || ''; }
  // Everything under the folder, using OneDrive's change list (one request per ~200 items).
  async list(cloudPath, onProgress) {
    const base = norm(cloudPath);
    const start = base ? `${this.graph}/me/drive/root:/${enc(cloudPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))}:/delta` : `${this.graph}/me/drive/root/delta`;
    let url = `${start}?$select=id,name,size,file,folder,photo,video,fileSystemInfo,parentReference,deleted`;
    const items = [];
    for (let n = 0; url && n < 5000; n++) {
      const j = await this.auth.json(url);
      for (const it of j.value || []) {
        if (it.deleted || !it.file || !/^(image|video)\//.test(it.file.mimeType || '')) continue;
        const parent = decodeURIComponent(((it.parentReference && it.parentReference.path) || '').replace(/^\/drive\/root:?/, ''));
        let full = norm(`${parent}/${it.name}`);
        if (base) { if (!full.startsWith(base + '/')) continue; full = full.slice(base.length + 1); }
        const taken = it.photo && it.photo.takenDateTime ? Date.parse(it.photo.takenDateTime) : 0;
        items.push([full, it.size || 0, isFinite(taken) ? taken : 0, it.id]);
      }
      if (onProgress) onProgress(items.length);
      url = j['@odata.nextLink'] || null;
    }
    return items;
  }
  // A short-lived direct link to the file (no sign-in needed to use it), which allows byte ranges.
  async link(id) {
    const c = this.links.get(id); if (c && Date.now() - c.at < 30 * 60 * 1000) return c.url;
    const j = await this.auth.json(`${this.graph}/me/drive/items/${encodeURIComponent(id)}?$select=id,@microsoft.graph.downloadUrl`);
    const url = j['@microsoft.graph.downloadUrl'];
    if (!url) throw new Error('OneDrive didn’t give a link for this video');
    this.links.set(id, { url, at: Date.now() });
    return url;
  }
  async stream(id, range) {
    const h = range ? { Range: range } : {};
    let r = await fetch(await this.link(id), { headers: h });
    if (r.status === 401 || r.status === 403 || r.status === 410) { this.links.delete(id); r = await fetch(await this.link(id), { headers: h }); }
    return r;
  }
}

/* ---------------- Google Drive (Drive API v3) ---------------- */
// Google's photo time ("2019:05:06 07:08:09") is the camera's local time, like EXIF.
function exifTime(s) {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return 0;
  const t = +new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return isFinite(t) && t > Date.UTC(1990, 0, 1) ? t : 0;
}
class GoogleDrive extends Provider {
  constructor({ dir, safeStorage, clientId, clientSecret, open, endpoints }) {
    super('Google Drive', dir, 'gdrive');
    const ep = endpoints || {};
    this.api = ep.drive || 'https://www.googleapis.com/drive/v3';
    this.auth = new OAuthSession({
      name: 'Google Drive', file: path.join(dir, 'gdrive-session.bin'), safeStorage, clientId, clientSecret, open,
      authorizeUrl: ep.auth || 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: ep.token || 'https://oauth2.googleapis.com/token',
      host: '127.0.0.1', scope: 'https://www.googleapis.com/auth/drive.readonly', extraAuth: { access_type: 'offline', prompt: 'consent' },
    });
  }
  async accountName() { const j = await this.auth.json(`${this.api}/about?fields=user(displayName,emailAddress)`); return (j.user && (j.user.emailAddress || j.user.displayName)) || ''; }
  async all(q, fields, onPage) {
    const out = [];
    let token = '';
    for (let n = 0; n < 2000; n++) {
      const u = new URL(`${this.api}/files`);
      u.searchParams.set('q', q); u.searchParams.set('fields', `nextPageToken,files(${fields})`);
      u.searchParams.set('pageSize', '1000'); u.searchParams.set('spaces', 'drive'); u.searchParams.set('corpora', 'user');
      if (token) u.searchParams.set('pageToken', token);
      const j = await this.auth.json(u.toString());
      out.push(...(j.files || []));
      if (onPage) onPage(out.length);
      token = j.nextPageToken; if (!token) break;
    }
    return out;
  }
  // Every photo and video in My Drive, placed by its folder path, keeping those under the folder.
  async list(cloudPath, onProgress) {
    const base = norm(cloudPath);
    const root = (await this.auth.json(`${this.api}/files/root?fields=id`)).id;
    const folders = new Map();
    for (const f of await this.all("mimeType='application/vnd.google-apps.folder' and trashed=false", 'id,name,parents')) folders.set(f.id, f);
    const pathOf = (id) => { const parts = []; for (let i = 0; id && id !== root && i < 100; i++) { const f = folders.get(id); if (!f) return null; parts.unshift(f.name); id = f.parents && f.parents[0]; } return id === root ? parts.join('/') : null; };
    const items = [];
    const files = await this.all("trashed=false and (mimeType contains 'image/' or mimeType contains 'video/')", 'id,name,size,mimeType,parents,imageMediaMetadata(time),videoMediaMetadata(durationMillis)', (n) => onProgress && onProgress(n));
    for (const f of files) {
      const dirp = f.parents && f.parents[0] ? pathOf(f.parents[0]) : null;
      if (dirp == null) continue;
      let full = norm(dirp ? `${dirp}/${f.name}` : f.name);
      if (base) { if (!full.startsWith(base + '/')) continue; full = full.slice(base.length + 1); }
      items.push([full, Number(f.size) || 0, exifTime(f.imageMediaMetadata && f.imageMediaMetadata.time), f.id]);
    }
    return items;
  }
  async stream(id, range) {
    const h = range ? { Range: range } : {};
    return this.auth.api(`${this.api}/files/${encodeURIComponent(id)}?alt=media&acknowledgeAbuse=false`, { headers: h, signal: null });
  }
}
module.exports = { OneDrive, GoogleDrive, norm, exifTime };
