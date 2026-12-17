// Streams videos straight from iCloud, the way iCloud.com does in a browser.
//
// Sign-in uses Apple's web sign-in (SRP, so the password itself is never sent), then a two-factor
// code. Only the resulting session is kept, encrypted with Windows' own protection (Electron
// safeStorage); the password is never stored. Everything here is read-only: it looks up videos and
// streams them, and never changes or deletes anything in iCloud.
//
// This follows the open-source pyicloud / icloudpd projects, which talk to the same web service.
// Apple doesn't publish this as an API, so it can change without notice.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const AUTH = 'https://idmsa.apple.com/appleauth/auth';
const HOME = 'https://www.icloud.com';
const SETUP = 'https://setup.icloud.com/setup/ws/1';
const WIDGET_KEY = 'd39ba9916b7251055b22c7f910e2ea796ee65e98b2ddecea8f5dde8d9d1a815d';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3.1 Safari/605.1.15';
const PARAMS = { clientBuildNumber: '2534Project66', clientMasteringNumber: '2534B22' };
const HEADER_DATA = {
  'x-apple-id-account-country': 'account_country', 'x-apple-id-session-id': 'session_id',
  'x-apple-auth-attributes': 'auth_attributes', 'x-apple-session-token': 'session_token',
  'x-apple-twosv-trust-token': 'trust_token', scnt: 'scnt',
};

/* ---------- SRP-6a (RFC 5054 2048-bit group, SHA-256), as Apple's web sign-in uses ---------- */
const N_HEX = 'AC6BDB41324A9A9BF166DE5E1389582FAF72B6651987EE07FC3192943DB56050A37329CBB4A099ED8193E0757767A13DD52312AB4B03310DCD7F48A9DA04FD50E8083969EDB767B0CF6095179A163AB3661A05FBD5FAAAE82918A9962F0B93B855F97993EC975EEAA80D740ADBF4FF747359D041D5C33EA71D281E446B14773BCA97B43A23FB801676BD207A436C6481F1D2B9078717461A5B9D32E688F87748544523B524B0D57D5EA77A2775D2ECFA032CFBDBF52FB3786160279004E57AE6AF874E7303CE53299CCC041C7BC308D82A5698F3A8D0C38271AE35F8E9DBFBB694B5C803D89F7AE435DE236D525F54759B65E372FCD68EF20FA7111F9E4AFF73';
const N = BigInt('0x' + N_HEX), G = 2n, NLEN = 256;
const sha = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const toBuf = (n) => { let h = n.toString(16); if (h.length % 2) h = '0' + h; return n === 0n ? Buffer.alloc(0) : Buffer.from(h, 'hex'); };
const pad = (b) => Buffer.concat([Buffer.alloc(Math.max(0, NLEN - b.length)), b]);
const toBig = (b) => (b.length ? BigInt('0x' + b.toString('hex')) : 0n);
const modpow = (b, e, m) => { let r = 1n; b %= m; if (b < 0n) b += m; while (e > 0n) { if (e & 1n) r = (r * b) % m; e >>= 1n; b = (b * b) % m; } return r; };
const K_SRP = toBig(sha(pad(toBuf(N)), pad(toBuf(G))));
function srpStart(aBytes) {
  const a = toBig(aBytes || crypto.randomBytes(32));
  return { a, A: modpow(G, a, N) };
}
// Apple's password step: PBKDF2-SHA256 over SHA-256(password) (hex for "s2k_fo").
function applePassword(password, salt, iterations, protocol) {
  const h = sha(Buffer.from(password, 'utf8'));
  const digest = protocol === 's2k_fo' ? Buffer.from(h.toString('hex'), 'utf8') : h;
  return crypto.pbkdf2Sync(digest, salt, iterations, 32, 'sha256');
}
function srpProof(st, account, pw, salt, Bbytes) {
  const B = toBig(Bbytes);
  if (B % N === 0n) throw new Error('Apple sent an invalid sign-in challenge');
  const Abuf = toBuf(st.A), Bbuf = toBuf(B);
  const u = toBig(sha(pad(Abuf), pad(Bbuf)));
  if (u === 0n) throw new Error('Apple sent an invalid sign-in challenge');
  const x = toBig(sha(salt, sha(Buffer.from(':'), pw)));
  const v = modpow(G, x, N);
  let base = (B - K_SRP * v) % N; if (base < 0n) base += N;
  const S = modpow(base, st.a + u * x, N);
  const K = sha(toBuf(S));
  const hN = sha(toBuf(N)), hg = sha(pad(toBuf(G)));
  const x1 = Buffer.alloc(32); for (let i = 0; i < 32; i++) x1[i] = hN[i] ^ hg[i];
  const M1 = sha(x1, sha(Buffer.from(account, 'utf8')), salt, Abuf, Bbuf, K);
  const M2 = sha(Abuf, M1, K);
  return { M1, M2, K };
}

