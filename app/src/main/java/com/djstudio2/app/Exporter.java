package com.djstudio2.app;

import android.content.Context;
import android.graphics.SurfaceTexture;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLExt;
import android.opengl.EGLSurface;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.opengl.Matrix;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.ParcelFileDescriptor;
import android.view.Surface;

import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Renderelő: a forrásfájl lencséit hardveres dekóderekkel bontja ki, képkockánként
 * összevarrja és a szerkesztés szerint (vágás, kulcskockás kamera, kis bolygó, szín)
 * megrajzolja a GPU-n, majd hardveres kódolóval MP4-be írja. A hang (ha a sebesség 1×)
 * újrakódolás nélkül, veszteségmentesen kerül át.
 */
final class Exporter {

    static final class Settings {
        int width, height;
        boolean equirect;
        float fps = 30;
        float speed = 1;
        boolean hevc = true;
        int bitrate;
        boolean audio = true;
        // nézet kulcskockák nélkül (a renderelés indításakor látott kép)
        float yaw, pitch, fov = 90, planet;
    }

    interface Progress {
        void onProgress(float fraction);
    }

    static final class Cancelled extends Exception {
        Cancelled() { super("Megszakítva"); }
    }

    private static final int EGL_RECORDABLE_ANDROID = 0x3142;

    private final Context ctx;
    private final Uri src;
    private final EditState edit;
    private final Stitch.Params tpl;
    private final Settings s;
    private final AtomicBoolean cancel;
    private final Progress progress;

    // EGL
    private EGLDisplay dpy = EGL14.EGL_NO_DISPLAY;
    private EGLContext eglCtx = EGL14.EGL_NO_CONTEXT;
    private EGLSurface eglSurf = EGL14.EGL_NO_SURFACE;

    // lencsék
    private final List<Lens> lenses = new ArrayList<>();
    private final int[] tex = new int[2];
    private final float[][] texMat = {new float[16], new float[16]};
    private HandlerThread stThread;
    private final Object frameLock = new Object();

    // kódoló + muxer
    private MediaCodec encoder;
    private Surface encSurface;
    private MediaMuxer muxer;
    private int videoTrack = -1, audioTrack = -1;
    private boolean muxing;
    private final MediaCodec.BufferInfo encInfo = new MediaCodec.BufferInfo();
    private long framesWritten;

    // hang
    private MediaExtractor audioEx;
    private MediaFormat audioFmt;
    private ByteBuffer audioBuf;
    private boolean audioDone = true;

    private long inUs, outUs;
    private float srcFps = 30;

    private final class Lens {
        MediaExtractor ex;
        MediaCodec dec;
        SurfaceTexture st;
        Surface surface;
        boolean inEOS, outEOS;
        int held = -1;
        long heldPts;
        volatile boolean frameReady;
        final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    }

    Exporter(Context ctx, Uri src, EditState edit, Stitch.Params lensTemplate, Settings s,
             AtomicBoolean cancel, Progress progress) {
        this.ctx = ctx.getApplicationContext();
        this.src = src;
        this.edit = edit;
        this.tpl = lensTemplate;
        this.s = s;
        this.cancel = cancel;
        this.progress = progress;
    }

    static String mime(boolean hevc) {
        return hevc ? MediaFormat.MIMETYPE_VIDEO_HEVC : MediaFormat.MIMETYPE_VIDEO_AVC;
    }

    /** Megnézi, van-e hardveres kódoló ehhez a mérethez/fps-hez. null = rendben, különben a hiba szövege. */
    static String checkEncoder(boolean hevc, int w, int h, float fps) {
        String mime = mime(hevc);
        for (MediaCodecInfo ci : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (!ci.isEncoder()) continue;
            for (String t : ci.getSupportedTypes()) {
                if (!t.equalsIgnoreCase(mime)) continue;
                try {
                    MediaCodecInfo.VideoCapabilities vc = ci.getCapabilitiesForType(mime).getVideoCapabilities();
                    if (vc != null && vc.areSizeAndRateSupported(w, h, fps)) return null;
                } catch (Exception ignored) { }
            }
        }
        return "A telefon " + (hevc ? "HEVC" : "H.264") + " kódolója nem támogatja: " + w + "×" + h
                + " @" + Math.round(fps) + " fps";
    }

    /** Lefuttatja a renderelést a megadott kimeneti fájlba. Ugyanazon a szálon fut végig. */
    void run(FileDescriptor outFd) throws Exception {
        try {
            setup(outFd);
            loop();
            finish();
        } finally {
            release();
        }
    }

    // ---------------------------------------------------------------- beállítás

