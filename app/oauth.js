// Sign-in for OneDrive: the standard "app on your PC" OAuth flow.
// PhotosNext opens the provider's own sign-in page in your web browser; after you approve, the browser
// returns to a one-off address on this PC (http://127.0.0.1 or http://localhost with a random port)
// that PhotosNext listens on for that moment only. PKCE protects the exchange. PhotosNext never sees your
// password. Only the resulting tokens are kept, encrypted by Windows (Electron safeStorage).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');

const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class OAuthSession {
  // o: { name, file, safeStorage, authorizeUrl, tokenUrl, clientId, clientSecret, scope, host, extraAuth, open }
  constructor(o) {
    this.o = o; this.t = null; this.pending = null;
    try {
      const raw = fs.readFileSync(o.file);
      if (o.safeStorage && o.safeStorage.isEncryptionAvailable()) this.t = JSON.parse(o.safeStorage.decryptString(raw));
    } catch { this.t = null; }
  }
  configured() { return !!this.o.clientId; }
  signedIn() { return !!(this.t && this.t.refresh_token); }
  save() {
    if (!this.t) { try { fs.unlinkSync(this.o.file); } catch { } return; }
    if (!this.o.safeStorage || !this.o.safeStorage.isEncryptionAvailable()) return; // never write it unencrypted
    try { fs.writeFileSync(this.o.file, this.o.safeStorage.encryptString(JSON.stringify(this.t))); } catch { }
  }
  signOut() { this.t = null; this.save(); }
  cancel() { if (this.pending) this.pending.cancel(); }

  // Opens the browser and waits (up to 5 minutes) for you to finish signing in.
  signIn() {
    if (!this.configured()) return Promise.resolve({ error: `${this.o.name} sign-in isn’t set up in this copy of PhotosNext.` });
    if (this.pending) this.pending.cancel();
    return new Promise((resolve) => {
      const verifier = b64url(crypto.randomBytes(48));
      const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
      const state = b64url(crypto.randomBytes(16));
      let done = false, timer = null, srv6 = null;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); for (const x of [srv, srv6]) { try { if (x) { x.close(); setTimeout(() => x.closeAllConnections && x.closeAllConnections(), 1000); } } catch { } } this.pending = null; resolve(r); };
      const page = (title, msg) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;background:#131313;color:#eee;display:grid;place-items:center;height:90vh"><div style="max-width:420px;text-align:center"><h2>${title}</h2><p>${msg}</p></div>`;
      const srv = http.createServer(async (req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
        const err = u.searchParams.get('error');
        if (err || u.searchParams.get('state') !== state || !u.searchParams.get('code')) {
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
          res.end(page('Sign-in didn’t finish', 'You can close this tab and try again from PhotosNext.'));
          return finish({ error: err === 'access_denied' ? 'Sign-in was cancelled.' : (u.searchParams.get('error_description') || err || 'Sign-in didn’t finish.') });
        }
        try {
          await this.exchange({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: redirect, code_verifier: verifier });
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(page('Signed in to PhotosNext', 'You can close this tab and go back to PhotosNext.'));
          finish({ ok: true });
        } catch (e) {
          res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
          res.end(page('Sign-in didn’t finish', 'You can close this tab and try again from PhotosNext.'));
          finish({ error: String(e.message || e) });
        }
      });
      let redirect = '';
      // Listen on this PC only (IPv4 and IPv6 loopback, since "localhost" can resolve to either).
      srv.listen(0, '127.0.0.1', () => {
        srv6 = http.createServer(srv.listeners('request')[0]);
        srv6.on('error', () => { });
        srv6.listen(srv.address().port, '::1');
        redirect = `http://${this.o.host || '127.0.0.1'}:${srv.address().port}`;
        const q = new URLSearchParams({ client_id: this.o.clientId, response_type: 'code', redirect_uri: redirect, scope: this.o.scope, state, code_challenge: challenge, code_challenge_method: 'S256', ...(this.o.extraAuth || {}) });
        Promise.resolve(this.o.open(`${this.o.authorizeUrl}?${q}`)).catch((e) => finish({ error: 'Couldn’t open your web browser: ' + e.message }));
      });
      timer = setTimeout(() => finish({ error: 'Sign-in timed out. Try again.' }), 5 * 60 * 1000);
      this.pending = { cancel: () => finish({ error: 'cancelled' }) };
    });
  }
  async exchange(params) {
    const body = new URLSearchParams({ client_id: this.o.clientId, ...(this.o.clientSecret ? { client_secret: this.o.clientSecret } : {}), ...params });
    if (params.grant_type === 'refresh_token' && this.o.scope) body.set('scope', this.o.scope);
    const r = await fetch(this.o.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      const e = new Error(j.error_description || j.error || `${this.o.name} answered ${r.status}`);
      if (j.error === 'invalid_grant') e.signIn = true;
      throw e;
    }
    this.t = { ...(this.t || {}), access_token: j.access_token, refresh_token: j.refresh_token || (this.t && this.t.refresh_token), exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
    this.save();
  }
  // A valid access token, refreshed when needed.
  async token() {
    if (!this.signedIn()) { const e = new Error(`Not signed in to ${this.o.name}`); e.signIn = true; throw e; }
    if (!this.t.access_token || Date.now() > this.t.exp) {
      try { await this.exchange({ grant_type: 'refresh_token', refresh_token: this.t.refresh_token }); }
      catch (e) { if (e.signIn) { this.t = null; this.save(); e.message = `Your ${this.o.name} sign-in has expired. Sign in again.`; } throw e; }
    }
    return this.t.access_token;
  }
  // An API request with the access token; retries once after a refresh if the token was rejected.
  async api(url, opts = {}, retried) {
    const tok = await this.token();
    const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${tok}` }, signal: opts.signal === null ? undefined : (opts.signal || AbortSignal.timeout(60000)) }); // null: no time limit (streaming)
    if (r.status === 401 && !retried) { this.t.exp = 0; return this.api(url, opts, true); }
    return r;
  }
  async json(url, opts) {
    for (let tries = 0; ; tries++) {
      const r = await this.api(url, opts);
      if ((r.status === 429 || r.status >= 500) && tries < 4) { const wait = Number(r.headers.get('retry-after')) * 1000 || 2000 * (tries + 1); await new Promise((s) => setTimeout(s, Math.min(wait, 30000))); continue; }
      const j = await r.json().catch(() => null);
      if (!r.ok) { const e = new Error((j && j.error && (j.error.message || j.error)) || `${this.o.name} answered ${r.status}`); if (r.status === 401 || r.status === 403) e.signIn = r.status === 401; throw e; }
      return j;
    }
  }
}
module.exports = { OAuthSession };