/* ---------- a small cookie jar ---------- */
function cookieMatches(c, u) {
  const host = u.hostname;
  if (c.hostOnly ? host !== c.domain : !(host === c.domain || host.endsWith('.' + c.domain))) return false;
  if (!u.pathname.startsWith(c.path || '/')) return false;
  if (c.secure && u.protocol !== 'https:') return false;
  return !(c.expires && c.expires < Date.now());
}
function storeCookie(jar, line, u) {
  const parts = line.split(';').map((s) => s.trim());
  const eq = parts[0].indexOf('=');
  if (eq < 1) return;
  const c = { name: parts[0].slice(0, eq), value: parts[0].slice(eq + 1), domain: u.hostname, hostOnly: true, path: '/', secure: false, expires: 0 };
  for (const a of parts.slice(1)) {
    const i = a.indexOf('='), k = (i < 0 ? a : a.slice(0, i)).toLowerCase(), val = i < 0 ? '' : a.slice(i + 1);
    if (k === 'domain' && val) { c.domain = val.replace(/^\./, '').toLowerCase(); c.hostOnly = false; }
    else if (k === 'path' && val) c.path = val;
    else if (k === 'secure') c.secure = true;
    else if (k === 'max-age') c.expires = Date.now() + Number(val) * 1000;
    else if (k === 'expires' && !c.expires) { const t = Date.parse(val); if (!isNaN(t)) c.expires = t; }
  }
  const i = jar.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path);
  if (i >= 0) jar.splice(i, 1);
  if (!(c.expires && c.expires < Date.now()) && c.value !== '') jar.push(c);
}

