package com.djstudio2.app;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Egy klip szerkesztése: vágás (kezdet/vég), kulcskockás kameramozgás
 * (irány, zoom, „kis bolygó” mérték) és színkorrekció.
 * Szálbiztos: a módosítások új, megváltoztathatatlan kulcskocka-listát hoznak létre.
 */
final class EditState {

    static final class Key {
        final long tUs;
        final float yaw, pitch, fov, planet;

        Key(long tUs, float yaw, float pitch, float fov, float planet) {
            this.tUs = tUs;
            this.yaw = yaw;
            this.pitch = pitch;
            this.fov = fov;
            this.planet = planet;
        }
    }

    /** Színkorrekció (minden érték 0 = változatlan, kivéve ahol jelölve). */
    static final class Grade {
        float exposure;      // EV, -2 … +2
        float contrast;      // -1 … +1
        float saturation;    // -1 … +1
        float temperature;   // -1 (hideg) … +1 (meleg)
        float tint;          // -1 (zöld) … +1 (bíbor)
        float shadows;       // -1 … +1
        float highlights;    // -1 … +1
        float vignette;      // 0 … 1
        boolean logFix;      // D-Log M → normál (közelítés)

        Grade copy() {
            Grade g = new Grade();
            g.exposure = exposure; g.contrast = contrast; g.saturation = saturation;
            g.temperature = temperature; g.tint = tint; g.shadows = shadows;
            g.highlights = highlights; g.vignette = vignette; g.logFix = logFix;
            return g;
        }

        boolean isNeutral() {
            return exposure == 0 && contrast == 0 && saturation == 0 && temperature == 0 && tint == 0
                    && shadows == 0 && highlights == 0 && vignette == 0 && !logFix;
        }
    }

    volatile long inUs = 0;
    volatile long outUs = Long.MAX_VALUE;
    volatile Grade grade = new Grade();
    private volatile List<Key> keys = Collections.emptyList();

    List<Key> keys() {
        return keys;
    }

    synchronized void putKey(Key k) {
        List<Key> n = new ArrayList<>(keys);
        for (int i = n.size() - 1; i >= 0; i--) {
            if (Math.abs(n.get(i).tUs - k.tUs) < 100_000) n.remove(i);
        }
        int pos = 0;
        while (pos < n.size() && n.get(pos).tUs < k.tUs) pos++;
        n.add(pos, k);
        keys = Collections.unmodifiableList(n);
    }

    /** A megadott időhöz legközelebbi kulcskockát törli (ha `maxDistUs`-on belül van). */
    synchronized boolean removeNearest(long tUs, long maxDistUs) {
        List<Key> n = new ArrayList<>(keys);
        int best = -1;
        long bd = Long.MAX_VALUE;
        for (int i = 0; i < n.size(); i++) {
            long d = Math.abs(n.get(i).tUs - tUs);
            if (d < bd) { bd = d; best = i; }
        }
        if (best < 0 || bd > maxDistUs) return false;
        n.remove(best);
        keys = Collections.unmodifiableList(n);
        return true;
    }

    synchronized void clear() {
        keys = Collections.emptyList();
        inUs = 0;
        outUs = Long.MAX_VALUE;
        grade = new Grade();
    }

    long effectiveOut(long durationUs) {
        long o = outUs;
        return (o <= 0 || o > durationUs) ? durationUs : o;
    }

    /**
     * Kamera a `tUs` időpontban: monoton köbös Hermite-interpoláció (nincs túllövés,
     * sima gyorsulás). Az irányszög a legrövidebb úton fordul. Vissza: {yaw, pitch, fov, planet}
     * vagy false, ha nincs kulcskocka.
     */
    boolean sample(long tUs, float[] out) {
        List<Key> k = keys;
        int n = k.size();
        if (n == 0) return false;
        if (n == 1 || tUs <= k.get(0).tUs) { fill(k.get(0), k.get(0).yaw, out); return true; }
        if (tUs >= k.get(n - 1).tUs) { fill(k.get(n - 1), unwrapped(k, n - 1), out); return true; }

        double[] t = new double[n];
        double[][] v = new double[4][n];
        for (int i = 0; i < n; i++) {
            Key ki = k.get(i);
            t[i] = ki.tUs / 1e6;
            v[0][i] = unwrapped(k, i);
            v[1][i] = ki.pitch;
            v[2][i] = ki.fov;
            v[3][i] = ki.planet;
        }
        double x = tUs / 1e6;
        int seg = 0;
        while (seg < n - 2 && x > t[seg + 1]) seg++;
        for (int c = 0; c < 4; c++) out[c] = (float) hermite(t, v[c], seg, x);
        return true;
    }

