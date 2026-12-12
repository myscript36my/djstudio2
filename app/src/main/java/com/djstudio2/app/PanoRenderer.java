package com.djstudio2.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.Matrix;
import android.os.Build;
import android.os.PerformanceHintManager;
import android.util.Log;
import android.view.Surface;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/**
 * GPU-s megjelenítő. A dekóderek közvetlenül két külső (OES) textúrába írnak,
 * a varrás (dual fisheye → gömb) és a nézet vetítése egyetlen fragment shaderben történik,
 * minden képernyőfrissítéskor (120 Hz) – a teljes felbontású képkockákból.
 *
 * Csúcskategóriás GPU-ra hangolva:
 *  - 4× forgatott rácsos élsimítás (minden képpontra 4 irányt számol), így a 8K-s
 *    forrás lekicsinyítve sem vibrál körbenézéskor;
 *  - a két lencse képkockái mindig együtt cserélődnek, nincs „elcsúszó” varrat;
 *  - giroszkópos nézet, ADPF teljesítmény-jelzés a rendszernek.
 */
final class PanoRenderer implements GLSurfaceView.Renderer {

    interface SurfaceListener {
        void onSurfacesCreated(Surface[] surfaces);
    }

    interface SnapshotCallback {
        void onSnapshot(Bitmap bmp);
    }

    static final int MODE_EQUIRECT = 0;
    static final int MODE_DUAL = 1;
    static final int MODE_SBS = 2;
    static final int MODE_FLAT = 3;

    // Nézet (bármely szálról állítható)
    volatile int mode = MODE_FLAT;
    volatile int textureCount = 1;
    volatile float videoAspect = 16f / 9f;
    volatile float yawDeg = 0, pitchDeg = 0, fovDeg = 90;
    volatile boolean supersample = true;

    /** Giroszkópos nézet: a telefon iránya (sorfolytonos 3×3, a panoráma koordinátáiban). */
    volatile boolean gyro = false;
    volatile float[] sensorRot = {1, 0, 0, 0, 1, 0, 0, 0, 1};

    // Lencse-paraméterek
    volatile float lensFovDeg = 195f;
    volatile float circleScale = 1.0f;
    volatile float blendDeg = 3f;
    volatile float frontRollDeg = 0f, backRollDeg = 0f;
    volatile boolean swapLenses = false;

    // Mérések az Info panelhez
    volatile float renderFps;
    volatile String gpuName = "";
    volatile int lensSyncWaits;

    private final Context ctx;
    private final SurfaceListener listener;
    private final SurfaceTexture[] st = new SurfaceTexture[2];
    private SurfaceTexture[] stale;
    private final int[] tex = new int[2];
    private final float[][] texMat = {new float[16], new float[16]};
    private final AtomicBoolean[] avail = {new AtomicBoolean(), new AtomicBoolean()};
    private final AtomicReference<SnapshotCallback> snapshotReq = new AtomicReference<>();
    private final float[] rotRM = new float[9];
    private final float[] rotCM = new float[9];
    private final FloatBuffer quad;
    private int program, aPos;
    private int uT0, uT1, uM0, uM1, uRot, uTanHalf, uAspect, uMode, uCount, uVidAspect,
            uHalfFov, uLens, uCircle, uPix, uSS, uSeed;
    private int viewW = 1, viewH = 1;

    private long waitStartNs;
    private long fpsWindowStart;
    private int fpsFrames;
    private int frameNo;
    private Object hintSession; // PerformanceHintManager.Session (API 31+)
    private long targetFrameNs = 8_333_333L;