class ICloud {
  constructor({ dir, safeStorage }) {
    this.file = path.join(dir, 'icloud-session.bin');
    this.indexFile = path.join(dir, 'icloud-videos.json');
    this.datesFile = path.join(dir, 'icloud-dates.json');
    this.safe = safeStorage;
    this.s = null; // { account, clientId, data, jar, ckUrl, dsid }
    this.pending = null; // sign-in waiting for a code
    this.index = null;
    this.urls = new Map();
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file);
      const txt = this.safe && this.safe.isEncryptionAvailable() ? this.safe.decryptString(raw) : null;
      if (txt) this.s = JSON.parse(txt);
    } catch { this.s = null; }
    try { this.index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); if (this.index.v !== 3) this.index = null; } catch { this.index = null; }
  }
  save() {
    if (!this.s) { try { fs.unlinkSync(this.file); } catch { } return; }
    if (!this.safe || !this.safe.isEncryptionAvailable()) return; // never write it unencrypted
    try { fs.writeFileSync(this.file, this.safe.encryptString(JSON.stringify(this.s))); } catch { }
  }
  status() {
    return { signedIn: !!(this.s && this.s.ckUrl), account: this.s ? this.s.account : '', videos: this.index ? this.index.items.length : 0, indexedAt: this.index ? this.index.at : 0, pending: !!this.pending };
  }

  /* ----- HTTP with the session's cookies and Apple's session headers ----- */
  async req(sess, method, url, { headers = {}, json, body, params } = {}) {
    const u = new URL(url);
    if (params) for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    const h = { 'User-Agent': UA, Origin: HOME, Referer: HOME + '/', ...headers };
    const ck = sess.jar.filter((c) => cookieMatches(c, u)).map((c) => `${c.name}=${c.value}`).join('; ');
    if (ck) h.Cookie = ck;
    if (json !== undefined) { body = JSON.stringify(json); if (!h['Content-Type']) h['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch(u, { method, headers: h, body, redirect: 'manual', signal: AbortSignal.timeout(30000) }); }
    catch (e) { const err = new Error('Couldn’t reach iCloud (' + (e.cause && e.cause.code || e.message) + ')'); err.network = true; throw err; }
    for (const line of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) storeCookie(sess.jar, line, u);
    for (const [hk, key] of Object.entries(HEADER_DATA)) { const v = r.headers.get(hk); if (v) sess.data[key] = v; }
    const text = await r.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { }
    return { status: r.status, data, text, headers: r.headers };
  }
  authHeaders(sess, extra) {
    const h = {
      Accept: 'application/json, text/javascript', 'Content-Type': 'application/json',
      'X-Apple-OAuth-Client-Id': WIDGET_KEY, 'X-Apple-OAuth-Client-Type': 'firstPartyAuth',
      'X-Apple-OAuth-Redirect-URI': HOME, 'X-Apple-OAuth-Require-Grant-Code': 'true',
      'X-Apple-OAuth-Response-Mode': 'web_message', 'X-Apple-OAuth-Response-Type': 'code',
      'X-Apple-OAuth-State': sess.clientId, 'X-Apple-Frame-Id': sess.clientId, 'X-Apple-Widget-Key': WIDGET_KEY,
      'X-Apple-FD-Client-Info': JSON.stringify({ U: UA, L: 'en-US', Z: 'GMT+00:00', V: '1.1', F: '' }),
      Referer: 'https://idmsa.apple.com',
    };
    if (sess.data.scnt) h.scnt = sess.data.scnt;
    if (sess.data.session_id) h['X-Apple-ID-Session-Id'] = sess.data.session_id;
    if (sess.data.auth_attributes) h['X-Apple-Auth-Attributes'] = sess.data.auth_attributes;
    return { ...h, ...(extra || {}) };
  }

  /* ----- sign-in ----- */
  async signIn(account, password) {
    account = String(account || '').trim();
    if (!account || !password) return { error: 'Enter your Apple Account email and password.' };
    const old = this.s && this.s.account === account ? this.s : null;
    const sess = { account, clientId: (old && old.clientId) || crypto.randomUUID().toLowerCase(), data: { trust_token: old && old.data.trust_token }, jar: old ? old.jar.slice() : [] };
    sess.data = Object.fromEntries(Object.entries(sess.data).filter(([, v]) => v));
    const ah = this.authHeaders(sess);
    await this.req(sess, 'GET', `${AUTH}/authorize/signin`, {
      headers: { ...ah, Accept: 'text/html' }, params: {
        frame_id: sess.clientId, skVersion: '7', iframeid: sess.clientId, client_id: WIDGET_KEY, response_type: 'code',
        redirect_uri: HOME, response_mode: 'web_message', state: sess.clientId, authVersion: 'latest',
      },
    });
    const st = srpStart();
    const init = await this.req(sess, 'POST', `${AUTH}/signin/init`, { headers: this.authHeaders(sess), json: { a: toBuf(st.A).toString('base64'), accountName: account, protocols: ['s2k', 's2k_fo'] } });
    if (init.status !== 200 || !init.data || !init.data.salt) return { error: appleError(init, 'Apple didn’t accept the sign-in. Check the email address.') };
    const salt = Buffer.from(init.data.salt, 'base64');
    const pw = applePassword(password, salt, init.data.iteration, init.data.protocol);
    const { M1, M2 } = srpProof(st, account, pw, salt, Buffer.from(init.data.b, 'base64'));
    const done = await this.req(sess, 'POST', `${AUTH}/signin/complete`, {
      headers: this.authHeaders(sess), params: { isRememberMeEnabled: 'true' },
      json: { accountName: account, c: init.data.c, m1: M1.toString('base64'), m2: M2.toString('base64'), rememberMe: true, trustTokens: sess.data.trust_token ? [sess.data.trust_token] : [] },
    });
    if (done.status === 409) {
      // Two-factor code needed. Find out where a code can be sent.
      // Apple now lists the trusted phone numbers in the sign-in page's boot data (HTML), and only
      // sometimes in JSON, so look in both.
      const phones = [];
      const add = (p) => { if (p && (typeof p.id === 'number' || typeof p.id === 'string') && !phones.some((x) => String(x.id) === String(p.id))) phones.push({ id: p.id, number: p.numberWithDialCode || p.obfuscatedNumber || p.lastTwoDigits && '••' + p.lastTwoDigits || '', mode: p.pushMode || 'sms', nonFTEU: typeof p.nonFTEU === 'boolean' ? p.nonFTEU : undefined }); };
      const collect = (o) => {
        if (!o || typeof o !== 'object') return;
        add(o.trustedPhoneNumber); (o.trustedPhoneNumbers || []).forEach(add);
        const v = o.phoneNumberVerification; if (v) { add(v.trustedPhoneNumber); (v.trustedPhoneNumbers || []).forEach(add); }
      };
      const html = await this.req(sess, 'GET', AUTH, { headers: this.authHeaders(sess, { Accept: 'text/html' }) });
      const m = /<script[^>]*class="[^"]*boot_args[^"]*"[^>]*>([\s\S]*?)<\/script>/i.exec(html.text || '');
      let devices = true;
      if (m) { try { const b = JSON.parse(m[1]), d = b.direct || {}, t = d.twoSV || {}; collect(t); collect(t.bridgeInitiateData); collect(d); if (d.hasTrustedDevices === false) devices = false; } catch { } }
      collect(html.data);
      if (!phones.length) { const j = await this.req(sess, 'GET', AUTH, { headers: this.authHeaders(sess, { Accept: 'application/json' }) }); collect(j.data); }
      this.pending = { sess, phones, via: 'device' };
      return { need: 'code', devices, phones: phones.map(({ id, number }) => ({ id, number })) };
    }
    if (done.status === 200 || done.status === 204) return this.finish(sess);
    if (done.status === 401 || done.status === 403) return { error: appleError(done, 'Apple didn’t accept that email and password.') };
    if (done.status === 412) return { error: 'Apple needs you to accept new terms first. Sign in once at icloud.com in a browser, then try again.' };
    return { error: appleError(done, `Apple sign-in failed (${done.status}).`) };
  }
  async sendSms(phoneId) {
    const p = this.pending; if (!p) return { error: 'Start signing in again.' };
    const ph = p.phones.find((x) => String(x.id) === String(phoneId)) || p.phones[0];
    if (!ph) return { error: 'Your account has no trusted phone number for a text message.' };
    const r = await this.req(p.sess, 'PUT', `${AUTH}/verify/phone`, { headers: this.authHeaders(p.sess, { Accept: 'application/json' }), json: { phoneNumber: ph.nonFTEU === undefined ? { id: ph.id } : { id: ph.id, nonFTEU: ph.nonFTEU }, mode: 'sms' } });
    if (r.status >= 400) return { error: appleError(r, 'Apple couldn’t send a text message.') };
    p.via = 'sms'; p.phone = ph;
    return { ok: true, number: ph.number };
  }
  // Ask Apple to show a code on your trusted Apple devices again.
  async resendDevices() {
    const p = this.pending; if (!p) return { error: 'Start signing in again.' };
    const r = await this.req(p.sess, 'PUT', `${AUTH}/verify/trusteddevice`, { headers: this.authHeaders(p.sess, { Accept: 'application/json' }) });
    if (r.status >= 400 && r.status !== 409) return { error: appleError(r, `Apple couldn’t send a code to your devices (${r.status}).`) };
    p.via = 'device';
    return { ok: true };
  }
  async verify(code) {
    const p = this.pending; if (!p) return { error: 'Start signing in again.' };
    code = String(code || '').replace(/\D/g, '');
    if (code.length !== 6) return { error: 'Enter the 6-digit code.' };
    const { sess } = p;
    const r = p.via === 'sms'
      ? await this.req(sess, 'POST', `${AUTH}/verify/phone/securitycode`, { headers: this.authHeaders(sess, { Accept: 'application/json, text/plain' }), json: { phoneNumber: p.phone.nonFTEU === undefined ? { id: p.phone.id } : { id: p.phone.id, nonFTEU: p.phone.nonFTEU }, securityCode: { code }, mode: p.phone.mode || 'sms' } })
      : await this.req(sess, 'POST', `${AUTH}/verify/trusteddevice/securitycode`, { headers: this.authHeaders(sess, { Accept: 'application/json' }), json: { securityCode: { code } } });
    // Apple sometimes answers 409/412 while accepting the code; the body then says it's valid.
    const okBody = r.data && r.data.securityCode && r.data.securityCode.valid === true;
    if (!(r.status < 300 || ((r.status === 409 || r.status === 412) && okBody))) return { error: r.status === 400 || r.status === 401 ? 'That code wasn’t right. Check it and try again.' : appleError(r, `Apple didn’t accept the code (${r.status}).`) };
    await this.req(sess, 'GET', `${AUTH}/2sv/trust`, { headers: this.authHeaders(sess) });
    return this.finish(sess);
  }
  async finish(sess) {
    const r = await this.accountLogin(sess);
    if (r.error) return r;
    this.pending = null; this.s = sess; this.save();
    return { ok: true };
  }
  async accountLogin(sess) {
    if (!sess.data.session_token) return { error: 'Apple didn’t finish signing in. Try again.' };
    const r = await this.req(sess, 'POST', `${SETUP}/accountLogin`, {
      headers: { 'Content-Type': 'application/json' }, params: { ...PARAMS, clientId: sess.clientId },
      json: { accountCountryCode: sess.data.account_country, dsWebAuthToken: sess.data.session_token, extended_login: true, trustToken: sess.data.trust_token || '' },
    });
    if (r.status !== 200 || !r.data) return { error: appleError(r, `iCloud didn’t accept the session (${r.status}).`), expired: true };
    const ws = r.data.webservices || {};
    if (!ws.ckdatabasews || !ws.ckdatabasews.url) {
      if (r.data.hsaChallengeRequired) return { error: 'Apple still wants a two-factor code. Sign in again.', expired: true };
      return { error: 'iCloud.com access to your photos is off. On your iPhone: Settings → your name → iCloud → turn on “Access iCloud Data on the Web”. Advanced Data Protection must be off.' };
    }
    sess.ckUrl = ws.ckdatabasews.url;
    sess.dsid = r.data.dsInfo && r.data.dsInfo.dsid;
    return { ok: true };
  }
  signOut() { this.s = null; this.pending = null; this.urls.clear(); this.save(); try { fs.unlinkSync(this.indexFile); } catch { } try { fs.unlinkSync(this.datesFile); } catch { } this.index = null; }

  /* ----- Photos (CloudKit) ----- */
  // A CloudKit request. db is 'private' (your library, and the Shared Library zone it holds) or
  // 'shared' (shared zones seen from the other side); path is e.g. 'records/query' or 'zones/list'.
  async ck(op, payload, o = {}) {
    const s = this.s; if (!s || !s.ckUrl) { const e = new Error('Not signed in to iCloud'); e.signIn = true; throw e; }
    const p = op.startsWith('zones/') ? op : `${o.internal ? 'internal/' : ''}records/${op}`;
    const r = await this.req(s, 'POST', `${s.ckUrl}/database/1/com.apple.photos.cloud/production/${o.db || 'private'}/${p}`, {
      headers: { 'Content-Type': 'text/plain' }, params: { ...PARAMS, clientId: s.clientId, remapEnums: true, getCurrentSyncToken: true }, body: JSON.stringify(payload),
    });
    if ((r.status === 401 || r.status === 421 || r.status === 403) && !o.retried) {
      const re = await this.accountLogin(s);
      this.save();
      if (re.error) { const e = new Error(re.expired ? 'Your iCloud sign-in has expired. Sign in again.' : re.error); e.signIn = !!re.expired; throw e; }
      return this.ck(op, payload, { ...o, retried: true });
    }
    if (r.status === 503 || r.status === 429) { const e = new Error('iCloud is busy. Try again in a minute.'); e.busy = true; throw e; }
    if (r.status !== 200 || !r.data) throw new Error(appleError(r, `iCloud Photos answered ${r.status}`));
    if (r.data.serverErrorCode) throw new Error(r.data.reason || r.data.serverErrorCode);
    return r.data;
  }
  // Your photos can be in more than one place: your own library ("PrimarySync") and an iCloud Shared
  // Photo Library ("SharedSync-…"), which iCloud for Windows puts in the same folder.
  async zones() {
    const out = [{ db: 'private', zoneID: { zoneName: 'PrimarySync' } }];
    for (const db of ['private', 'shared']) {
      try {
        const r = await this.ck('zones/list', {}, { db });
        for (const z of r.zones || []) {
          const id = z.zoneID || {};
          if (z.deleted || !id.zoneName || id.zoneName === 'PrimarySync' || !/^SharedSync-/.test(id.zoneName)) continue;
          if (out.some((x) => x.zoneID.zoneName === id.zoneName)) continue;
          const zoneID = { zoneName: id.zoneName }; if (id.ownerRecordName) zoneID.ownerRecordName = id.ownerRecordName; if (id.zoneType) zoneID.zoneType = id.zoneType;
          out.push({ db, zoneID });
        }
      } catch (e) { if (e.signIn) throw e; }
    }
    return out;
  }
  // List every video once (the "Videos" album of each library), remembering each one's name and
  // size so it can be matched to the file in your iCloud Photos folder.
  async buildIndex(onProgress) {
    if (this.indexing) return this.indexing;
    this.indexing = (async () => {
      const items = [], seen = new Set(), stats = [], zones = await this.zones();
      let total = 0;
      for (let zi = 0; zi < zones.length; zi++) {
        const Z = zones[zi], before0 = real();
        // How many videos iCloud says this library has, so the listing knows when it's complete.
        let count = 0;
        try {
          const c = await this.ck('query/batch', { batch: [{ resultsLimit: 1, query: { recordType: 'HyperionIndexCountLookup', filterBy: { fieldName: 'indexCountID', comparator: 'IN', fieldValue: { type: 'STRING_LIST', value: ['CPLAssetInSmartAlbumByAssetDate:Video'] } } }, zoneWide: true, zoneID: Z.zoneID }] }, { internal: true, db: Z.db });
          count = Number(c.batch[0].records[0].fields.itemCount.value) || 0;
        } catch (e) { if (e.signIn) throw e; }
        total += count;
        const page = async (dir, offset) => {
          const data = await this.ck('query', {
            query: { recordType: 'CPLAssetAndMasterInSmartAlbumByAssetDate', filterBy: [
              { comparator: 'EQUALS', fieldName: 'direction', fieldValue: { type: 'STRING', value: dir } },
              { comparator: 'EQUALS', fieldName: 'startRank', fieldValue: { type: 'INT64', value: offset } },
              { comparator: 'EQUALS', fieldName: 'smartAlbum', fieldValue: { type: 'STRING', value: 'VIDEO' } }] },
            zoneID: Z.zoneID,
            desiredKeys: ['resOriginalRes', 'resOriginalFileType', 'filenameEnc', 'assetDate', 'masterRef', 'itemType', 'recordName', 'recordType'],
            resultsLimit: 200,
          }, { db: Z.db });
          const recs = data.records || [], masters = new Map(), before = real();
          let assets = 0;
          for (const r of recs) if (r.recordType === 'CPLMaster') masters.set(r.recordName, r);
          for (const r of recs) {
            if (r.recordType !== 'CPLAsset') continue;
            assets++;
            const f = r.fields || {}, mref = f.masterRef && f.masterRef.value && f.masterRef.value.recordName;
            const m = mref && masters.get(mref); if (!m || seen.has(zi + ':' + r.recordName)) continue;
            seen.add(zi + ':' + r.recordName);
            const mf = m.fields || {}, res = mf.resOriginalRes && mf.resOriginalRes.value;
            items.push({ zi, m: m.recordName, a: r.recordName, n: decodeName(mf.filenameEnc && mf.filenameEnc.value), z: res ? res.size : 0, d: f.assetDate ? f.assetDate.value : 0 });
          }
          const added = items.length - before;
          stats.push([zi, dir[0], offset, recs.length, assets, added]); // counts only, to see how Apple pages
          if (onProgress) onProgress(items.length);
          return { assets, added };
        };
        const done = () => count && real() - before0 >= count;
        // Forwards from the start; stop at a short page or when pages stop adding anything new.
        let offset = 0, empty = 0;
        for (let n = 0; n < 600 && !done(); n++) {
          const { assets, added } = await page('ASCENDING', offset);
          if (!added) { if (++empty >= 2) break; } else empty = 0;
          if (assets < 50) break;
          offset += Math.max(assets, 1);
        }
        // If that stopped short of the total, page backwards from the end as well.
        if (count && !done()) {
          offset = count - 1; empty = 0;
          for (let n = 0; n < 600 && !done() && offset >= 0; n++) {
            const { assets, added } = await page('DESCENDING', offset);
            if (!added) { if (++empty >= 2) break; } else empty = 0;
            offset -= Math.max(assets, 1);
          }
        }
      }
      this.index = { v: 3, at: Date.now(), count: total, zones, items, stats };
      try { fs.writeFileSync(this.indexFile, JSON.stringify(this.index)); } catch { }
      return this.index;
    })();
    try { return await this.indexing; } finally { this.indexing = null; }
  }
  // The date every photo and video was taken, as iCloud records it (the date Photos on iPhone sorts
  // by), with each one's name and size, from your library and any Shared Library. Listing ~70,000
  // items takes a few hundred requests, so it's kept and only redone when asked or when it's old.
  // Recorded dates for every photo and video in iCloud. With newOnly, only the newest are fetched,
  // stopping once a page holds nothing new, and added to the saved list; otherwise the whole list.
  async buildDateIndex(onProgress, { newOnly = false } = {}) {
    if (this.dating) return this.dating;
    const saved = newOnly ? this.loadDates() : null;
    if (newOnly && (!saved || saved.v !== 4)) newOnly = false; // older saved lists lack record IDs or Live Photo videos
    this.dating = (async () => {
      const zones = await this.zones(), items = newOnly ? saved.items.slice() : [], seen = new Set(newOnly ? saved.items.map((x) => x[3]) : []);
      const real = () => items.reduce((n, x) => n + (x[4] === 'L' ? 0 : 1), 0); // Live Photo videos aren't counted by iCloud
      let total = 0;
      for (let zi = 0; zi < zones.length; zi++) {
        const Z = zones[zi], before0 = real();
        let count = 0;
        try {
          const c = await this.ck('query/batch', { batch: [{ resultsLimit: 1, query: { recordType: 'HyperionIndexCountLookup', filterBy: { fieldName: 'indexCountID', comparator: 'IN', fieldValue: { type: 'STRING_LIST', value: ['CPLAssetByAssetDateWithoutHiddenOrDeleted'] } } }, zoneWide: true, zoneID: Z.zoneID }] }, { internal: true, db: Z.db });
          count = Number(c.batch[0].records[0].fields.itemCount.value) || 0;
        } catch (e) { if (e.signIn) throw e; }
        total += count;
        const page = async (dir, offset) => {
          let data;
          for (let tries = 0; ; tries++) {
            try {
              data = await this.ck('query', {
                query: { recordType: 'CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted', filterBy: [
                  { comparator: 'EQUALS', fieldName: 'direction', fieldValue: { type: 'STRING', value: dir } },
                  { comparator: 'EQUALS', fieldName: 'startRank', fieldValue: { type: 'INT64', value: offset } }] },
                zoneID: Z.zoneID,
                desiredKeys: ['filenameEnc', 'resOriginalRes', 'resOriginalVidComplRes', 'assetDate', 'masterRef', 'recordName', 'recordType'],
                resultsLimit: 200,
              }, { db: Z.db });
              break;
            } catch (e) { if (e.signIn || tries >= 3) throw e; await new Promise((r) => setTimeout(r, 2000 * (tries + 1))); } // iCloud busy: wait, try again
          }
          const recs = data.records || [], masters = new Map(), before = real();
          let assets = 0;
          for (const r of recs) if (r.recordType === 'CPLMaster') masters.set(r.recordName, r);
          for (const r of recs) {
            if (r.recordType !== 'CPLAsset') continue;
            assets++;
            const f = r.fields || {}, mref = f.masterRef && f.masterRef.value && f.masterRef.value.recordName;
            const m = mref && masters.get(mref);
            const id = (Z.zoneID.zoneName || zi) + ':' + r.recordName;
            if (!m || seen.has(id) || !f.assetDate) continue;
            seen.add(id);
            const mf = m.fields || {}, res = mf.resOriginalRes && mf.resOriginalRes.value;
            const name = decodeName(mf.filenameEnc && mf.filenameEnc.value);
            items.push([name, res ? res.size : 0, f.assetDate.value, id]);
            // A Live Photo's video isn't an item of its own in iCloud: it's stored with the photo.
            // iCloud for Windows saves it beside the photo as <name>.MOV, so list it under that name
            // with its own size and the photo's date, marked 'L' so it can be paired with the photo.
            // Also kept: where the video is in iCloud (record and zone), and which photo it belongs
            // to (name and size), so PhotosNext can stream it when the photo is opened.
            const vc = mf.resOriginalVidComplRes && mf.resOriginalVidComplRes.value;
            if (vc && vc.size && name) items.push([name.replace(/\.[^.]+$/, '') + '.MOV', vc.size, f.assetDate.value, id + ':v', 'L', m.recordName, zi, name, res ? res.size : 0]);
          }
          if (onProgress) onProgress(real(), total);
          return { assets, added: real() - before };
        };
        if (newOnly) { // newest first, until a page brings nothing new
          let offset = count - 1;
          for (let n = 0; n < 50 && offset >= 0; n++) {
            const { assets, added } = await page('DESCENDING', offset);
            if (!added || assets < 1) break;
            offset -= Math.max(assets, 1);
          }
          continue;
        }
        const done = () => count && real() - before0 >= count;
        let offset = 0, empty = 0;
        for (let n = 0; n < 5000 && !done(); n++) {
          const { assets, added } = await page('ASCENDING', offset);
          if (!added) { if (++empty >= 2) break; } else empty = 0;
          if (assets < 50) break;
          offset += Math.max(assets, 1);
        }
        if (count && !done()) {
          offset = count - 1; empty = 0;
          for (let n = 0; n < 5000 && !done() && offset >= 0; n++) {
            const { assets, added } = await page('DESCENDING', offset);
            if (!added) { if (++empty >= 2) break; } else empty = 0;
            offset -= Math.max(assets, 1);
          }
        }
      }
      const out = { v: 4, at: Date.now(), count: total, items, zones: zones.map((z) => ({ db: z.db, zoneID: z.zoneID })) };
      try { fs.writeFileSync(this.datesFile, JSON.stringify(out)); } catch { }
      return out;
    })();
    try { return await this.dating; } finally { this.dating = null; }
  }
  // Where a Live Photo's video is, from the saved date list: [record, zone index, name].
  liveHit(m, zi, name) {
    const d = this.loadDates(), Z = d && d.zones && d.zones[zi];
    return Z ? { m, Z, n: name, live: true } : null;
  }
  loadDates() { try { const d = JSON.parse(fs.readFileSync(this.datesFile, 'utf8')); return d.v >= 1 && d.v <= 4 ? d : null; } catch { return null; } }

  // Which iCloud video is this file? iCloud for Windows names each file after the original, adding
  // " (1)" etc. when two share a name, so match on the name and settle any tie by exact size, then
  // fall back to size alone, then to a date in the name.
  match(rel, size) {
    if (!this.index) return null;
    const base = path.basename(rel).toLowerCase();
    const plain = base.replace(/\s*\(\d+\)(?=\.[^.]+$)/, '');
    const items = this.index.items;
    const byName = items.filter((i) => i.n && (i.n.toLowerCase() === base || i.n.toLowerCase() === plain));
    if (size) { const both = byName.find((i) => i.z === size); if (both) return both; }
    if (byName.length === 1) return byName[0];
    if (size) { const bySize = items.filter((i) => i.z === size); if (bySize.length === 1 || (bySize.length && !byName.length)) return bySize[0]; }
    if (byName.length) return byName[0];
    const nm = /^(\d{8})_(\d{9})/.exec(base);
    if (nm) {
      const [d, x] = [nm[1], nm[2]];
      const t = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +x.slice(0, 2), +x.slice(2, 4), +x.slice(4, 6), +x.slice(6, 9));
      const exact = items.find((i) => Math.abs(i.d - t) < 1000); if (exact) return exact;
    }
    return null;
  }
  async findVideo(rel, size) {
    let hit = this.match(rel, size);
    // Not in the list yet (a new video, or the list is old): list again, at most every 10 minutes.
    if (!hit && (!this.index || Date.now() - this.index.at > 10 * 60 * 1000)) { await this.buildIndex(); hit = this.match(rel, size); }
    return hit;
  }
  // A fresh download link for the original video (links expire, so they're fetched when needed).
  async videoUrl(hit) {
    // hit.live: the video part of a Live Photo, stored with the photo (field resOriginalVidComplRes).
    const field = hit.live ? 'resOriginalVidComplRes' : 'resOriginalRes', ck = hit.m + (hit.live ? ':v' : '');
    const c = this.urls.get(ck);
    if (c && Date.now() - c.at < 20 * 60 * 1000) return c;
    let v = null;
    const Z = hit.Z || (this.index && this.index.zones && this.index.zones[hit.zi || 0]) || { db: 'private', zoneID: { zoneName: 'PrimarySync' } };
    try {
      const data = await this.ck('lookup', { records: [{ recordName: hit.m }], zoneID: Z.zoneID, desiredKeys: [field, 'resOriginalFileType', 'filenameEnc'] }, { db: Z.db });
      const r = (data.records || []).find((x) => x.recordName === hit.m);
      v = r && r.fields && r.fields[field] && r.fields[field].value;
    } catch (e) { if (e.signIn || !hit.a) throw e; }
    if ((!v || !v.downloadURL) && hit.a) {
      // Otherwise ask for this one video the way the album listing does.
      const data = await this.ck('query', {
        query: { recordType: 'CPLAssetAndMasterInSmartAlbumByAssetDate', filterBy: [
          { comparator: 'EQUALS', fieldName: 'direction', fieldValue: { type: 'STRING', value: 'ASCENDING' } },
          { comparator: 'EQUALS', fieldName: 'startRank', fieldValue: { type: 'INT64', value: 0 } },
          { comparator: 'EQUALS', fieldName: 'smartAlbum', fieldValue: { type: 'STRING', value: 'VIDEO' } },
          { comparator: 'EQUALS', fieldName: 'recordName', fieldValue: { type: 'STRING', value: hit.a } }] },
        zoneID: Z.zoneID, desiredKeys: ['resOriginalRes', 'resOriginalFileType', 'masterRef'], resultsLimit: 2,
      }, { db: Z.db });
      const r = (data.records || []).find((x) => x.recordName === hit.m || x.recordType === 'CPLMaster');
      v = r && r.fields && r.fields.resOriginalRes && r.fields.resOriginalRes.value;
    }
    if (!v || !v.downloadURL) throw new Error('iCloud didn’t give a link for this video');
    const url = v.downloadURL.replace('${f}', encodeURIComponent(hit.n || 'video.mov'));
    const out = { url, size: v.size, at: Date.now() };
    this.urls.set(ck, out);
    return out;
  }
  // Pass the video player's byte-range requests through to Apple's servers.
  async stream(hit, range) {
    const v = await this.videoUrl(hit);
    const h = { 'User-Agent': UA, Origin: HOME, Referer: HOME + '/' };
    if (range) h.Range = range;
    let r = await fetch(v.url, { headers: h });
    if (r.status === 403 || r.status === 410) { this.urls.delete(hit.m + (hit.live ? ':v' : '')); const v2 = await this.videoUrl(hit); r = await fetch(v2.url, { headers: h }); }
    return r;
  }
}
// File names come base64-wrapped, or occasionally as plain text.
function decodeName(v) {
  if (typeof v !== 'string' || !v) return '';
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(v) && v.length % 4 === 0) {
    const b = Buffer.from(v, 'base64');
    const t = b.toString('utf8');
    if (!t.includes('\uFFFD') && !/[\x00-\x1f]/.test(t)) return t;
  }
  return v;
}
function appleError(r, fallback) {
  const d = r && r.data;
  const msg = d && ((d.serviceErrors && d.serviceErrors[0] && d.serviceErrors[0].message) || d.error || d.reason);
  return msg ? String(msg) : fallback;
}

module.exports = { ICloud, _srp: { srpStart, srpProof, applePassword, toBuf, K_SRP } };
