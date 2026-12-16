/* DJ Studio PC – the same window.AndroidBridge the Android app provides, backed by the Electron main
 * process, so the shared web app runs unchanged. Calls are synchronous like on Android. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (fn, a, b) => ipcRenderer.sendSync('dj:sync', fn, a, b);

contextBridge.exposeInMainWorld('AndroidBridge', {
  version: () => call('version'),
  sdk: () => call('sdk'),
  device: () => call('device'),
  midiSupported: () => call('midiSupported'),
  hasProxy: () => call('hasProxy'),
  setActive: (active, text) => call('setActive', !!active, String(text || '')),
  prepareRecording: () => call('prepareRecording'),
  beginFile: (name) => call('beginFile', String(name)),
  beginAudio: (name, mime) => call('beginAudio', String(name), String(mime || '')),
  appendChunk: (b64) => call('appendChunk', String(b64)),
  endFile: () => call('endFile'),
  scLogin: () => call('scLogin'),
  scLogout: () => call('scLogout'),
  open: (url) => call('open', String(url)),
  reveal: (p) => call('reveal', String(p))
});
contextBridge.exposeInMainWorld('DJ_DESKTOP', { platform: process.platform });
