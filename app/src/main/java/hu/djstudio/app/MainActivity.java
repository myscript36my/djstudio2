package hu.djstudio.app;

import android.Manifest;
import android.app.Activity;
import android.app.Dialog;
import android.content.BroadcastReceiver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.view.Gravity;
import android.os.Handler;
import android.os.Looper;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.ArrayList;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * DJ Studio 2.7 – a full-screen WebView host for the bundled web app.
 * Works from Android 5.0 (API 21) up to Android 16 (API 36): predictive back, edge-to-edge,
 * display cutouts, resizable windows / foldables, background playback (foreground service),
 * native USB-MIDI (API 23+), mix recording to Downloads, renderer-crash recovery.
 */
public class MainActivity extends Activity {
    static final String VERSION = "2.7";
    private static final int FILE_REQ = 42;
    private static final int PERM_REQ = 43;
    private static final int MIC_REQ = 44;
    private SpeechRecognizer speech;

    private FrameLayout root;
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private MidiBridge midi;
    private Object backCallback; // OnBackInvokedCallback on API 33+
    private boolean serviceOn = false;
    private boolean askedNotif = false;

    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction())) {
                js("window.onAndroidEvent && onAndroidEvent('noisy')");
            }
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);
        setContentView(root);
        applyCutoutPadding();
        createWebView(state);
        hideSystemUi();
        registerBack();

        try {
            IntentFilter f = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, f, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(noisy, f);
        } catch (Exception ignored) { }

        if (Build.VERSION.SDK_INT >= 23) {
            midi = new MidiBridge(this, web);
            midi.start();
        }
    }

    private void createWebView(Bundle state) {
        web = new WebView(this);
        web.setBackgroundColor(0xFF0C0D10);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        WebSettings s = web.getSettings();
        userAgent = s.getUserAgentString();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // the bundled page (file://) must be able to call the SoundCloud API and stream servers
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(false); // local assets only
        if (Build.VERSION.SDK_INT >= 29) web.setForceDarkAllowed(false); // keep the app's own colours
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("audio/*");
                // some file managers only list "audio/*" for known MIME types; offer the common ones explicitly
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"audio/*", "application/ogg", "application/octet-stream"});
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                i.putExtra(Intent.EXTRA_LOCAL_ONLY, false);
                try {
                    startActivityForResult(Intent.createChooser(i, "Zene kiválasztása"), FILE_REQ);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.deny();
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                boolean midiOk = Build.VERSION.SDK_INT >= 23 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI);
                if (!midiOk) js("window.MIDI && MIDI.unsupported && MIDI.unsupported()");
                else if (midi != null) midi.announce();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return openExternal(req.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openExternal(Uri.parse(url));
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                // djproxy.local/f?u=… (NET.fetch of the shared music sources) → NetProxy;
                // direct SoundCloud requests of the DJ page → scProxy (CORS-free native path)
                if (NetProxy.handles(req)) return NetProxy.handle(req);
                return scProxy(req);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // the WebView renderer crashed or was killed for memory: rebuild instead of crashing the app
                if (view == web) {
                    root.removeView(web);
                    web.destroy();
                    web = null;
                    createWebView(null);
                    if (midi != null) midi.setWebView(web);
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        if (state == null || web.restoreState(state) == null) {
            web.loadUrl("file:///android_asset/www/index.html");
        }
    }

    /* ---------- SoundCloud requests go out natively ----------
     * The bundled page lives on file://, and some WebView versions block its cross-origin fetches
     * (CORS) even with universal file access. Requests of the page to SoundCloud hosts are therefore
     * performed here and handed back with permissive CORS headers, so search, likes and track
     * downloads work on every device. */
    private volatile String userAgent = "";

    private static boolean isScHost(String h) {
        if (h == null) return false;
        return h.equals("soundcloud.com") || h.endsWith(".soundcloud.com") || h.endsWith(".sndcdn.com") || h.endsWith(".soundcloud.cloud");
    }

    private WebResourceResponse scProxy(WebResourceRequest req) {
        try {
            Uri u = req.getUrl();
            if (u == null || !"https".equals(u.getScheme()) || !isScHost(u.getHost())) return null;
            String method = req.getMethod(), path = u.getPath() == null ? "" : u.getPath().toLowerCase();
            if (path.endsWith(".jpg") || path.endsWith(".jpeg") || path.endsWith(".png") || path.endsWith(".webp")) return null; // artwork loads normally
            Map<String, String> cors = new HashMap<>();
            cors.put("Access-Control-Allow-Origin", "*");
            cors.put("Access-Control-Allow-Headers", "*, Authorization, Range, Content-Type");
            cors.put("Access-Control-Allow-Methods", "GET, OPTIONS");
            cors.put("Access-Control-Expose-Headers", "*");
            if ("OPTIONS".equalsIgnoreCase(method)) {
                return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", cors, new ByteArrayInputStream(new byte[0]));
            }
            if (!"GET".equalsIgnoreCase(method)) return null;
            HttpURLConnection c = (HttpURLConnection) new URL(u.toString()).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            Map<String, String> rh = req.getRequestHeaders();
            if (rh != null) for (Map.Entry<String, String> e : rh.entrySet()) {
                String k = e.getKey();
                if (k == null || k.equalsIgnoreCase("Origin") || k.equalsIgnoreCase("Referer") || k.equalsIgnoreCase("Accept-Encoding")) continue;
                c.setRequestProperty(k, e.getValue());
            }
            if (userAgent.length() > 0) c.setRequestProperty("User-Agent", userAgent);
            int code = c.getResponseCode();
            // a redirect that left https / the followed chain: follow a few more by hand
            for (int hop = 0; hop < 4 && code >= 300 && code < 400; hop++) {
                String loc = c.getHeaderField("Location");
                if (loc == null) break;
                URL next = new URL(c.getURL(), loc);
                c.disconnect();
                c = (HttpURLConnection) next.openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                if (userAgent.length() > 0) c.setRequestProperty("User-Agent", userAgent);
                code = c.getResponseCode();
            }
            if (code < 100 || code > 599 || (code >= 300 && code < 400)) return null;
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (in == null) in = new ByteArrayInputStream(new byte[0]);
            String ct = c.getContentType(), mime = "application/octet-stream", enc = null;
            if (ct != null) {
                String[] parts = ct.split(";");
                mime = parts[0].trim();
                for (int i = 1; i < parts.length; i++) {
                    String q = parts[i].trim();
                    if (q.toLowerCase().startsWith("charset=")) enc = q.substring(8).trim();
                }
            }
            Map<String, String> headers = new HashMap<>(cors);
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                String k = e.getKey();
                if (k == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                String kl = k.toLowerCase();
                if (kl.startsWith("access-control-") || kl.equals("content-encoding") || kl.equals("transfer-encoding") || kl.equals("content-length") || kl.equals("set-cookie")) continue;
                headers.put(k, e.getValue().get(0));
            }
            String reason = c.getResponseMessage();
            if (reason == null || reason.trim().isEmpty()) reason = code < 400 ? "OK" : "Error";
            return new WebResourceResponse(mime, enc, code, reason, headers, in);
        } catch (Exception e) {
            return null; // let the WebView try it the normal way
        }
    }

    /** Links that leave the app (e.g. SoundCloud pages) open in the browser. */
    private boolean openExternal(Uri uri) {
        if (uri == null) return false;
        String sc = uri.getScheme();
        if ("file".equals(sc) || "about".equals(sc) || "data".equals(sc) || "blob".equals(sc)) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
        return true;
    }

    /** Methods callable from JavaScript as window.AndroidBridge.* */
    private class Bridge {
        private OutputStream out;
        private Uri pending;
        private String where = "";
        private File legacyFile;

        @JavascriptInterface
        public String version() { return VERSION; }

        @JavascriptInterface
        public int sdk() { return Build.VERSION.SDK_INT; }

        @JavascriptInterface
        public String device() { return Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE; }

        @JavascriptInterface
        public boolean midiSupported() {
            return Build.VERSION.SDK_INT >= 23 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI);
        }

        /** Called by the page whenever the "something is playing / recording" state changes. */
        @JavascriptInterface
        public void setActive(final boolean active, final String text) {
            runOnUiThread(() -> {
                if (active) {
                    maybeAskNotifications();
                    PlaybackService.start(MainActivity.this, text);
                    serviceOn = true;
                } else if (serviceOn) {
                    PlaybackService.stop(MainActivity.this);
                    serviceOn = false;
                }
            });
        }

        /** 🔐 sign in to the user's own SoundCloud account; the OAuth token goes to window.SC_onLogin */
        @JavascriptInterface
        public void scLogin() { runOnUiThread(MainActivity.this::openScLogin); }

        @JavascriptInterface
        public void scLogout() {
            runOnUiThread(() -> {
                CookieManager cm = CookieManager.getInstance();
                cm.removeAllCookies(null);
                cm.flush();
            });
        }

        /** 🎤 one Hungarian voice command → window.AI.voice('result', [alternatives]) */
        @JavascriptInterface
        public void voiceListen() { runOnUiThread(MainActivity.this::startVoice); }

        @JavascriptInterface
        public void voiceStop() {
            runOnUiThread(() -> { if (speech != null) { try { speech.cancel(); } catch (Exception ignored) { } } });
        }

        @JavascriptInterface
        public boolean voiceSupported() { return SpeechRecognizer.isRecognitionAvailable(MainActivity.this); }

        /** Android 6–9 only: ask for storage so mixes go to the public Downloads folder. */
        @JavascriptInterface
        public void prepareRecording() {
            if (Build.VERSION.SDK_INT >= 23 && Build.VERSION.SDK_INT < 29
                    && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, PERM_REQ));
            }
        }

        /** true when https://djproxy.local/f?u=... is served natively (see NetProxy) */
        @JavascriptInterface
        public boolean hasProxy() { return true; }

        @JavascriptInterface
        public void beginFile(String name) {
            closeQuietly();
            legacyFile = null;
            String mime = name.endsWith(".ogg") ? "audio/ogg" : name.endsWith(".m4a") || name.endsWith(".mp4") ? "audio/mp4" : name.endsWith(".wav") ? "audio/wav" : "audio/webm";
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DJ Studio");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    out = uri == null ? null : getContentResolver().openOutputStream(uri);
                    where = "Letöltések/DJ Studio/" + name;
                } else {
                    File dir = null;
                    boolean publicOk = Build.VERSION.SDK_INT < 23
                            || checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
                    if (publicOk) {
                        @SuppressWarnings("deprecation")
                        File pub = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "DJ Studio");
                        if (pub.exists() || pub.mkdirs()) dir = pub;
                    }
                    if (dir == null) {
                        dir = getExternalFilesDir(Environment.DIRECTORY_MUSIC);
                        if (dir == null) dir = getFilesDir();
                        if (!dir.exists()) dir.mkdirs();
                    }
                    File f = new File(dir, name);
                    out = new FileOutputStream(f);
                    legacyFile = f;
                    where = f.getAbsolutePath();
                }
            } catch (Exception e) {
                out = null;
                where = "hiba: " + e.getMessage();
            }
        }

        /** Save an audio file (downloaded track) into Music/DJ Studio so music apps and DJ software see it. */
        @JavascriptInterface
        public void beginAudio(String name, String mime) {
            closeQuietly();
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Audio.Media.DISPLAY_NAME, name);
                    v.put(MediaStore.Audio.Media.MIME_TYPE, mime == null || mime.isEmpty() ? "audio/mpeg" : mime);
                    v.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/DJ Studio");
                    v.put(MediaStore.Audio.Media.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, v);
                    out = uri == null ? null : getContentResolver().openOutputStream(uri);
                    pending = uri;
                    where = out == null ? "hiba: nem sikerült létrehozni a fájlt" : "Zene/DJ Studio/" + name;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_MUSIC);
                    if (dir != null && !dir.exists()) dir.mkdirs();
                    File f = new File(dir, name);
                    out = new FileOutputStream(f);
                    where = f.getAbsolutePath();
                }
            } catch (Exception e) {
                out = null;
                where = "hiba: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public void appendChunk(String base64) {
            if (out == null) return;
            try {
                out.write(Base64.decode(base64, Base64.DEFAULT));
            } catch (Exception e) {
                closeQuietly();
                where = "hiba: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String endFile() {
            closeQuietly();
            if (legacyFile != null) {
                try { MediaScannerConnection.scanFile(MainActivity.this, new String[]{legacyFile.getAbsolutePath()}, null, null); } catch (Exception ignored) { }
                legacyFile = null;
            }
            return where;
        }

        private void closeQuietly() {
            if (out != null) {
                try { out.flush(); out.close(); } catch (Exception ignored) { }
                out = null;
            }
            if (pending != null && Build.VERSION.SDK_INT >= 29) {
                try {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Audio.Media.IS_PENDING, 0);
                    getContentResolver().update(pending, v, null, null);
                } catch (Exception ignored) { }
            }
            pending = null;
        }
    }

    /* ---------- SoundCloud sign-in (the official sign-in page in a separate WebView) ---------- */

    private Dialog loginDlg;

    private void openScLogin() {
        if (loginDlg != null && loginDlg.isShowing()) return;
        final Dialog dlg = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        loginDlg = dlg;
        FrameLayout box = new FrameLayout(this);
        final WebView lw = new WebView(this);
        WebSettings ws = lw.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        final CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(lw, true);
        final Handler h = new Handler(Looper.getMainLooper());
        final boolean[] done = {false};
        final Runnable check = new Runnable() {
            @Override
            public void run() {
                if (done[0]) return;
                String tok = tokenFrom(cm.getCookie("https://soundcloud.com"));
                if (tok == null) tok = tokenFrom(cm.getCookie("https://secure.soundcloud.com"));
                if (tok != null) {
                    done[0] = true;
                    try { dlg.dismiss(); } catch (Exception ignored) { }
                    js("window.SC_onLogin && SC_onLogin('" + tok + "')");
                    return;
                }
                h.postDelayed(this, 1000);
            }
        };
        lw.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) { check.run(); }
        });
        lw.setWebChromeClient(new WebChromeClient());
        box.addView(lw, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        Button close = new Button(this);
        close.setText("✕ Mégse");
        close.setOnClickListener(v -> dlg.dismiss());
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
        box.addView(close, lp);
        dlg.setContentView(box);
        dlg.setOnDismissListener(d -> {
            done[0] = true;
            h.removeCallbacksAndMessages(null);
            try { lw.destroy(); } catch (Exception ignored) { }
            loginDlg = null;
        });
        dlg.show();
        lw.loadUrl("https://soundcloud.com/signin");
        h.postDelayed(check, 1500);
    }

    /** oauth_token cookie value, only if it looks like a token (it is injected into JavaScript) */
    private static String tokenFrom(String cookies) {
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String c = part.trim();
            if (c.startsWith("oauth_token=")) {
                String v = c.substring(12).trim();
                if (v.matches("[A-Za-z0-9._-]{10,200}")) return v;
            }
        }
        return null;
    }

    /* ---------- voice commands (android.speech, works offline when the Hungarian pack is installed) ---------- */

    private void startVoice() {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQ);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { voiceEvent("error", "'unavailable'"); return; }
        try {
            if (speech == null) {
                speech = SpeechRecognizer.createSpeechRecognizer(this);
                speech.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle b) { voiceEvent("ready", "null"); }
                    @Override public void onBeginningOfSpeech() { }
                    @Override public void onRmsChanged(float v) { }
                    @Override public void onBufferReceived(byte[] b) { }
                    @Override public void onEndOfSpeech() { }
                    @Override public void onPartialResults(Bundle b) { }
                    @Override public void onEvent(int t, Bundle b) { }

                    @Override
                    public void onError(int error) {
                        String code;
                        switch (error) {
                            case SpeechRecognizer.ERROR_NO_MATCH:
                            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: code = "no-speech"; break;
                            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: code = "permission"; break;
                            case SpeechRecognizer.ERROR_NETWORK:
                            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: code = "network"; break;
                            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: code = "busy"; break;
                            default: code = "e" + error;
                        }
                        voiceEvent("error", "'" + code + "'");
                    }

                    @Override
                    public void onResults(Bundle b) {
                        ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        JSONArray a = new JSONArray();
                        if (r != null) for (String x : r) a.put(x);
                        voiceEvent("result", a.toString());
                    }
                });
            }
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hu-HU");
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "hu-HU");
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
            i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            if (Build.VERSION.SDK_INT >= 23) i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            speech.startListening(i);
        } catch (Exception e) {
            voiceEvent("error", "'unavailable'");
        }
    }

    private void voiceEvent(String kind, String jsonData) {
        js("window.AI && AI.voice('" + kind + "', " + jsonData + ")");
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == MIC_REQ) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startVoice();
            else voiceEvent("error", "'not-allowed'");
        }
    }

    /** Android 13+: the playback notification needs permission (the service runs even if denied). */
    private void maybeAskNotifications() {
        if (askedNotif || Build.VERSION.SDK_INT < 33) return;
        askedNotif = true;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERM_REQ);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_REQ && fileCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    result = new Uri[n];
                    for (int i = 0; i < n; i++) result[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /* ---------- back button / gesture ---------- */

    /** Android 13+ (and required with targetSdk 36): predictive back goes through OnBackInvokedCallback. */
    private void registerBack() {
        if (Build.VERSION.SDK_INT >= 33) {
            OnBackInvokedCallback cb = this::handleBack;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            backCallback = cb;
        }
    }

    private void handleBack() {
        if (web == null) { finish(); return; }
        // let the web app close panels first; leave only when it says so
        web.evaluateJavascript("(window.onAndroidBack ? String(window.onAndroidBack()) : 'false')", value -> {
            if (!"\"true\"".equals(value)) finish();
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack(); // Android 5–12
    }

    /* ---------- full screen / cutouts ---------- */

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        hideSystemUi();
        root.requestApplyInsets();
    }

    @Override
    public void onMultiWindowModeChanged(boolean inMultiWindow, Configuration c) {
        super.onMultiWindowModeChanged(inMultiWindow, c);
        hideSystemUi();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemUi() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN);
        }
    }

    /** Keep buttons out from under camera holes / notches (the background still fills the screen). */
    private void applyCutoutPadding() {
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l = 0, t = 0, r = 0, b = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets ci = insets.getInsets(WindowInsets.Type.displayCutout());
                l = ci.left; t = ci.top; r = ci.right; b = ci.bottom;
            } else if (Build.VERSION.SDK_INT >= 28) {
                DisplayCutout dc = insets.getDisplayCutout();
                if (dc != null) { l = dc.getSafeInsetLeft(); t = dc.getSafeInsetTop(); r = dc.getSafeInsetRight(); b = dc.getSafeInsetBottom(); }
            }
            v.setPadding(l, t, r, b);
            return insets;
        });
    }

    /* ---------- lifecycle ---------- */

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        js("window.onAndroidEvent && onAndroidEvent('resume')");
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        js("window.onAndroidEvent && onAndroidEvent('lowmem')");
    }

    private void js(final String code) {
        if (web != null) runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(noisy); } catch (Exception ignored) { }
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallback);
        }
        if (serviceOn) PlaybackService.stop(this);
        if (midi != null) midi.stop();
        if (speech != null) { try { speech.destroy(); } catch (Exception ignored) { } }
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
