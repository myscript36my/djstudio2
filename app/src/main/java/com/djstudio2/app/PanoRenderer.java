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

    static final int MODE_EQUIRECT = Stitch.MODE_EQUIRECT;
    static final int MODE_DUAL = Stitch.MODE_DUAL;
    static final int MODE_SBS = Stitch.MODE_SBS;
    static final int MODE_FLAT = Stitch.MODE_FLAT;

    /** Szerkesztő: lejátszás közben a kulcskockák vezetik a kamerát. Vissza: {yaw, pitch, fov, planet}. */
    interface ViewDriver {
        boolean drive(float[] out);
    }

    // Nézet (bármely szálról állítható)
    volatile int mode = MODE_FLAT;
    volatile int textureCount = 1;
    volatile float videoAspect = 16f / 9f;
    volatile float yawDeg = 0, pitchDeg = 0, fovDeg = 90;
    volatile float planet = 0;
    volatile boolean supersample = true;
    volatile EditState.Grade grade;
    volatile ViewDriver driver;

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
    /** A ténylegesen látott irány (giroszkóppal is): kulcskocka felvételéhez. */
    volatile float viewYaw, viewPitch;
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
    private final Stitch.Params params = new Stitch.Params();
    private final float[] drv = new float[4];
    private Stitch stitch;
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
        stitch = new Stitch();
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

        boolean driven = false;
        ViewDriver d = driver;
        if (d != null && d.drive(drv)) {
            yawDeg = drv[0];
            pitchDeg = drv[1];
            fovDeg = drv[2];
            planet = drv[3];
            driven = true;
        }
        computeRotation(driven);

        Stitch.Params p = params;
        p.mode = mode;
        p.textureCount = textureCount;
        p.videoAspect = videoAspect;
        p.fovDeg = fovDeg;
        p.planet = planet;
        p.equirectOut = false;
        p.lensFovDeg = lensFovDeg;
        p.circleScale = circleScale;
        p.blendDeg = blendDeg;
        p.frontRollDeg = frontRollDeg;
        p.backRollDeg = backRollDeg;
        p.swapLenses = swapLenses;
        p.supersample = supersample;
        p.seed = (frameNo++ & 63) * 0.618f;
        p.grade = grade;
        stitch.draw(p, tex[0], tex[1], texMat[0], texMat[1], viewW, viewH);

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
    private void computeRotation(boolean driven) {
        double y = Math.toRadians(yawDeg);
        float c = (float) Math.cos(y), s = (float) Math.sin(y);
        float[] ry = {c, 0, s, 0, 1, 0, -s, 0, c};
        float[] b;
        if (gyro && !driven) {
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
        Stitch.toColumnMajor(rotRM, params.rotCM);
        float fx = -rotRM[2], fy = -rotRM[5], fz = -rotRM[8];
        viewYaw = (float) Math.toDegrees(Math.atan2(-fx, -fz));
        viewPitch = (float) Math.toDegrees(Math.asin(Math.max(-1f, Math.min(1f, fy))));
    }

}
