package hu.zenekereso.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

import hu.djstudio.app.NetProxy;

/**
 * Zene Kereső – standalone music search / player / downloader.
 * Hosts the bundled web UI in a WebView; network goes through NetProxy, files are saved to Music/Zene Kereső.
 */
public class MainActivity extends Activity {
    private WebView web;
    private boolean loaded = false;
    private String pendingShare = null;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0E1013);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (NetProxy.handles(request)) return NetProxy.handle(request);
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (u != null && ("http".equals(u.getScheme()) || "https".equals(u.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                    return true;
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                loaded = true;
                if (pendingShare != null) { deliverShare(pendingShare); pendingShare = null; }
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.loadUrl("file:///android_asset/www/kereso.html");
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return;
        String text = i.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) return;
        if (loaded) deliverShare(text); else pendingShare = text;
    }

    private void deliverShare(String text) {
        web.evaluateJavascript("window.onShared && onShared(" + JSONObject.quote(text) + ")", null);
    }

    /** Methods callable from JavaScript as window.AndroidBridge.* */
    private class Bridge {
        private OutputStream out;
        private Uri pending;
        private String where = "";

        @JavascriptInterface
        public String version() { return "1.0"; }

        @JavascriptInterface
        public boolean hasProxy() { return true; }

        @JavascriptInterface
        public void beginAudio(String name, String mime) {
            closeQuietly();
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Audio.Media.DISPLAY_NAME, name);
                    v.put(MediaStore.Audio.Media.MIME_TYPE, mime == null || mime.isEmpty() ? "audio/mpeg" : mime);
                    v.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/Zene Kereső");
                    v.put(MediaStore.Audio.Media.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, v);
                    out = uri == null ? null : getContentResolver().openOutputStream(uri);
                    pending = uri;
                    where = out == null ? "hiba: nem sikerült létrehozni a fájlt" : "Zene/Zene Kereső/" + name;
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
            return where;
        }

        @JavascriptInterface
        public void share(String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            try { startActivity(Intent.createChooser(i, "Megosztás")); } catch (Exception ignored) { }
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

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.onAndroidBack ? String(window.onAndroidBack()) : 'false')", value -> {
            if (!"\"true\"".equals(value)) moveTaskToBack(true); // keep playing music in the background
        });
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
