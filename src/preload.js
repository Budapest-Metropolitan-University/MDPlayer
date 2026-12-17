const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = new Set([
  'settings:get', 'settings:set', 'startup:files', 'dialog:open', 'fs:expand', 'fs:read', 'fs:fileUrl', 'fs:exists',
  'media:resolve', 'media:probe', 'media:convert', 'media:cached', 'media:cancel', 'screens:list',
  'win:present', 'win:leave', 'win:toggleFullscreen', 'web:open'
]);
const EVENTS = new Set(['convert:progress', 'files:open', 'win:fullscreen']);

contextBridge.exposeInMainWorld('mdplayer', {
  invoke: (ch, ...args) => CHANNELS.has(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('tiltott csatorna')),
  on: (ch, fn) => { if (EVENTS.has(ch)) ipcRenderer.on(ch, (e, d) => fn(d)); },
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  platform: process.platform
});