    PanoRenderer(Context ctx, SurfaceListener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
        float[] v = {-1, -1, 1, -1, -1, 1, 1, 1};
        quad = ByteBuffer.allocateDirect(v.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        quad.put(v).position(0);
    }

    void setTargetRefreshRate(float hz) {
        if (hz > 1) targetFrameNs = (long) (1e9 / hz);
    }

    void requestSnapshot(SnapshotCallback cb) {
        snapshotReq.set(cb);
    }

    @Override
    public void onSurfaceCreated(GL10 gl, EGLConfig config) {
        if (st[0] != null) stale = new SurfaceTexture[]{st[0], st[1]};
        GLES20.glGenTextures(2, tex, 0);
        Surface[] surfaces = new Surface[2];
        for (int i = 0; i < 2; i++) {
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex[i]);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
            st[i] = new SurfaceTexture(tex[i]);
            final int k = i;
            st[i].setOnFrameAvailableListener(s -> avail[k].set(true));
            Matrix.setIdentityM(texMat[i], 0);
            surfaces[i] = new Surface(st[i]);
        }
        avail[0].set(false);
        avail[1].set(false);
        buildProgram();
        String r = GLES20.glGetString(GLES20.GL_RENDERER);
        gpuName = r != null ? r : "";
        try {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DISPLAY);
        } catch (Exception ignored) { }
        createHintSession();
        listener.onSurfacesCreated(surfaces);
    }

    private void createHintSession() {
        if (Build.VERSION.SDK_INT < 31 || hintSession != null) return;
        try {
            PerformanceHintManager phm = ctx.getSystemService(PerformanceHintManager.class);
            if (phm != null) {
                hintSession = phm.createHintSession(new int[]{android.os.Process.myTid()}, targetFrameNs);
            }
        } catch (Exception e) {
            hintSession = null;
        }
    }

    /** Egy korábbi GL-kontextus felületeit szabadítja fel (a régi lejátszó leállítása után). */
    void releaseStale() {
        if (stale == null) return;
        for (SurfaceTexture s : stale) if (s != null) s.release();
        stale = null;
    }

    @Override
    public void onSurfaceChanged(GL10 gl, int width, int height) {
        viewW = Math.max(1, width);
        viewH = Math.max(1, height);
        GLES20.glViewport(0, 0, viewW, viewH);
    }

    private void update(int i) {
        avail[i].set(false);
        try {
            st[i].updateTexImage();
            st[i].getTransformMatrix(texMat[i]);
        } catch (Exception e) {
            Log.w("PanoRenderer", "updateTexImage", e);
        }
    }

    /**
     * A két lencse kockáit csak együtt cseréli: ha az egyik már megjött, de a másik még
     * nem, legfeljebb 25 ms-ig vár rá – így a varratnál sosem találkozik két különböző pillanat.
     */
    private void latchFrames(long now) {
        boolean a0 = avail[0].get(), a1 = avail[1].get();
        if (textureCount < 2 || mode != MODE_DUAL) {
            if (a0) update(0);
            if (a1) update(1);
            waitStartNs = 0;
            return;
        }
        if (a0 && a1) {
            update(0);
            update(1);
            waitStartNs = 0;
        } else if (a0 || a1) {
            if (waitStartNs == 0) {
                waitStartNs = now;
                lensSyncWaits++;
            } else if (now - waitStartNs > 25_000_000L) {
                if (a0) update(0);
                if (a1) update(1);
                waitStartNs = 0;
            }
        }
    }

    @Override
    public void onDrawFrame(GL10 gl) {
        long t0 = System.nanoTime();
        latchFrames(t0);

        GLES20.glClearColor(0, 0, 0, 1);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        GLES20.glUseProgram(program);

        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex[0]);
        GLES20.glUniform1i(uT0, 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex[1]);
        GLES20.glUniform1i(uT1, 1);
        GLES20.glUniformMatrix4fv(uM0, 1, false, texMat[0], 0);
        GLES20.glUniformMatrix4fv(uM1, 1, false, texMat[1], 0);

        computeRotation();
        GLES20.glUniformMatrix3fv(uRot, 1, false, rotCM, 0);
        GLES20.glUniform1f(uTanHalf, (float) Math.tan(Math.toRadians(fovDeg) / 2));
        GLES20.glUniform1f(uAspect, (float) viewW / viewH);
        GLES20.glUniform1f(uMode, mode);
        GLES20.glUniform1f(uCount, textureCount);
        GLES20.glUniform1f(uVidAspect, videoAspect);
        GLES20.glUniform1f(uHalfFov, (float) Math.toRadians(lensFovDeg) / 2f);
        GLES20.glUniform4f(uLens,
                (float) Math.toRadians(frontRollDeg),
                (float) Math.toRadians(backRollDeg),
                swapLenses ? 1f : 0f,
                (float) Math.toRadians(Math.max(0.01f, blendDeg)));
        GLES20.glUniform1f(uCircle, circleScale);
        GLES20.glUniform2f(uPix, 2f / viewW, 2f / viewH);
        GLES20.glUniform1f(uSS, supersample ? 1f : 0f);
        GLES20.glUniform1f(uSeed, (frameNo++ & 63) * 0.618f);

        GLES20.glEnableVertexAttribArray(aPos);
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quad);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);

        SnapshotCallback cb = snapshotReq.getAndSet(null);
        if (cb != null) readSnapshot(cb);

        long t1 = System.nanoTime();
        reportWork(t1 - t0);
        fpsFrames++;
        if (fpsWindowStart == 0) fpsWindowStart = t1;
        if (t1 - fpsWindowStart >= 1_000_000_000L) {
            renderFps = fpsFrames * 1e9f / (t1 - fpsWindowStart);
            fpsFrames = 0;
            fpsWindowStart = t1;
        }
    }

    private void reportWork(long ns) {
        if (Build.VERSION.SDK_INT < 31 || hintSession == null) return;
        try {
            PerformanceHintManager.Session s = (PerformanceHintManager.Session) hintSession;
            s.updateTargetWorkDuration(targetFrameNs);
            s.reportActualWorkDuration(Math.max(1, ns));
        } catch (Exception ignored) { }
    }

    private void readSnapshot(SnapshotCallback cb) {
        int w = viewW, h = viewH;
        ByteBuffer buf = ByteBuffer.allocateDirect(w * h * 4).order(ByteOrder.nativeOrder());
        GLES20.glReadPixels(0, 0, w, h, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf);
        buf.rewind();
        Bitmap raw = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        raw.copyPixelsFromBuffer(buf);
        android.graphics.Matrix flip = new android.graphics.Matrix();
        flip.preScale(1f, -1f);
        Bitmap out = Bitmap.createBitmap(raw, 0, 0, w, h, flip, false);
        raw.recycle();
        cb.onSnapshot(out);
    }

    /** Nézet forgatás: érintésnél Ry(yaw)·Rx(pitch), giroszkópnál Ry(yaw)·telefon-irány. */
    private void computeRotation() {
        double y = Math.toRadians(yawDeg);
        float c = (float) Math.cos(y), s = (float) Math.sin(y);
        float[] ry = {c, 0, s, 0, 1, 0, -s, 0, c};
        float[] b;
        if (gyro) {
            b = sensorRot;
        } else {
            double p = Math.toRadians(pitchDeg);
            float cp = (float) Math.cos(p), sp = (float) Math.sin(p);
            b = new float[]{1, 0, 0, 0, cp, -sp, 0, sp, cp};
        }
        for (int r = 0; r < 3; r++) {
            for (int k = 0; k < 3; k++) {
                rotRM[r * 3 + k] = ry[r * 3] * b[k] + ry[r * 3 + 1] * b[3 + k] + ry[r * 3 + 2] * b[6 + k];
            }
        }
        // GLES2: oszlopfolytonos feltöltés
        for (int r = 0; r < 3; r++) for (int k = 0; k < 3; k++) rotCM[k * 3 + r] = rotRM[r * 3 + k];
    }

    private static final String VS =
            "attribute vec2 aPos;\n" +
            "varying vec2 vPos;\n" +
            "void main(){ vPos = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }\n";

    private static final String FS =
            "#extension GL_OES_EGL_image_external : require\n" +
            "precision highp float;\n" +
            "uniform samplerExternalOES uT0;\n" +
            "uniform samplerExternalOES uT1;\n" +
            "uniform mat4 uM0;\n" +
            "uniform mat4 uM1;\n" +
            "uniform mat3 uRot;\n" +
            "uniform float uTanHalf, uAspect, uMode, uCount, uVidAspect, uHalfFov, uCircle, uSS, uSeed;\n" +
            "uniform vec2 uPix;\n" +
            "uniform vec4 uLens;\n" +   // x: első forgatás, y: hátsó forgatás, z: csere, w: átmenet
            "varying vec2 vPos;\n" +
            "const float PI = 3.14159265;\n" +
            "vec4 tex0(vec2 uv){ return texture2D(uT0, (uM0 * vec4(uv, 0.0, 1.0)).xy); }\n" +
            "vec4 tex1(vec2 uv){ return texture2D(uT1, (uM1 * vec4(uv, 0.0, 1.0)).xy); }\n" +
            "vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x - s*p.y, s*p.x + c*p.y); }\n" +
            // Ekvidisztáns fisheye: a lencse a -Z felé néz, a képkör kitölti a négyzetet.
            "vec2 fishUV(vec3 d, float roll){\n" +
            "  float th = acos(clamp(-d.z, -1.0, 1.0));\n" +
            "  float l = length(d.xy);\n" +
            "  vec2 n = l > 1e-6 ? d.xy / l : vec2(0.0);\n" +
            "  vec2 p = n * (th / uHalfFov) * 0.5 * uCircle;\n" +
            "  return clamp(rot2(p, roll) + 0.5, 0.0005, 0.9995);\n" +
            "}\n" +
            "vec4 sphere(vec3 d){\n" +
            "  if (uMode < 0.5) {\n" +                           // ekvirektanguláris 360
            "    float lon = atan(d.x, -d.z);\n" +
            "    float lat = asin(clamp(d.y, -1.0, 1.0));\n" +
            "    return tex0(vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5));\n" +
            "  }\n" +
            "  vec3 dB = vec3(-d.x, d.y, -d.z);\n" +              // hátsó lencse: 180°-kal elforgatva
            "  float thF = acos(clamp(-d.z, -1.0, 1.0));\n" +
            "  float w = smoothstep(PI * 0.5 - uLens.w, PI * 0.5 + uLens.w, thF);\n" +
            "  bool sw = uLens.z > 0.5;\n" +
            "  vec4 cF = vec4(0.0); vec4 cB = vec4(0.0);\n" +
            "  if (uMode < 1.5) {\n" +                           // két külön sáv (OSV)
            "    if (w < 1.0) { vec2 a = fishUV(d, uLens.x);  cF = sw ? tex1(a) : tex0(a); }\n" +
            "    if (w > 0.0) { vec2 b = fishUV(dB, uLens.y); cB = sw ? tex0(b) : tex1(b); }\n" +
            "  } else {\n" +                                     // egy képen egymás mellett
            "    float oF = sw ? 0.5 : 0.0;\n" +
            "    if (w < 1.0) { vec2 a = fishUV(d, uLens.x);  cF = tex0(vec2(a.x * 0.5 + oF, a.y)); }\n" +
            "    if (w > 0.0) { vec2 b = fishUV(dB, uLens.y); cB = tex0(vec2(b.x * 0.5 + 0.5 - oF, b.y)); }\n" +
            "  }\n" +
            "  return mix(cF, cB, w);\n" +
            "}\n" +
            "vec3 dirAt(vec2 p){ return normalize(uRot * vec3(p.x * uTanHalf * uAspect, p.y * uTanHalf, -1.0)); }\n" +
            "void main(){\n" +
            "  if (uMode > 2.5) {\n" +                           // lapos / nyers nézet
            "    vec2 q = vPos * 0.5;\n" +
            "    float A = uVidAspect * (uCount > 1.5 ? 2.0 : 1.0);\n" +
            "    if (uAspect > A) q.x *= uAspect / A; else q.y *= A / uAspect;\n" +
            "    q += 0.5;\n" +
            "    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }\n" +
            "    if (uCount > 1.5) gl_FragColor = q.x < 0.5 ? tex0(vec2(q.x * 2.0, q.y)) : tex1(vec2(q.x * 2.0 - 1.0, q.y));\n" +
            "    else gl_FragColor = tex0(q);\n" +
            "    return;\n" +
            "  }\n" +
            "  vec4 c;\n" +
            "  if (uSS > 0.5) {\n" +                             // 4× forgatott rácsos élsimítás
            "    vec2 o1 = vec2( 0.125,  0.375) * uPix;\n" +
            "    vec2 o2 = vec2(-0.375,  0.125) * uPix;\n" +
            "    c = 0.25 * (sphere(dirAt(vPos + o1)) + sphere(dirAt(vPos - o1))\n" +
            "              + sphere(dirAt(vPos + o2)) + sphere(dirAt(vPos - o2)));\n" +
            "  } else {\n" +
            "    c = sphere(dirAt(vPos));\n" +
            "  }\n" +
            // finom zaj a sávosodás ellen (égbolt, D-Log felvételek színátmenetei)
            "  float n = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453);\n" +
            "  gl_FragColor = vec4(c.rgb + (n - 0.5) / 255.0, 1.0);\n" +
            "}\n";

    private void buildProgram() {
        int vs = compile(GLES20.GL_VERTEX_SHADER, VS);
        int fs = compile(GLES20.GL_FRAGMENT_SHADER, FS);
        program = GLES20.glCreateProgram();
        GLES20.glAttachShader(program, vs);
        GLES20.glAttachShader(program, fs);
        GLES20.glLinkProgram(program);
        int[] ok = new int[1];
        GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) Log.e("PanoRenderer", "link: " + GLES20.glGetProgramInfoLog(program));
        aPos = GLES20.glGetAttribLocation(program, "aPos");
        uT0 = GLES20.glGetUniformLocation(program, "uT0");
        uT1 = GLES20.glGetUniformLocation(program, "uT1");
        uM0 = GLES20.glGetUniformLocation(program, "uM0");
        uM1 = GLES20.glGetUniformLocation(program, "uM1");
        uRot = GLES20.glGetUniformLocation(program, "uRot");
        uTanHalf = GLES20.glGetUniformLocation(program, "uTanHalf");
        uAspect = GLES20.glGetUniformLocation(program, "uAspect");
        uMode = GLES20.glGetUniformLocation(program, "uMode");
        uCount = GLES20.glGetUniformLocation(program, "uCount");
        uVidAspect = GLES20.glGetUniformLocation(program, "uVidAspect");
        uHalfFov = GLES20.glGetUniformLocation(program, "uHalfFov");
        uLens = GLES20.glGetUniformLocation(program, "uLens");
        uCircle = GLES20.glGetUniformLocation(program, "uCircle");
        uPix = GLES20.glGetUniformLocation(program, "uPix");
        uSS = GLES20.glGetUniformLocation(program, "uSS");
        uSeed = GLES20.glGetUniformLocation(program, "uSeed");
    }

    private static int compile(int type, String src) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, src);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) Log.e("PanoRenderer", "shader: " + GLES20.glGetShaderInfoLog(s));
        return s;
    }
}
