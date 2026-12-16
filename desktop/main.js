/* DJ Studio 2.7 – PC (Windows / Linux / macOS) main process.
 *
 * The DJ app itself is the same web app as on Android (www/ = app + shared assets, Rust core as wasm).
 * This file provides what the Android Java side does there:
 *   app://            serves the bundled app from a secure origin (worklets, wasm, storage)
 *   https interception CORS-free network access for SoundCloud & the other music sources (proxy.js)
 *   AndroidBridge     same API as on Android (preload.js): recordings / downloads to disk, SoundCloud
 *                     sign-in window, "playing" state → keep the PC awake, version / device info
 *   permissions       Web MIDI (DDJ-1000 and other controllers), microphone (voice commands)
 */
'use strict';
const { app, BrowserWindow, protocol, net, session, ipcMain, powerSaveBlocker, powerMonitor, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { makeHandler } = require('./proxy');

const VERSION = '2.7';
const WWW = path.join(__dirname, 'www');
const SMOKE = process.argv.includes('--smoke-test');

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true }
}]);

if (!SMOKE && !app.requestSingleInstanceLock()) { app.quit(); }

// audio keeps running when the window is hidden or minimised; no autoplay gate for the decks
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-component-update'); // no background Chromium component downloads
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer'); // multi-threaded WebAssembly for the local voice recognition

let win = null, loginWin = null, playing = false, psbId = null;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

function serveApp(req) {
  const u = new URL(req.url);
  let rel = decodeURIComponent(u.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(WWW, rel));
  if (file !== WWW && !file.startsWith(WWW + path.sep)) return new Response('forbidden', { status: 403 });
  try {
    const data = fs.readFileSync(file);
    return new Response(data, { status: 200, headers: { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' } });
  } catch (e) {
    return new Response('not found', { status: 404 });
  }
}

/* ---------------- files: recordings (Downloads/DJ Studio) and downloaded tracks (Music/DJ Studio) ---------------- */
let out = null, outPath = '';
function safeName(n) { return String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180); }
function openOut(dirKind, name) {
  closeOut();
  try {
    const dir = path.join(app.getPath(dirKind), 'DJ Studio');
    fs.mkdirSync(dir, { recursive: true });
    let p = path.join(dir, safeName(name)), i = 1;
    while (fs.existsSync(p)) { const e = path.extname(name); p = path.join(dir, safeName(path.basename(name, e)) + ' (' + (i++) + ')' + e); }
    out = fs.openSync(p, 'w'); outPath = p;
  } catch (e) { out = null; outPath = 'hiba: ' + e.message; }
}
function closeOut() { if (out != null) { try { fs.closeSync(out); } catch (e) {} out = null; } }

/* ---------------- keep awake while the set is playing ---------------- */
function setActive(active, text) {
  playing = !!active;
  if (active && psbId == null) psbId = powerSaveBlocker.start('prevent-display-sleep');
  if (!active && psbId != null) { powerSaveBlocker.stop(psbId); psbId = null; }
  if (win) win.setTitle(active && text ? 'DJ Studio 2.7 – ' + text : 'DJ Studio 2.7');
}

/* ---------------- SoundCloud sign-in (official page, own window, own cookie store) ---------------- */
const LOGIN_PART = 'persist:soundcloud-login';
function openScLogin() {
  if (loginWin) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({
    width: 520, height: 760, parent: win, title: 'Bejelentkezés a SoundCloudba', autoHideMenuBar: true,
    webPreferences: { partition: LOGIN_PART, contextIsolation: true, sandbox: true }
  });
  const ses = session.fromPartition(LOGIN_PART);
  let done = false;
  const check = async () => {
    if (done || !loginWin) return;
    try {
      const cs = await ses.cookies.get({ name: 'oauth_token' });
      const c = cs.find(x => /soundcloud\.com$/.test(x.domain.replace(/^\./, '')) && /^[A-Za-z0-9._-]{10,200}$/.test(x.value));
      if (c) {
        done = true;
        const w = loginWin; loginWin = null; w.close();
        if (win) win.webContents.executeJavaScript('window.SC_onLogin && SC_onLogin(' + JSON.stringify(c.value) + ')');
        return;
      }
    } catch (e) {}
    setTimeout(check, 1000);
  };
  loginWin.on('closed', () => { loginWin = null; done = true; });
  loginWin.webContents.setWindowOpenHandler(({ url }) => { loginWin && loginWin.loadURL(url); return { action: 'deny' }; });
  loginWin.loadURL('https://soundcloud.com/signin');
  setTimeout(check, 1500);
}
async function scLogout() {
  try { await session.fromPartition(LOGIN_PART).clearStorageData(); } catch (e) {}
}

/* ---------------- bridge (synchronous calls from preload.js) ---------------- */
ipcMain.on('dj:sync', (e, fn, a, b) => {
  let r = null;
  try {
    switch (fn) {
      case 'version': r = VERSION; break;
      case 'sdk': r = 0; break;
      case 'device': r = os.type().replace('Windows_NT', 'Windows').replace('Darwin', 'macOS') + ' ' + os.release() + ' · ' + os.arch() + ' · PC (Electron ' + process.versions.electron + ')'; break;
      case 'midiSupported': r = true; break;
      case 'hasProxy': r = true; break;
      case 'setActive': setActive(a, b); break;
      case 'prepareRecording': break;
      case 'beginFile': openOut('downloads', a); break;            // mix recordings
      case 'beginAudio': openOut('music', a); break;               // tracks saved from the download manager
      case 'appendChunk': if (out != null && a) fs.writeSync(out, Buffer.from(a, 'base64')); break;
      case 'endFile': closeOut(); r = outPath; break;
      case 'scLogin': openScLogin(); break;
      case 'scLogout': scLogout(); break;
      case 'open': if (/^https?:\/\//.test(a)) shell.openExternal(a); break;
      case 'reveal': if (a && !/^hiba/.test(a)) shell.showItemInFolder(a); break;
      default: r = null;
    }
  } catch (err) { if (fn === 'endFile') r = 'hiba: ' + err.message; }
  e.returnValue = r;
});

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 820, minWidth: 960, minHeight: 480, backgroundColor: '#0c0d10', show: false,
    title: 'DJ Studio 2.7', icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true,
      backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false
    }
  });
  win.once('ready-to-show', () => { if (!SMOKE) { win.show(); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'I' && input.control && input.shift) { win.webContents.toggleDevTools(); e.preventDefault(); }
    else if ((input.key === 'r' || input.key === 'R' || input.key === 'F5') && (input.control || input.key === 'F5')) e.preventDefault(); // a reload would stop the set
  });
  win.webContents.on('render-process-gone', () => { if (!SMOKE) setTimeout(() => win && win.reload(), 500); });
  win.on('close', (e) => {
    if (!playing || SMOKE) return;
    const c = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Kilépés', 'Mégse'], defaultId: 1, cancelId: 1,
      title: 'DJ Studio', message: 'Szól a zene vagy felvétel megy. Biztos kilépsz?' });
    if (c !== 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; if (loginWin) loginWin.close(); });
  win.loadURL('app://djstudio/index.html');
  return win;
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (psbId != null) powerSaveBlocker.stop(psbId); app.quit(); });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const ses = session.defaultSession;
  protocol.handle('app', serveApp);
  ses.protocol.handle('https', makeHandler((url, init) => net.fetch(url, init)));
  const allow = new Set(['midi', 'midiSysex', 'media', 'audioCapture', 'fullscreen', 'clipboard-read', 'clipboard-sanitized-write', 'speaker-selection']);
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(allow.has(perm)));
  ses.setPermissionCheckHandler((wc, perm) => allow.has(perm));
  createWindow();
  // same events the Android app gets from its activity: wake the audio engine after sleep / screen unlock, warn on low memory
  const androidEvent = what => { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`window.onAndroidEvent && window.onAndroidEvent('${what}')`).catch(() => {}); };
  powerMonitor.on('resume', () => androidEvent('resume'));
  powerMonitor.on('unlock-screen', () => androidEvent('resume'));
  if (SMOKE) runSmoke();
});

