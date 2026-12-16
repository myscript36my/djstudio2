/* Assembles desktop/www from the Android app's web assets (app + shared), the Rust core (wasm),
 * the PC-only scripts (desktop/web) and the vendored speech-recognition runtime. Run before start/dist. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, '..', 'www');
const NM = path.join(__dirname, '..', 'node_modules');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'app', 'src', 'main', 'assets', 'www'), OUT);
copyDir(path.join(ROOT, 'shared', 'assets', 'www'), OUT);
copyDir(path.join(__dirname, '..', 'web'), OUT);

// speech recognition (Whisper) runtime, served locally – the model itself is downloaded on first use
const V = path.join(OUT, 'js', 'vendor');
fs.mkdirSync(path.join(V, 'ort'), { recursive: true });
fs.copyFileSync(path.join(NM, '@huggingface', 'transformers', 'dist', 'transformers.min.js'), path.join(V, 'transformers.min.js'));
const ORT = path.join(NM, 'onnxruntime-web', 'dist');
for (const f of fs.readdirSync(ORT)) if (/^ort-wasm-simd-threaded(\.(jsep|asyncify|jspi))?\.(m?js|wasm)$/.test(f)) fs.copyFileSync(path.join(ORT, f), path.join(V, 'ort', f));

// PC scripts go in after the app's own scripts
const idx = path.join(OUT, 'index.html');
let html = fs.readFileSync(idx, 'utf8');
if (!/js\/desktop\.js/.test(html)) html = html.replace('</body>', '<script src="js/voice-whisper.js"></script>\n<script src="js/desktop.js"></script>\n</body>');
html = html.replace(/<title>[^<]*<\/title>/, '<title>DJ Studio 2.7</title>');
fs.writeFileSync(idx, html);

const wasm = path.join(OUT, 'core', 'djcore.wasm');
if (!fs.existsSync(wasm)) console.warn('WARNING: ' + wasm + ' is missing – run sh rust/build.sh first (the app falls back to the JavaScript analysis).');
let n = 0; (function count(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? count(path.join(d, e.name)) : n++; })(OUT);
console.log('www ready: ' + n + ' files' + (fs.existsSync(wasm) ? ' (Rust core included)' : ''));
