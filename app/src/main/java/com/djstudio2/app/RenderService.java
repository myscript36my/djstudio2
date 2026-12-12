package com.djstudio2.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.provider.MediaStore;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.channels.FileChannel;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Renderelő szolgáltatás: a sorba állított munkákat egymás után, a háttérben készíti el
 * (kikapcsolt képernyővel és az appból kilépve is), értesítésben mutatja a haladást.
 * A kész videók a Filmek/DJStudio2 mappába kerülnek.
 */
public class RenderService extends Service {

    enum State { WAITING, RUNNING, DONE, FAILED, CANCELLED }

    static final class Job {
        final int id;
        final String title;
        final Uri src;
        final String editSer;
        final Stitch.Params lens;
        final Exporter.Settings settings;
        final AtomicBoolean cancel = new AtomicBoolean();
        volatile State state = State.WAITING;
        volatile float progress;
        volatile String message = "";
        volatile Uri output;
        volatile long startedMs, finishedMs;

        Job(int id, String title, Uri src, String editSer, Stitch.Params lens, Exporter.Settings s) {
            this.id = id;
            this.title = title;
            this.src = src;
            this.editSer = editSer;
            this.lens = lens;
            this.settings = s;
        }
    }

    private static final List<Job> JOBS = new ArrayList<>();
    private static int nextId = 1;
    private static final String CHANNEL = "render";
    private static final int NOTIF_ID = 42;

    static synchronized List<Job> jobs() {
        return new ArrayList<>(JOBS);
    }

    static synchronized boolean busy() {
        for (Job j : JOBS) if (j.state == State.WAITING || j.state == State.RUNNING) return true;
        return false;
    }

    static synchronized void clearFinished() {
        JOBS.removeIf(j -> j.state != State.WAITING && j.state != State.RUNNING);
    }

    static void enqueue(Context ctx, String title, Uri src, EditState edit, Stitch.Params lens, Exporter.Settings s) {
        synchronized (RenderService.class) {
            JOBS.add(new Job(nextId++, title, src, edit.serialize(), lens, s));
        }
        Intent i = new Intent(ctx, RenderService.class);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    private static synchronized Job nextWaiting() {
        for (Job j : JOBS) if (j.state == State.WAITING) return j;
        return null;
    }

    private Thread worker;
    private PowerManager.WakeLock wake;
    private NotificationManager nm;

    @Override
    public void onCreate() {
        super.onCreate();
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Renderelés", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = notification("Renderelés indul…", 0, true);
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID, n);
        }
        if (worker == null || !worker.isAlive()) {
            worker = new Thread(this::work, "render");
            worker.setPriority(Thread.MAX_PRIORITY);
            worker.start();
        }
        return START_NOT_STICKY;
    }

    private void work() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "djstudio2:render");
        wake.acquire(12 * 60 * 60 * 1000L);
        try {
            Job j;
            while ((j = nextWaiting()) != null) run(j);
        } finally {
            if (wake.isHeld()) wake.release();
            int done = 0, failed = 0;
            for (Job x : jobs()) {
                if (x.state == State.DONE) done++;
                else if (x.state == State.FAILED) failed++;
            }
            stopForeground(true);
            String t = done + " videó elkészült" + (failed > 0 ? ", " + failed + " hiba" : "");
            nm.notify(NOTIF_ID + 1, notification(t, 1, false));
            stopSelf();
        }
    }

    private void run(Job j) {
        j.state = State.RUNNING;
        j.startedMs = System.currentTimeMillis();
        Uri out = null;
        ParcelFileDescriptor pfd = null;
        try {
            String name = "DJStudio2_" + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date())
                    + (j.settings.equirect ? "_360" : "") + ".mp4";
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Video.Media.DISPLAY_NAME, name);
            cv.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
            if (Build.VERSION.SDK_INT >= 29) {
                cv.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/DJStudio2");
                cv.put(MediaStore.Video.Media.IS_PENDING, 1);
            }
            out = getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cv);
            if (out == null) throw new Exception("A kimeneti fájl nem hozható létre");
            j.output = out;
            pfd = getContentResolver().openFileDescriptor(out, "rw");
            if (pfd == null) throw new Exception("A kimeneti fájl nem nyitható meg");

            EditState edit = EditState.parse(j.editSer);
            long[] lastNotify = {0};
            Exporter ex = new Exporter(this, j.src, edit, j.lens, j.settings, j.cancel, f -> {
                j.progress = Math.max(0, Math.min(1, f));
                long now = System.currentTimeMillis();
                if (now - lastNotify[0] > 1000) {
                    lastNotify[0] = now;
                    nm.notify(NOTIF_ID, notification(j.title + " – " + Math.round(j.progress * 100) + "%",
                            j.progress, true));
                }
            });
            ex.run(pfd.getFileDescriptor());

            if (j.settings.equirect) {
                try (FileChannel rc = new FileInputStream(pfd.getFileDescriptor()).getChannel();
                     FileChannel wc = new FileOutputStream(pfd.getFileDescriptor()).getChannel()) {
                    boolean ok = Spherical.inject(rc, wc);
                    if (!ok) j.message = "A 360°-os jelölést nem sikerült beírni";
                }
            }
            try { pfd.close(); } catch (Exception ignored) { }
            pfd = null;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Video.Media.IS_PENDING, 0);
                getContentResolver().update(out, done, null, null);
            }
            j.progress = 1;
            if (j.message.isEmpty()) j.message = "Mentve: Filmek/DJStudio2/" + name;
            j.state = State.DONE;
        } catch (Exporter.Cancelled c) {
            j.state = State.CANCELLED;
            j.message = "Megszakítva";
            deleteQuietly(out);
            j.output = null;
        } catch (Throwable t) {
            j.state = State.FAILED;
            j.message = t.getMessage() != null ? t.getMessage() : t.toString();
            deleteQuietly(out);
            j.output = null;
        } finally {
            if (pfd != null) try { pfd.close(); } catch (Exception ignored) { }
            j.finishedMs = System.currentTimeMillis();
        }
    }

    private void deleteQuietly(Uri u) {
        if (u == null) return;
        try { getContentResolver().delete(u, null, null); } catch (Exception ignored) { }
    }

    private Notification notification(String text, float progress, boolean ongoing) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle("DJ Studio 2 – renderelés")
                .setContentText(text)
                .setContentIntent(pi)
                .setOnlyAlertOnce(true)
                .setOngoing(ongoing);
        if (ongoing) b.setProgress(1000, Math.round(progress * 1000), false);
        return b.build();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
