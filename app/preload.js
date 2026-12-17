// Exposes a small, fixed set of library actions to the page. No general file or Node access.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map();
ipcRenderer.on('hydrate-progress', (_e, m) => { const f = listeners.get(m.id); if (f) f(m); });
ipcRenderer.on('cloud-dates', (_e, k, n) => { const f = listeners.get('cloud-dates'); if (f) f(k, n); });
ipcRenderer.on('icloud-dates', (_e, n, t) => { const f = listeners.get('icloud-dates'); if (f) f(n, t); });
ipcRenderer.on('icloud-index', (_e, n) => { const f = listeners.get('icloud-index'); if (f) f(n); });
ipcRenderer.on('facemodel', (_e, st) => { const f = listeners.get('facemodel'); if (f) f(st); });
ipcRenderer.on('scan-progress', (_e, n) => { const f = listeners.get('scan'); if (f) f(n); });
const newId = () => Math.random().toString(36).slice(2);

contextBridge.exposeInMainWorld('galleryHost', {
  getRoot: () => ipcRenderer.invoke('root:get'),
  pickRoot: () => ipcRenderer.invoke('root:pick'),
  scan: (onProgress) => {
    if (onProgress) listeners.set('scan', onProgress);
    return ipcRenderer.invoke('scan').finally(() => listeners.delete('scan'));
  },
  read: (rel) => ipcRenderer.invoke('read', rel),
  hydrate: (rel, onProgress, keep) => {
    const id = newId();
    if (onProgress) listeners.set(id, onProgress);
    return ipcRenderer.invoke('hydrate', rel, id, !!keep).finally(() => listeners.delete(id));
  },
  release: (rel) => ipcRenderer.invoke('release', rel),
  cancelHydrate: (rel) => ipcRenderer.invoke('hydrate:cancel', rel),
  isLocal: (rel) => ipcRenderer.invoke('islocal', rel),
  faceModel: {
    status: () => ipcRenderer.invoke('facemodel:status'),
    get: () => ipcRenderer.invoke('facemodel:get'),
    onProgress: (f) => { if (f) listeners.set('facemodel', f); else listeners.delete('facemodel'); },
  },
  sources: () => ipcRenderer.invoke('sources:get'),
  addSource: (p) => ipcRenderer.invoke('sources:add', p || ''),
  removeSource: (id) => ipcRenderer.invoke('sources:remove', id),
  cloud: {
    status: () => ipcRenderer.invoke('cloud:status'),
    signIn: (k) => ipcRenderer.invoke('cloud:signin', k),
    cancel: (k) => ipcRenderer.invoke('cloud:cancel', k),
    signOut: (k) => ipcRenderer.invoke('cloud:signout', k),
    dates: (id, maxAge) => ipcRenderer.invoke('cloud:dates', id, maxAge),
    onDates: (f) => { listeners.set('cloud-dates', f); },
  },
  videoDate: (rel) => ipcRenderer.invoke('videodate', rel),
  readHead: (rel, n) => ipcRenderer.invoke('readhead', rel, n),
  icloud: {
    status: () => ipcRenderer.invoke('icloud:status'),
    signIn: (account, password) => ipcRenderer.invoke('icloud:signin', account, password),
    sendSms: (id) => ipcRenderer.invoke('icloud:sms', id),
    resend: () => ipcRenderer.invoke('icloud:resend'),
    code: (code) => ipcRenderer.invoke('icloud:code', code),
    signOut: () => ipcRenderer.invoke('icloud:signout'),
    index: () => ipcRenderer.invoke('icloud:index'),
    video: (rel, size) => ipcRenderer.invoke('icloud:video', rel, size),
    onIndex: (f) => { listeners.set('icloud-index', f); },
    dates: (mode) => ipcRenderer.invoke('icloud:dates', mode),
    live: (m, zi, name) => ipcRenderer.invoke('icloud:live', m, zi, name),
    onDates: (f) => { listeners.set('icloud-dates', f); },
  },
  shellThumb: (rel, size) => ipcRenderer.invoke('shellthumb', rel, size),
  openPath: (rel) => ipcRenderer.invoke('shell:open', rel),
  showInFolder: (rel) => ipcRenderer.invoke('shell:show', rel),
});