/* ---------------- CI smoke test: start the real app, check the essentials, exit with a status ---------------- */
function runSmoke() {
  const errs = [];
  win.webContents.on('console-message', (ev) => {
    const lvl = ev.level !== undefined ? ev.level : ev[1], msg = ev.message !== undefined ? ev.message : ev[2];
    if ((lvl === 3 || lvl === 'error') && !/vibrate|AudioContext was not allowed/.test(msg)) errs.push(String(msg).slice(0, 300));
  });
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await wait(4000);
    let res;
    try {
      res = await win.webContents.executeJavaScript(`(async () => {
        const out = {};
        out.ui = typeof UI === 'object' && typeof Engine === 'object' && typeof AI === 'object' && typeof GridLib === 'object';
        out.bridge = !!(window.AndroidBridge && AndroidBridge.version() === '2.7' && AndroidBridge.hasProxy());
        out.desktop = !!window.DJ_DESKTOP;
        out.core = window.Core ? await Core.init() : false;
        out.midi = typeof navigator.requestMIDIAccess === 'function';
        out.worklet = !!(Engine.ctx && Engine.ctx.audioWorklet);
        out.voice = typeof window.SpeechRecognition === 'function';
        try { out.cid = (await SC.ensureCid()).length === 32; } catch (e) { out.cid = 'ERR ' + e.message; }
        try { out.sc = (await SC.search('techno')).length; } catch (e) { out.sc = 'ERR ' + e.message; }
        return out;
      })()`);
    } catch (e) { res = { error: String(e) }; }
    // write a recording through the bridge to prove disk access
    try {
      const p = await win.webContents.executeJavaScript(`(function(){ AndroidBridge.beginFile('smoke-test.webm'); AndroidBridge.appendChunk(btoa('hello')); return AndroidBridge.endFile(); })()`);
      res.file = !!(p && !/^hiba/.test(p) && fs.existsSync(p) && fs.readFileSync(p, 'utf8') === 'hello');
      if (res.file) fs.unlinkSync(p);
    } catch (e) { res.file = 'ERR ' + e.message; }
    res.errors = errs;
    const ok = res.ui && res.bridge && res.desktop && res.core === true && res.midi && res.worklet && res.file === true && !errs.length;
    console.log('SMOKE ' + (ok ? 'OK ' : 'FAIL ') + JSON.stringify(res));
    app.exit(ok ? 0 : 1);
  });
  setTimeout(() => { console.log('SMOKE FAIL timeout'); app.exit(2); }, 90000);
}

module.exports = { serveApp };
