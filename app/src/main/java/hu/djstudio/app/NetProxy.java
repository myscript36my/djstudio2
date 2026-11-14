package hu.djstudio.app;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Native HTTP layer for the web app.
 * The page calls https://djproxy.local/f?u=<url>; the request is answered here with a real
 * HttpURLConnection, so there is no CORS / "Origin: null" problem, a desktop browser
 * User-Agent is used (SoundCloud would otherwise redirect to its mobile site), redirects are
 * followed across hosts, and the body is streamed straight back (works for big audio files).
 */
public final class NetProxy {
    public static final String HOST = "djproxy.local";
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private NetProxy() { }

    public static boolean handles(WebResourceRequest req) {
        Uri u = req.getUrl();
        return u != null && HOST.equals(u.getHost());
    }

    public static WebResourceResponse handle(WebResourceRequest req) {
        Map<String, String> cors = new HashMap<>();
        cors.put("Access-Control-Allow-Origin", "*");
        cors.put("Access-Control-Allow-Headers", "*");
        cors.put("Access-Control-Expose-Headers", "Content-Length, Content-Type, X-Final-Url");
        cors.put("Cache-Control", "no-store");
        if ("OPTIONS".equalsIgnoreCase(req.getMethod())) {
            return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", cors, new ByteArrayInputStream(new byte[0]));
        }
        String target = req.getUrl().getQueryParameter("u");
        if (target == null || !(target.startsWith("https://") || target.startsWith("http://"))) {
            return error(cors, 400, "bad url");
        }
        HttpURLConnection c = null;
        try {
            String url = target;
            int code = 0;
            for (int hop = 0; hop < 8; hop++) {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Accept", "*/*");
                c.setRequestProperty("Accept-Language", "hu-HU,hu;q=0.9,en;q=0.8");
                String range = req.getRequestHeaders() == null ? null : req.getRequestHeaders().get("Range");
                if (range != null) c.setRequestProperty("Range", range);
                code = c.getResponseCode();
                if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                    url = new URL(new URL(url), c.getHeaderField("Location")).toString();
                    c.disconnect();
                    continue;
                }
                break;
            }
            if (code >= 300 && code < 400) return error(cors, 502, "too many redirects");
            String ct = c.getContentType();
            String mime = "application/octet-stream", enc = null;
            if (ct != null) {
                String[] parts = ct.split(";");
                mime = parts[0].trim();
                for (String p : parts) {
                    p = p.trim();
                    if (p.toLowerCase().startsWith("charset=")) enc = p.substring(8).replace("\"", "");
                }
            }
            Map<String, String> h = new HashMap<>(cors);
            h.put("Content-Type", ct == null ? mime : ct);
            h.put("X-Final-Url", url);
            long len = c.getContentLengthLong();
            if (len >= 0) h.put("Content-Length", String.valueOf(len));
            String cr = c.getHeaderField("Content-Range");
            if (cr != null) h.put("Content-Range", cr);
            h.put("Accept-Ranges", "bytes");
            InputStream body = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (body == null) body = new ByteArrayInputStream(new byte[0]);
            String reason = c.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = code < 400 ? "OK" : "Error";
            return new WebResourceResponse(mime, enc, code, reason, h, body);
        } catch (Exception e) {
            if (c != null) c.disconnect();
            return error(cors, 599, e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    private static WebResourceResponse error(Map<String, String> cors, int code, String msg) {
        Map<String, String> h = new HashMap<>(cors);
        h.put("X-Proxy-Error", msg == null ? "error" : msg.replaceAll("[\\r\\n]", " "));
        h.put("Access-Control-Expose-Headers", "X-Proxy-Error");
        return new WebResourceResponse("text/plain", "utf-8", code, "Proxy Error", h,
                new ByteArrayInputStream((msg == null ? "error" : msg).getBytes(StandardCharsets.UTF_8)));
    }
}