    private static void fill(Key k, float yaw, float[] out) {
        out[0] = yaw; out[1] = k.pitch; out[2] = k.fov; out[3] = k.planet;
    }

    /** Irányszög folytonossá téve az előző kulcskockához képest (pl. 170° → -170° = +20°). */
    private static float unwrapped(List<Key> k, int idx) {
        float y = k.get(0).yaw;
        for (int i = 1; i <= idx; i++) {
            float d = k.get(i).yaw - k.get(i - 1).yaw;
            d = (float) (d - 360.0 * Math.floor((d + 180.0) / 360.0));
            y += d;
        }
        return y;
    }

    /** Fritsch–Carlson monoton köbös Hermite egy szakaszon. */
    static double hermite(double[] t, double[] v, int i, double x) {
        int n = t.length;
        double h = t[i + 1] - t[i];
        if (h <= 0) return v[i];
        double m0 = slope(t, v, i), m1 = slope(t, v, i + 1);
        double d = (v[i + 1] - v[i]) / h;
        if (d == 0) { m0 = 0; m1 = 0; }
        else {
            double a = m0 / d, b = m1 / d;
            if (a < 0) m0 = 0;
            if (b < 0) m1 = 0;
            double s = a * a + b * b;
            if (s > 9) { double tau = 3 / Math.sqrt(s); m0 = tau * a * d; m1 = tau * b * d; }
        }
        double u = (x - t[i]) / h, u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * v[i] + (u3 - 2 * u2 + u) * h * m0
                + (-2 * u3 + 3 * u2) * v[i + 1] + (u3 - u2) * h * m1;
    }

    /** Végpontokon 0 meredekség (lágy indulás/megállás), belül a szomszédok átlaga, ha azonos irányúak. */
    private static double slope(double[] t, double[] v, int i) {
        int n = t.length;
        if (i == 0 || i == n - 1) return 0;
        double d0 = (v[i] - v[i - 1]) / (t[i] - t[i - 1]);
        double d1 = (v[i + 1] - v[i]) / (t[i + 1] - t[i]);
        if (d0 * d1 <= 0) return 0;
        return (d0 + d1) / 2;
    }

    // ---------- Mentés szövegként (a fájlhoz kötve, SharedPreferences-be) ----------

    String serialize() {
        StringBuilder sb = new StringBuilder("v1|");
        sb.append(inUs).append('|').append(outUs).append('|');
        Grade g = grade;
        sb.append(String.format(Locale.US, "%f,%f,%f,%f,%f,%f,%f,%f,%d|",
                g.exposure, g.contrast, g.saturation, g.temperature, g.tint,
                g.shadows, g.highlights, g.vignette, g.logFix ? 1 : 0));
        for (Key k : keys) {
            sb.append(String.format(Locale.US, "%d,%f,%f,%f,%f;", k.tUs, k.yaw, k.pitch, k.fov, k.planet));
        }
        return sb.toString();
    }

    static EditState parse(String s) {
        EditState e = new EditState();
        if (s == null || !s.startsWith("v1|")) return e;
        try {
            String[] p = s.split("\\|", -1);
            e.inUs = Long.parseLong(p[1]);
            e.outUs = Long.parseLong(p[2]);
            String[] g = p[3].split(",");
            Grade gr = new Grade();
            gr.exposure = Float.parseFloat(g[0]); gr.contrast = Float.parseFloat(g[1]);
            gr.saturation = Float.parseFloat(g[2]); gr.temperature = Float.parseFloat(g[3]);
            gr.tint = Float.parseFloat(g[4]); gr.shadows = Float.parseFloat(g[5]);
            gr.highlights = Float.parseFloat(g[6]); gr.vignette = Float.parseFloat(g[7]);
            gr.logFix = Integer.parseInt(g[8]) != 0;
            e.grade = gr;
            List<Key> keys = new ArrayList<>();
            if (p.length > 4) {
                for (String ks : p[4].split(";")) {
                    if (ks.isEmpty()) continue;
                    String[] f = ks.split(",");
                    keys.add(new Key(Long.parseLong(f[0]), Float.parseFloat(f[1]), Float.parseFloat(f[2]),
                            Float.parseFloat(f[3]), Float.parseFloat(f[4])));
                }
            }
            e.keys = Collections.unmodifiableList(keys);
        } catch (Exception ignored) {
            return new EditState();
        }
        return e;
    }
}
