/* End-to-end test of the PC app: drives the real Electron build like a user would. */
const { _electron } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox'], env: { ...process.env, NODE_OPTIONS: '' } });
  const w = await app.firstWindow();
  const errs = []; w.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  w.on('response', r => { if (r.status() === 404) errs.push('404: ' + r.url().slice(0, 160)); });
  w.on('console', m => { if (m.type() === 'error' && !/vibrate|ALSA/.test(m.text())) { if (!/status of 502/.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)); } });
  await w.waitForFunction(() => window.UI && window.AI && window.Core, null, { timeout: 30000 });
  await w.waitForTimeout(1500);
  const log = (k, v) => console.log(k.padEnd(22), typeof v === 'string' ? v : JSON.stringify(v));
  log('version', await w.evaluate(() => AndroidBridge.version() + ' | ' + AndroidBridge.device()));
  log('core', await w.evaluate(() => Core.init().then(ok => ok ? 'Rust/WASM ' + Core.version() : 'JS')));

  // SoundCloud likes of the built-in profile
  await w.evaluate(() => { UI.closeSheets(); UI.openSheet('lib'); document.querySelector('#lib [data-tab=likes]').click(); });
  await w.waitForFunction(() => document.querySelectorAll('#libList .lr').length > 5, null, { timeout: 40000 });
  log('likes', await w.evaluate(() => document.querySelectorAll('#libList .lr').length + ' sor, első: ' + UI.libList()[0].title.slice(0, 40)));

  // load two decks (download + decode + Rust analysis)
  for (const [d, i] of [[0, 2], [1, 6]]) {
    const r = await w.evaluate(([d, i]) => UI.loadTrack(d, UI.libList()[i]).then(ok => { const a = Engine.decks[d].an; return ok + ' ' + a.bpm + ' BPM ' + a.camelot + ' E' + a.energy + ' engine=' + a.engine + ' | ' + Engine.decks[d].meta.title.slice(0, 30); }), [d, i]);
    log('deck ' + 'AB'[d], r);
  }
  log('grid check', await w.evaluate(() => [0, 1].map(d => { const e = GridLib.get(Engine.decks[d].meta.id); return e.st + ' ' + (e.off != null ? e.off.toFixed(1) + 'ms' : '?'); }).join(' | ')));

  // mouse wheel on the LOW knob of deck A, keyboard SYNC on deck B
  const low0 = await w.evaluate(() => Engine.decks[0].vals.low);
  const knob = await w.$('[data-c="d0.low"]'); const bb = await knob.boundingBox();
  await w.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await w.mouse.wheel(0, 300); await w.waitForTimeout(200);
  log('wheel LOW A', low0 + ' -> ' + (await w.evaluate(() => Engine.decks[0].vals.low)).toFixed(3));
  await w.evaluate(() => UI.closeSheets());
  await w.evaluate(() => { Engine.resume(); Engine.decks[0].seek(60); Engine.decks[0].play(); Engine.setMaster(Engine.decks[0]); Engine.decks[1].seek(40); Engine.decks[1].play(); UI.selectDeck(1); });
  await w.keyboard.press('KeyS'); await w.waitForTimeout(2500);
  log('key S → sync B', await w.evaluate(() => { const A = Engine.decks[0], B = Engine.decks[1]; return 'sync=' + B.sync + ' A ' + A.bpmNow().toFixed(2) + ' B ' + B.bpmNow().toFixed(2) + ' phaseΔ ' + (B.phaseDelta(A) * A.beatLen() * 1000).toFixed(1) + 'ms'; }));
  await w.keyboard.press('Digit3'); await w.waitForTimeout(300);
  log('key 3 → hot cue', await w.evaluate(() => 'B hot3=' + (Engine.decks[1].hot[2] != null)));

  // stems on deck B, recording 3 s to Downloads/DJ Studio
  log('stems', await w.evaluate(() => Stems.setAll(Engine.decks[1], [0, 1, 1, 1]).then(() => 'instrumental, masks ' + Stems.has(Engine.decks[1])).catch(e => 'ERR ' + e.message)));
  await w.evaluate(() => UI.C.rec.press()); await w.waitForTimeout(3000); await w.evaluate(() => UI.C.rec.press()); await w.waitForTimeout(2500);
  const dl = await app.evaluate(({ app }) => app.getPath('downloads'));
  const recDir = path.join(dl, 'DJ Studio'), recs = fs.existsSync(recDir) ? fs.readdirSync(recDir).filter(f => /mix/.test(f)) : [];
  const last = recs.map(f => path.join(recDir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  log('recording', last ? path.basename(last) + ' ' + fs.statSync(last).size + ' bytes' : 'NONE');

  // AI DJ: Schranz layer blend, forced now
  await w.evaluate(() => { Engine.decks[1].pause(); localStorage.setItem('ai_m', JSON.stringify({ beats: 'auto', eq: '1', src: 'list', style: 'kobosil', ktech: 'layer', play: 'auto', fx: 'mid' })); AI.setStyle('kobosil'); AI.setAutomix(true); AI.mixNow(); });
  await w.waitForFunction(() => AI.state.phase === 'mixing' && AI.state.p > 0.15, null, { timeout: 60000 });
  log('automix', await w.evaluate(() => document.querySelector('#amStat') ? document.querySelector('#amStat').textContent : AI.state.phase));
  log('blend state', await w.evaluate(() => { const A = Engine.decks[AI.state.cur.i], B = Engine.decks[AI.state.nx.i]; return 'p=' + AI.state.p.toFixed(2) + ' xf=' + Engine.getXfader().toFixed(2) + ' inLOW=' + B.vals.low + ' kickΔ ' + (B.phaseDelta(A) * A.beatLen() * 1000).toFixed(1) + 'ms'; }));
  await w.evaluate(() => AI.setAutomix(false));

  // drag & drop: a generated WAV dropped onto deck C/D area → loads
  log('drag&drop', await w.evaluate(async () => {
    const sr = 22050, n = sr * 20, oc = new OfflineAudioContext(1, n, sr), o = oc.createOscillator(), g = oc.createGain();
    o.frequency.value = 55; o.connect(g); g.connect(oc.destination); for (let t = 0; t < 20; t += 60 / 140) { g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.01, t + 0.15); } o.start(); const b = await oc.startRendering();
    const d = b.getChannelData(0), ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab), s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32000, true);
    const file = new File([ab], 'kick140.wav', { type: 'audio/wav' }), dt = new DataTransfer(); dt.items.add(file);
    const deck = [...document.querySelectorAll('.deck')].find(el => el.querySelector('[data-c="d0.swap"]'));
    Engine.decks[0].pause();
    deck.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    for (let i = 0; i < 60 && !(Engine.decks[0].meta && Engine.decks[0].meta.title === 'kick140' && Engine.decks[0].an); i++) await new Promise(r => setTimeout(r, 250));
    const A = Engine.decks[0]; return A.meta ? A.meta.title + ' ' + (A.an ? A.an.bpm + ' BPM' : 'not analysed') : 'not loaded';
  }));

  // offline download of a SoundCloud track (download manager → IndexedDB)
  log('offline ⬇', await w.evaluate(async () => {
    UI.openSheet('lib'); document.querySelector('#lib [data-tab=likes]').click(); await new Promise(r => setTimeout(r, 2500));
    const row = document.querySelectorAll('#libList .lr')[3], btn = row && row.querySelector('.dl'), id = row && row.getAttribute('data-id'); if (!btn) return 'no download button';
    btn.click(); for (let i = 0; i < 120 && !Offline.has(id); i++) await new Promise(r => setTimeout(r, 500));
    return Offline.has(id) ? 'saved ' + (Offline.rec(id).size / 1048576).toFixed(1) + ' MB' : 'not saved (' + DL.stateOf(id) + ')';
  }));

  // SoundCloud sign-in window opens and closes
  await w.evaluate(() => AndroidBridge.scLogin()); await w.waitForTimeout(3000);
  log('login window', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(x => x.getTitle() + ' @ ' + x.webContents.getURL().slice(0, 60)).join(' | ')));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(x => /SoundCloud|Sign|Bejelentkez/i.test(x.getTitle()) || /soundcloud/.test(x.webContents.getURL())).forEach(x => x.close()));

  // voice command without microphone / model → clean error, no crash
  log('voice', await w.evaluate(() => new Promise(res => { const r = new SpeechRecognition(); r.onerror = e => res('error: ' + e.error); r.onresult = e => res('result: ' + e.results[0][0].transcript); r.start(); setTimeout(() => res('timeout'), 20000); })));
  await w.evaluate(() => { UI.closeSheets(); Engine.decks.forEach(D => D.pause()); });
  await w.waitForTimeout(1500);
  await w.screenshot({ path: path.join(process.env.SHOT_DIR || '.', 'pc-app.png') });
  await w.evaluate(() => UI.openSheet('lib')); await w.waitForTimeout(500);
  await w.screenshot({ path: path.join(process.env.SHOT_DIR || '.', 'pc-lib.png') });
  console.log(errs.length ? errs.slice(0, 15).join('\n') : 'no page errors');
  await w.evaluate(() => AndroidBridge.setActive(false, ''));
  await app.close();
})().catch(e => { console.error('E2E FAILED', e); process.exit(1); });