    private void setup(FileDescriptor outFd) throws Exception {
        Player.Probe pr = Player.probe(ctx, src, 2);
        long dur = pr.durationUs;
        inUs = Math.max(0, edit.inUs);
        outUs = edit.effectiveOut(dur);
        if (pr.tracks.get(0).fps > 1) srcFps = pr.tracks.get(0).fps;
        if (outUs <= inUs) throw new IOException("Üres vágási tartomány");

        // kódoló
        String mime = mime(s.hevc);
        MediaFormat ef = MediaFormat.createVideoFormat(mime, s.width, s.height);
        ef.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        ef.setInteger(MediaFormat.KEY_BIT_RATE, s.bitrate);
        ef.setInteger(MediaFormat.KEY_FRAME_RATE, Math.round(s.fps));
        ef.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        encoder = MediaCodec.createEncoderByType(mime);
        encoder.configure(ef, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        encSurface = encoder.createInputSurface();
        encoder.start();

        setupEgl();

        // lencse-textúrák és dekóderek
        GLES20.glGenTextures(2, tex, 0);
        stThread = new HandlerThread("export-frames");
        stThread.start();
        Handler h = new Handler(stThread.getLooper());
        for (int k = 0; k < 2; k++) {
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex[k]);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
            Matrix.setIdentityM(texMat[k], 0);
        }
        for (int k = 0; k < pr.tracks.size(); k++) {
            Player.TrackInfo t = pr.tracks.get(k);
            Player.pickDecoder(t, pr.tracks.size());
            Lens L = new Lens();
            L.ex = new MediaExtractor();
            try (ParcelFileDescriptor pfd = ctx.getContentResolver().openFileDescriptor(src, "r")) {
                if (pfd == null) throw new IOException("A forrásfájl nem nyitható meg");
                L.ex.setDataSource(pfd.getFileDescriptor());
            }
            L.ex.selectTrack(t.index);
            L.ex.seekTo(inUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
            L.st = new SurfaceTexture(tex[k]);
            final Lens lens = L;
            L.st.setOnFrameAvailableListener(st -> {
                synchronized (frameLock) {
                    lens.frameReady = true;
                    frameLock.notifyAll();
                }
            }, h);
            L.surface = new Surface(L.st);
            MediaFormat df = L.ex.getTrackFormat(t.index);
            L.dec = t.decoder != null ? MediaCodec.createByCodecName(t.decoder)
                    : MediaCodec.createDecoderByType(t.mime);
            try {
                df.setInteger(MediaFormat.KEY_PRIORITY, 1);
                df.setFloat(MediaFormat.KEY_OPERATING_RATE, 240f);
                L.dec.configure(df, L.surface, null, 0);
            } catch (Exception e) {
                L.dec.reset();
                L.dec.configure(L.ex.getTrackFormat(t.index), L.surface, null, 0);
            }
            L.dec.start();
            lenses.add(L);
        }

        // hang: csak 1× sebességnél, újrakódolás nélkül
        if (s.audio && Math.abs(s.speed - 1f) < 0.001f && pr.audioIndex >= 0) {
            audioEx = new MediaExtractor();
            try (ParcelFileDescriptor pfd = ctx.getContentResolver().openFileDescriptor(src, "r")) {
                if (pfd != null) audioEx.setDataSource(pfd.getFileDescriptor());
            }
            audioEx.selectTrack(pr.audioIndex);
            audioFmt = audioEx.getTrackFormat(pr.audioIndex);
            audioEx.seekTo(inUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
            int max = audioFmt.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)
                    ? audioFmt.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE) : 0;
            audioBuf = ByteBuffer.allocateDirect(Math.max(max, 1 << 20));
            audioDone = false;
        }

        muxer = new MediaMuxer(outFd, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

        // a lencse-paraméterek a szerkesztőben beállítottak
        tpl.textureCount = lenses.size();
        tpl.equirectOut = s.equirect;
        tpl.supersample = !s.equirect;
        tpl.grade = edit.grade;
    }

    private void setupEgl() {
        dpy = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
        int[] ver = new int[2];
        if (!EGL14.eglInitialize(dpy, ver, 0, ver, 1)) throw new RuntimeException("EGL init");
        int[] attr = {
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                EGL_RECORDABLE_ANDROID, 1,
                EGL14.EGL_NONE};
        EGLConfig[] cfg = new EGLConfig[1];
        int[] n = new int[1];
        if (!EGL14.eglChooseConfig(dpy, attr, 0, cfg, 0, 1, n, 0) || n[0] == 0) {
            throw new RuntimeException("Nincs megfelelő EGL konfiguráció");
        }
        eglCtx = EGL14.eglCreateContext(dpy, cfg[0], EGL14.EGL_NO_CONTEXT,
                new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
        eglSurf = EGL14.eglCreateWindowSurface(dpy, cfg[0], encSurface, new int[]{EGL14.EGL_NONE}, 0);
        if (!EGL14.eglMakeCurrent(dpy, eglSurf, eglSurf, eglCtx)) throw new RuntimeException("EGL makeCurrent");
    }

    // ---------------------------------------------------------------- fő ciklus

    private void loop() throws Exception {
        Stitch stitch = new Stitch();
        long frameDurOut = (long) (1_000_000.0 / s.fps);
        // két lencse pts-e a képkocka-idő 60%-án belül = ugyanaz a pillanat
        long halfSrc = (long) (0.6e6 / (srcFps > 1 ? srcFps : 30f));
        long nextOutUs = 0;
        float[] cam = new float[4];
        int seed = 0;
        long lastProgressNs = 0;

        while (true) {
            if (cancel.get()) throw new Cancelled();
            for (Lens L : lenses) feed(L);
            boolean waiting = false;
            for (Lens L : lenses) {
                if (L.held < 0 && !L.outEOS) {
                    int idx = L.dec.dequeueOutputBuffer(L.info, 10_000);
                    if (idx >= 0) {
                        if ((L.info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            L.dec.releaseOutputBuffer(idx, false);
                            L.outEOS = true;
                        } else {
                            L.held = idx;
                            L.heldPts = L.info.presentationTimeUs;
                        }
                    }
                }
                if (L.held < 0) waiting = true;
            }
            boolean anyEOS = false;
            for (Lens L : lenses) if (L.outEOS && L.held < 0) anyEOS = true;
            if (anyEOS) break;
            if (waiting) { drainEncoder(false); continue; }

            // a két lencse összepárosítása
            if (lenses.size() == 2) {
                Lens a = lenses.get(0), b = lenses.get(1);
                long d = a.heldPts - b.heldPts;
                if (Math.abs(d) > halfSrc) {
                    Lens early = d < 0 ? a : b;
                    early.dec.releaseOutputBuffer(early.held, false);
                    early.held = -1;
                    continue;
                }
            }
            long pts = lenses.get(0).heldPts;
            if (pts > outUs) break;
            long outPts = (long) ((pts - inUs) / s.speed);
            boolean emit = pts >= inUs - 1000 && outPts >= nextOutUs - frameDurOut / 4;
            if (!emit) {
                for (Lens L : lenses) { L.dec.releaseOutputBuffer(L.held, false); L.held = -1; }
                continue;
            }
            outPts = Math.max(0, outPts);

            // képkockák a textúrákba
            for (Lens L : lenses) { L.frameReady = false; L.dec.releaseOutputBuffer(L.held, true); L.held = -1; }
            awaitFrames();
            for (int k = 0; k < lenses.size(); k++) {
                Lens L = lenses.get(k);
                L.st.updateTexImage();
                L.st.getTransformMatrix(texMat[k]);
            }

            // kamera ebben a pillanatban
            Stitch.Params p = tpl;
            if (s.equirect) {
                float yaw = edit.sample(pts, cam) ? cam[0] : s.yaw;
                Stitch.yawPitch(yaw, 0, p.rotCM);
                p.planet = 0;
                p.fovDeg = 90;
            } else {
                if (!edit.sample(pts, cam)) { cam[0] = s.yaw; cam[1] = s.pitch; cam[2] = s.fov; cam[3] = s.planet; }
                Stitch.yawPitch(cam[0], cam[1], p.rotCM);
                p.fovDeg = cam[2];
                p.planet = cam[3];
            }
            p.seed = (seed++ & 63) * 0.618f;

            drainEncoder(false);
            GLES20.glViewport(0, 0, s.width, s.height);
            GLES20.glClearColor(0, 0, 0, 1);
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
            stitch.draw(p, tex[0], tex[1], texMat[0], texMat[1], s.width, s.height);
            EGLExt.eglPresentationTimeANDROID(dpy, eglSurf, outPts * 1000L);
            EGL14.eglSwapBuffers(dpy, eglSurf);
            framesWritten++;
            while (nextOutUs <= outPts) nextOutUs += frameDurOut;

            drainEncoder(false);
            writeAudioUntil(outPts);

            long now = System.nanoTime();
            if (now - lastProgressNs > 200_000_000L) {
                lastProgressNs = now;
                progress.onProgress((float) (pts - inUs) / (outUs - inUs));
            }
        }
        if (framesWritten == 0) throw new IOException("Nem keletkezett egyetlen képkocka sem");
    }

    private void feed(Lens L) {
        for (int n = 0; n < 4 && !L.inEOS; n++) {
            int idx = L.dec.dequeueInputBuffer(0);
            if (idx < 0) return;
            ByteBuffer buf = L.dec.getInputBuffer(idx);
            int size = buf == null ? -1 : L.ex.readSampleData(buf, 0);
            long t = L.ex.getSampleTime();
            if (size < 0 || t > outUs + 500_000) {
                L.dec.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                L.inEOS = true;
            } else {
                L.dec.queueInputBuffer(idx, 0, size, t, 0);
                L.ex.advance();
            }
        }
    }

    private void awaitFrames() throws IOException {
        long deadline = System.nanoTime() + 3_000_000_000L;
        synchronized (frameLock) {
            while (true) {
                boolean all = true;
                for (Lens L : lenses) if (!L.frameReady) all = false;
                if (all) return;
                long left = deadline - System.nanoTime();
                if (left <= 0) throw new IOException("A dekóder nem adott képkockát (időtúllépés)");
                try {
                    frameLock.wait(Math.max(1, left / 1_000_000L));
                } catch (InterruptedException e) {
                    throw new IOException("megszakítva");
                }
            }
        }
    }

    private void drainEncoder(boolean endOfStream) {
        long deadline = System.nanoTime() + 5_000_000_000L;
        while (true) {
            int idx = encoder.dequeueOutputBuffer(encInfo, endOfStream ? 10_000 : 0);
            if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream || System.nanoTime() > deadline) return;
                continue;
            }
            if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (!muxing) {
                    videoTrack = muxer.addTrack(encoder.getOutputFormat());
                    if (audioFmt != null) {
                        try {
                            audioTrack = muxer.addTrack(audioFmt);
                        } catch (Exception e) {
                            audioTrack = -1;
                            audioDone = true;
                        }
                    }
                    muxer.start();
                    muxing = true;
                }
                continue;
            }
            if (idx < 0) continue;
            ByteBuffer out = encoder.getOutputBuffer(idx);
            if ((encInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) encInfo.size = 0;
            if (encInfo.size > 0 && muxing && out != null) {
                out.position(encInfo.offset);
                out.limit(encInfo.offset + encInfo.size);
                muxer.writeSampleData(videoTrack, out, encInfo);
            }
            encoder.releaseOutputBuffer(idx, false);
            if ((encInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
        }
    }

    private void writeAudioUntil(long outLimitUs) {
        if (audioDone || !muxing || audioTrack < 0) return;
        MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo();
        while (true) {
            long t = audioEx.getSampleTime();
            if (t < 0 || t > outUs) { audioDone = true; return; }
            if (t < inUs) { audioEx.advance(); continue; }
            long ot = t - inUs;
            if (ot > outLimitUs) return;
            audioBuf.clear();
            int size = audioEx.readSampleData(audioBuf, 0);
            if (size < 0) { audioDone = true; return; }
            bi.set(0, size, ot, (audioEx.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                    ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
            muxer.writeSampleData(audioTrack, audioBuf, bi);
            audioEx.advance();
        }
    }

    private void finish() {
        encoder.signalEndOfInputStream();
        drainEncoder(true);
        writeAudioUntil(Long.MAX_VALUE);
        if (muxing) {
            muxer.stop();
            muxing = false;
        }
    }

    private void release() {
        for (Lens L : lenses) {
            try { L.dec.stop(); } catch (Exception ignored) { }
            try { L.dec.release(); } catch (Exception ignored) { }
            try { L.ex.release(); } catch (Exception ignored) { }
            try { L.surface.release(); } catch (Exception ignored) { }
            try { L.st.release(); } catch (Exception ignored) { }
        }
        lenses.clear();
        if (stThread != null) stThread.quitSafely();
        if (audioEx != null) try { audioEx.release(); } catch (Exception ignored) { }
        if (encoder != null) {
            try { encoder.stop(); } catch (Exception ignored) { }
            try { encoder.release(); } catch (Exception ignored) { }
        }
        if (muxer != null) {
            try { if (muxing) muxer.stop(); } catch (Exception ignored) { }
            try { muxer.release(); } catch (Exception ignored) { }
        }
        if (dpy != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(dpy, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            if (eglSurf != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(dpy, eglSurf);
            if (eglCtx != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(dpy, eglCtx);
            EGL14.eglReleaseThread();
            EGL14.eglTerminate(dpy);
        }
        if (encSurface != null) encSurface.release();
    }
}
