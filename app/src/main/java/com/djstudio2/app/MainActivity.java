package com.djstudio2.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.Display;
import android.view.Gravity;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends Activity implements Player.Listener, SensorEventListener {

    private static final int REQ_OPEN = 1;
    private static final String[] MODE_NAMES = {
            "360° (ekvirektanguláris MP4)",
            "Dupla fisheye – 2 külön sáv (OSV)",
            "Dupla fisheye – egymás mellett",
            "Lapos / nyers kép"
    };
    private static final float[] SPEEDS = {0.25f, 0.5f, 0.75f, 1f, 1.5f, 2f};

    private final Handler ui = new Handler(Looper.getMainLooper());
    private GLSurfaceView glView;
    private PanoRenderer renderer;
    private Surface[] surfaces;
    private volatile Player player;

    private Uri currentUri;
    private String fileName = "";
    private Uri pendingUri;
    private long pendingStartUs;

    private View topBar, bottomBar;
    private LinearLayout editorPanel;
    private TimelineView timeline;
    private TextView editBtn, planetBtn;
    private volatile boolean editing;
    private EditState edit = new EditState();
    private long durationUs;
    private boolean pausedForRender;
    private long resumePosUs;
    private TextView playBtn, timeText, durText, infoText, hintText, modeBtn, gyroBtn, speedBtn, aaBtn;
    private SeekBar seekBar;
    private boolean userSeeking;
    private long lastScrubMs;
    private boolean showInfo;
    private SharedPreferences prefs;

    private float refreshHz = 60f;
    private SensorManager sensors;
    private Sensor rotSensor;
    private final float[] rotIn = new float[9];
    private boolean recenter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        prefs = getSharedPreferences("lens", MODE_PRIVATE);
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensors != null) {
            rotSensor = sensors.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
            if (rotSensor == null) rotSensor = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        }

        renderer = new PanoRenderer(this, s -> ui.post(() -> onSurfacesReady(s)));
        loadLensPrefs();
        renderer.supersample = prefs.getBoolean("aa", true);
        renderer.driver = out -> {
            Player p = player;
            return editing && p != null && p.isPlaying() && edit.sample(p.positionUs(), out);
        };
        selectHighestRefreshRate();

        glView = new GLSurfaceView(this);
        glView.setEGLContextClientVersion(2);
        glView.setPreserveEGLContextOnPause(true);
        glView.setRenderer(renderer);
        glView.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
        glView.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override public void surfaceCreated(SurfaceHolder h) { requestSurfaceFrameRate(h.getSurface()); }
            @Override public void surfaceChanged(SurfaceHolder h, int f, int w, int hh) { requestSurfaceFrameRate(h.getSurface()); }
            @Override public void surfaceDestroyed(SurfaceHolder h) { }
        });
        setupGestures();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addView(glView, new FrameLayout.LayoutParams(-1, -1));

        hintText = new TextView(this);
        hintText.setText("DJ Studio 2 – 360° lejátszó\n\nKoppints a „Megnyitás” gombra, és válassz\nOSV, LRF vagy MP4 fájlt.");
        hintText.setTextColor(Color.WHITE);
        hintText.setTextSize(18);
        hintText.setGravity(Gravity.CENTER);
        root.addView(hintText, new FrameLayout.LayoutParams(-1, -1));

        root.addView(buildTopBar(), new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setBackground(gradient(false));
        bottom.addView(buildEditorPanel(), new LinearLayout.LayoutParams(-1, -2));
        View controls = buildBottomBar();
        controls.setBackground(null);
        bottom.addView(controls, new LinearLayout.LayoutParams(-1, -2));
        bottomBar = bottom;
        root.addView(bottom, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));

        infoText = new TextView(this);
        infoText.setTextColor(Color.WHITE);
        infoText.setTextSize(12);
        infoText.setBackgroundColor(0x99000000);
        infoText.setPadding(dp(10), dp(8), dp(10), dp(8));
        infoText.setVisibility(View.GONE);
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START);
        ilp.topMargin = dp(64);
        ilp.leftMargin = dp(12);
        root.addView(infoText, ilp);

        setContentView(root);

        Intent i = getIntent();
        if (i != null && Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null) {
            pendingUri = i.getData();
        }
        ui.post(ticker);
    }

    // ---------- Kijelző: a legmagasabb frissítési frekvencia (pl. 120 Hz) ----------

    private void selectHighestRefreshRate() {
        Display d = getWindowManager().getDefaultDisplay();
        refreshHz = d.getRefreshRate();
        Display.Mode cur = d.getMode();
        Display.Mode best = cur;
        for (Display.Mode m : d.getSupportedModes()) {
            if (m.getPhysicalWidth() == cur.getPhysicalWidth()
                    && m.getPhysicalHeight() == cur.getPhysicalHeight()
                    && m.getRefreshRate() > best.getRefreshRate()) {
                best = m;
            }
        }
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.preferredDisplayModeId = best.getModeId();
        lp.preferredRefreshRate = best.getRefreshRate();
        getWindow().setAttributes(lp);
        refreshHz = Math.max(refreshHz, best.getRefreshRate());
        renderer.setTargetRefreshRate(refreshHz);
    }

    /** LTPO kijelzőnek jelezzük, hogy folyamatos, magas frekvenciájú képet adunk. */
    private void requestSurfaceFrameRate(Surface s) {
        if (Build.VERSION.SDK_INT < 30 || s == null || !s.isValid()) return;
        try {
            s.setFrameRate(refreshHz, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT);
        } catch (Exception ignored) { }
    }

    // ---------- Felület ----------

    private View buildTopBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(8), dp(8), dp(8));
        bar.addView(button("Megnyitás", v -> openPicker()));
        editBtn = button("Szerkesztés", v -> toggleEditor());
        bar.addView(editBtn);
        bar.addView(button("Renderelések", v -> showRenders()));
        modeBtn = button("Mód", v -> chooseMode());
        bar.addView(modeBtn);
        gyroBtn = button("Giroszkóp: ki", v -> toggleGyro());
        bar.addView(gyroBtn);
        speedBtn = button("1×", v -> chooseSpeed());
        bar.addView(speedBtn);
        bar.addView(button("Fotó", v -> snapshot()));
        aaBtn = button("", v -> toggleAA());
        updateAaBtn();
        bar.addView(aaBtn);
        bar.addView(button("Lencse", v -> lensDialog()));
        bar.addView(button("Info", v -> {
            showInfo = !showInfo;
            infoText.setVisibility(showInfo ? View.VISIBLE : View.GONE);
        }));
        bar.addView(button("Nézet ⟲", v -> resetView()));

        HorizontalScrollView sv = new HorizontalScrollView(this);
        sv.setHorizontalScrollBarEnabled(false);
        sv.setBackground(gradient(true));
        sv.addView(bar);
        topBar = sv;
        return sv;
    }

    private View buildBottomBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(12), dp(8), dp(12));
        bar.setBackground(gradient(false));

        bar.addView(button("−10", v -> skip(-10_000_000L)));
        playBtn = button("▶", v -> togglePlay());
        playBtn.setTextSize(22);
        bar.addView(playBtn);
        bar.addView(button("+10", v -> skip(10_000_000L)));

        timeText = label("0:00");
        bar.addView(timeText);
        seekBar = new SeekBar(this);
        bar.addView(seekBar, new LinearLayout.LayoutParams(0, -2, 1f));
        durText = label("0:00");
        bar.addView(durText);

        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean fromUser) {
                if (!fromUser) return;
                timeText.setText(fmt(p * 1000L));
                // Élő tekerés: húzás közben is mutatja a képet (a gyors dekóder bírja).
                long now = android.os.SystemClock.uptimeMillis();
                if (player != null && now - lastScrubMs > 60) {
                    lastScrubMs = now;
                    player.seekTo(p * 1000L);
                }
            }
            @Override public void onStartTrackingTouch(SeekBar s) { userSeeking = true; touchControls(); }
            @Override public void onStopTrackingTouch(SeekBar s) {
                userSeeking = false;
                if (player != null) player.seekTo(s.getProgress() * 1000L);
                touchControls();
            }
        });
        return bar;
    }

    private TextView button(String text, View.OnClickListener l) {
        TextView b = new TextView(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(15);
        b.setPadding(dp(12), dp(8), dp(12), dp(8));
        b.setGravity(Gravity.CENTER);
        b.setSingleLine(true);
        b.setOnClickListener(v -> { touchControls(); l.onClick(v); });
        return b;
    }

    private TextView label(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(Color.WHITE);
        t.setTextSize(13);
        t.setPadding(dp(6), 0, dp(6), 0);
        return t;
    }

    private GradientDrawable gradient(boolean top) {
        return new GradientDrawable(
                top ? GradientDrawable.Orientation.TOP_BOTTOM : GradientDrawable.Orientation.BOTTOM_TOP,
                new int[]{0xCC000000, 0x00000000});
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ---------- Gesztusok ----------

    private void setupGestures() {
        GestureDetector gd = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }

            @Override public boolean onScroll(MotionEvent e1, MotionEvent e2, float dx, float dy) {
                if (renderer.mode == PanoRenderer.MODE_FLAT) return false;
                float degPerPx = renderer.fovDeg / Math.max(1, glView.getHeight());
                renderer.yawDeg -= dx * degPerPx;
                if (!renderer.gyro) {
                    renderer.pitchDeg = clamp(renderer.pitchDeg - dy * degPerPx, -89f, 89f);
                }
                return true;
            }

            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                boolean visible = topBar.getVisibility() == View.VISIBLE;
                setControlsVisible(!visible);
                if (!visible) touchControls();
                return true;
            }

            @Override public boolean onDoubleTap(MotionEvent e) {
                togglePlay();
                return true;
            }
        });
        ScaleGestureDetector sd = new ScaleGestureDetector(this,
                new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                    @Override public boolean onScale(ScaleGestureDetector d) {
                        renderer.fovDeg = clamp(renderer.fovDeg / d.getScaleFactor(), 20f, 170f);
                        return true;
                    }
                });
        glView.setOnTouchListener((v, ev) -> {
            sd.onTouchEvent(ev);
            if (!sd.isInProgress()) gd.onTouchEvent(ev);
            return true;
        });
    }

    private static float clamp(float v, float lo, float hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private void resetView() {
        renderer.pitchDeg = 0;
        renderer.fovDeg = 90;
        renderer.planet = 0;
        if (planetBtn != null) planetBtn.setText("Kis bolygó");
        if (renderer.gyro) {
            recenter = true;          // a következő érzékelő-adatnál előre fordítja a nézetet
        } else {
            renderer.yawDeg = 0;
        }
    }

    private final Runnable hideControls = () -> {
        if (player != null && player.isPlaying() && !editing) setControlsVisible(false);
    };

    private void touchControls() {
        ui.removeCallbacks(hideControls);
        ui.postDelayed(hideControls, 4000);
    }

    private void setControlsVisible(boolean v) {
        int vis = v ? View.VISIBLE : View.GONE;
        topBar.setVisibility(vis);
        bottomBar.setVisibility(vis);
    }

    // ---------- Giroszkóp ----------

    private void toggleGyro() {
        if (rotSensor == null) {
            Toast.makeText(this, "Nincs forgásérzékelő a telefonban", Toast.LENGTH_SHORT).show();
            return;
        }
        boolean on = !renderer.gyro;
        if (on) {
            recenter = true;
            sensors.registerListener(this, rotSensor, SensorManager.SENSOR_DELAY_FASTEST);
        } else {
            sensors.unregisterListener(this);
            renderer.gyro = false;
            renderer.pitchDeg = 0;
        }
        gyroBtn.setText(on ? "Giroszkóp: be" : "Giroszkóp: ki");
        gyroOn = on;
    }

    private boolean gyroOn;

    @Override
    public void onSensorChanged(SensorEvent e) {
        SensorManager.getRotationMatrixFromVector(rotIn, e.values);
        // A kijelző elforgatása (álló / fekvő) szerint átszámolva: képernyő-tengelyek a telefon tengelyeiben
        int rot = getWindowManager().getDefaultDisplay().getRotation();
        float[] m; // oszlopok: képernyő jobbra, képernyő fel (telefon-koordinátákban)
        switch (rot) {
            case Surface.ROTATION_90:  m = new float[]{0, -1, 0, 1, 0, 0}; break;
            case Surface.ROTATION_180: m = new float[]{-1, 0, 0, 0, -1, 0}; break;
            case Surface.ROTATION_270: m = new float[]{0, 1, 0, -1, 0, 0}; break;
            default:                   m = new float[]{1, 0, 0, 0, 1, 0}; break;
        }
        float[] r = new float[9]; // képernyő -> világ (X kelet, Y észak, Z fel)
        for (int row = 0; row < 3; row++) {
            float a = rotIn[row * 3], b = rotIn[row * 3 + 1], c = rotIn[row * 3 + 2];
            r[row * 3]     = a * m[0] + b * m[1] + c * m[2];
            r[row * 3 + 1] = a * m[3] + b * m[4] + c * m[5];
            r[row * 3 + 2] = c;
        }
        // világ -> panoráma (Y fel, előre = -Z): x = x, y = z, z = -y
        float[] s = {
                r[0], r[1], r[2],
                r[6], r[7], r[8],
                -r[3], -r[4], -r[5]};
        if (recenter) {
            recenter = false;
            // előre néző irány: -(harmadik oszlop)
            float fx = -s[2], fz = -s[8];
            float heading = (float) Math.toDegrees(Math.atan2(-fx, -fz));
            float keep = renderer.gyro ? 0f : renderer.yawDeg;
            renderer.yawDeg = keep - heading;
        }
        renderer.sensorRot = s;
        renderer.gyro = true;
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    // ---------- Sebesség, élsimítás, pillanatkép ----------

    private void chooseSpeed() {
        String[] names = new String[SPEEDS.length];
        int sel = 3;
        float cur = player != null ? player.speed() : 1f;
        for (int k = 0; k < SPEEDS.length; k++) {
            names[k] = fmtSpeed(SPEEDS[k]) + (SPEEDS[k] < 1f ? "  (lassítás)" : "");
            if (Math.abs(SPEEDS[k] - cur) < 0.01f) sel = k;
        }
        new AlertDialog.Builder(this)
                .setTitle("Lejátszási sebesség")
                .setSingleChoiceItems(names, sel, (d, which) -> {
                    setSpeed(SPEEDS[which]);
                    d.dismiss();
                })
                .show();
    }

    private void setSpeed(float s) {
        if (player != null) player.setSpeed(s);
        speedBtn.setText(fmtSpeed(s));
    }

    private static String fmtSpeed(float s) {
        return (s == (int) s ? String.valueOf((int) s) : String.valueOf(s)) + "×";
    }

    private void toggleAA() {
        renderer.supersample = !renderer.supersample;
        prefs.edit().putBoolean("aa", renderer.supersample).apply();
        updateAaBtn();
    }

    private void updateAaBtn() {
        if (aaBtn != null) aaBtn.setText(renderer.supersample ? "Élsimítás: 4×" : "Élsimítás: ki");
    }

    private void snapshot() {
        renderer.requestSnapshot(bmp -> new Thread(() -> {
            String name = "DJStudio2_" + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date()) + ".png";
            String where;
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                    cv.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                    cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/DJStudio2");
                    Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                    if (u == null) throw new Exception("nem hozható létre");
                    try (OutputStream os = getContentResolver().openOutputStream(u)) {
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, os);
                    }
                    where = "Képek/DJStudio2/" + name;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                    File f = new File(dir, name);
                    try (OutputStream os = new FileOutputStream(f)) {
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, os);
                    }
                    where = f.getAbsolutePath();
                }
                String msg = "Mentve: " + where;
                ui.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
            } catch (Exception ex) {
                String msg = "Nem sikerült menteni: " + ex.getMessage();
                ui.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
            } finally {
                bmp.recycle();
            }
        }, "snapshot").start());
    }

    // ---------- Szerkesztő ----------

    private View buildEditorPanel() {
        editorPanel = new LinearLayout(this);
        editorPanel.setOrientation(LinearLayout.VERTICAL);
        editorPanel.setPadding(dp(4), dp(4), dp(4), 0);
        editorPanel.setVisibility(View.GONE);

        timeline = new TimelineView(this);
        timeline.setListener(new TimelineView.Listener() {
            @Override public void onScrub(long us, boolean finished) {
                if (player != null) player.seekTo(us);
            }
            @Override public void onTrimChanged(long inUs, long outUs, boolean finished) {
                boolean inMoved = inUs != edit.inUs;
                edit.inUs = inUs;
                edit.outUs = outUs;
                if (player != null) player.seekTo(inMoved ? inUs : outUs);
                if (finished) saveEdit();
            }
        });
        editorPanel.addView(timeline, new LinearLayout.LayoutParams(-1, -2));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.addView(button("◆ Kulcskocka", v -> addKey()));
        row.addView(button("✕ Kulcskocka", v -> removeKey()));
        row.addView(button("[ Kezdet", v -> setIn()));
        row.addView(button("Vég ]", v -> setOut()));
        planetBtn = button("Kis bolygó", v -> togglePlanet());
        row.addView(planetBtn);
        row.addView(button("Szín", v -> colorDialog()));
        TextView render = button("▶ Renderelés", v -> renderDialog());
        render.setTextColor(0xFF7FB3FF);
        row.addView(render);
        row.addView(button("Visszaállítás", v -> new AlertDialog.Builder(this)
                .setTitle("Szerkesztés törlése")
                .setMessage("Törlöd a vágást, a kulcskockákat és a színkorrekciót ennél a klipnél?")
                .setPositiveButton("Törlés", (d, w) -> {
                    edit.clear();
                    renderer.grade = edit.grade;
                    saveEdit();
                })
                .setNegativeButton("Mégse", null)
                .show()));
        HorizontalScrollView sv = new HorizontalScrollView(this);
        sv.setHorizontalScrollBarEnabled(false);
        sv.addView(row);
        editorPanel.addView(sv, new LinearLayout.LayoutParams(-1, -2));
        return editorPanel;
    }

    private void toggleEditor() {
        if (player == null) {
            Toast.makeText(this, "Előbb nyiss meg egy videót", Toast.LENGTH_SHORT).show();
            return;
        }
        editing = !editing;
        editorPanel.setVisibility(editing ? View.VISIBLE : View.GONE);
        editBtn.setText(editing ? "Szerkesztés ✓" : "Szerkesztés");
        setControlsVisible(true);
        if (editing && edit.keys().isEmpty()) {
            Toast.makeText(this, "Állítsd be a nézetet, és tegyél le kulcskockákat (◆). " +
                    "Lejátszáskor a kamera közöttük simán mozog.", Toast.LENGTH_LONG).show();
        }
    }

    private void saveEdit() {
        if (currentUri != null) prefs.edit().putString("edit:" + currentUri, edit.serialize()).apply();
    }

    private void addKey() {
        if (player == null) return;
        if (player.isPlaying()) player.pause();
        long t = player.positionUs();
        float yaw = renderer.gyro ? renderer.viewYaw : renderer.yawDeg;
        float pitch = renderer.gyro ? renderer.viewPitch : renderer.pitchDeg;
        edit.putKey(new EditState.Key(t, yaw, pitch, renderer.fovDeg, renderer.planet));
        saveEdit();
        Toast.makeText(this, "Kulcskocka: " + fmt(t) + "  (" + edit.keys().size() + " db)", Toast.LENGTH_SHORT).show();
    }

    private void removeKey() {
        if (player == null) return;
        if (edit.removeNearest(player.positionUs(), 1_000_000)) {
            saveEdit();
            Toast.makeText(this, "Kulcskocka törölve", Toast.LENGTH_SHORT).show();
        } else {
            Toast.makeText(this, "Nincs kulcskocka a lejátszófej közelében", Toast.LENGTH_SHORT).show();
        }
    }

    private void setIn() {
        if (player == null) return;
        long t = player.positionUs();
        edit.inUs = Math.max(0, Math.min(t, edit.effectiveOut(durationUs) - 500_000));
        saveEdit();
    }

    private void setOut() {
        if (player == null) return;
        long t = player.positionUs();
        edit.outUs = Math.min(durationUs, Math.max(t, edit.inUs + 500_000));
        saveEdit();
    }

    private void togglePlanet() {
        boolean on = renderer.planet < 0.5f;
        renderer.planet = on ? 1f : 0f;
        if (!renderer.gyro) renderer.pitchDeg = on ? -90f : 0f;
        renderer.fovDeg = on ? 150f : 90f;
        planetBtn.setText(on ? "Kis bolygó ✓" : "Kis bolygó");
    }

    private void colorDialog() {
        EditState.Grade g = edit.grade.copy();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));
        Runnable apply = () -> renderer.grade = g.copy();
        CheckBox log = new CheckBox(this);
        log.setText("D-Log M → normál színek (közelítés)");
        log.setChecked(g.logFix);
        log.setOnCheckedChangeListener((b, c) -> { g.logFix = c; apply.run(); });
        box.addView(log);
        addSlider(box, "Expozíció", -2, 2, 0.05f, g.exposure, " EV", v -> { g.exposure = v; apply.run(); });
        addSlider(box, "Kontraszt", -1, 1, 0.02f, g.contrast, "", v -> { g.contrast = v; apply.run(); });
        addSlider(box, "Telítettség", -1, 1, 0.02f, g.saturation, "", v -> { g.saturation = v; apply.run(); });
        addSlider(box, "Színhőmérséklet", -1, 1, 0.02f, g.temperature, "", v -> { g.temperature = v; apply.run(); });
        addSlider(box, "Árnyalat (zöld–bíbor)", -1, 1, 0.02f, g.tint, "", v -> { g.tint = v; apply.run(); });
        addSlider(box, "Árnyékok", -1, 1, 0.02f, g.shadows, "", v -> { g.shadows = v; apply.run(); });
        addSlider(box, "Csúcsfények", -1, 1, 0.02f, g.highlights, "", v -> { g.highlights = v; apply.run(); });
        addSlider(box, "Vignetta", 0, 1, 0.02f, g.vignette, "", v -> { g.vignette = v; apply.run(); });
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(box, new ViewGroup.LayoutParams(-1, -2));
        EditState.Grade before = edit.grade;
        new AlertDialog.Builder(this)
                .setTitle("Színkorrekció")
                .setView(sv)
                .setPositiveButton("Kész", (d, w) -> {
                    edit.grade = g.copy();
                    renderer.grade = edit.grade;
                    saveEdit();
                })
                .setNeutralButton("Alaphelyzet", (d, w) -> {
                    edit.grade = new EditState.Grade();
                    renderer.grade = edit.grade;
                    saveEdit();
                })
                .setNegativeButton("Mégse", (d, w) -> renderer.grade = before)
                .setOnCancelListener(d -> renderer.grade = before)
                .show();
    }

    // ---------- Renderelés ----------

    private static final String[] FORMATS = {
            "Lapos 16:9 – 1920×1080 (Full HD)",
            "Lapos 16:9 – 3840×2160 (4K)",
            "Álló 9:16 – 1080×1920 (Reels, TikTok, Shorts)",
            "Álló 9:16 – 2160×3840 (4K álló)",
            "360° – 5760×2880 (5.7K, YouTube 360)",
            "360° – 7680×3840 (8K)"};
    private static final int[][] DIMS = {
            {1920, 1080, 20}, {3840, 2160, 60}, {1080, 1920, 20}, {2160, 3840, 60}, {5760, 2880, 100}, {7680, 3840, 160}};
    private static final String[] FPS_NAMES = {"24 fps", "30 fps", "60 fps"};
    private static final float[] FPS = {24, 30, 60};
    private static final String[] SPEED_NAMES = {"1× (hanggal)", "0.5× lassítás", "0.25× lassítás", "2× gyorsítás"};
    private static final float[] SPEED_VALUES = {1f, 0.5f, 0.25f, 2f};

    private android.widget.RadioGroup radios(LinearLayout parent, String title, String[] items, int sel) {
        TextView t = new TextView(this);
        t.setText(title);
        t.setTextSize(15);
        t.setPadding(0, dp(10), 0, dp(2));
        parent.addView(t);
        android.widget.RadioGroup g = new android.widget.RadioGroup(this);
        for (int i = 0; i < items.length; i++) {
            android.widget.RadioButton b = new android.widget.RadioButton(this);
            b.setText(items[i]);
            b.setId(1000 + i);
            g.addView(b);
        }
        g.check(1000 + sel);
        parent.addView(g);
        return g;
    }

    private static int sel(android.widget.RadioGroup g) {
        return Math.max(0, g.getCheckedRadioButtonId() - 1000);
    }

    private void renderDialog() {
        if (player == null || currentUri == null) return;
        if (player.isPlaying()) player.pause();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(4), dp(20), dp(4));
        TextView info = new TextView(this);
        long len = edit.effectiveOut(durationUs) - edit.inUs;
        info.setText("Tartomány: " + fmt(edit.inUs) + " – " + fmt(edit.effectiveOut(durationUs))
                + " (" + fmt(len) + "), " + edit.keys().size() + " kulcskocka"
                + (edit.keys().isEmpty() ? " – a mostani nézettel renderel" : ""));
        box.addView(info);
        android.widget.RadioGroup fmtG = radios(box, "Formátum", FORMATS, prefs.getInt("r_fmt", 2));
        android.widget.RadioGroup fpsG = radios(box, "Képkocka", FPS_NAMES, prefs.getInt("r_fps", 1));
        android.widget.RadioGroup codG = radios(box, "Kódolás", new String[]{
                "HEVC / H.265 (kisebb fájl, jobb minőség)", "H.264 (mindenhol lejátszható)"}, prefs.getInt("r_cod", 0));
        android.widget.RadioGroup spdG = radios(box, "Sebesség", SPEED_NAMES, 0);
        android.widget.RadioGroup qG = radios(box, "Minőség", new String[]{"Normál", "Magas (nagyobb bitráta)"},
                prefs.getInt("r_q", 1));
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(box, new ViewGroup.LayoutParams(-1, -2));

        new AlertDialog.Builder(this)
                .setTitle("Renderelés")
                .setView(sv)
                .setPositiveButton("Renderelés indítása", (d, w) -> {
                    int f = sel(fmtG), fp = sel(fpsG), co = sel(codG), sp = sel(spdG), q = sel(qG);
                    prefs.edit().putInt("r_fmt", f).putInt("r_fps", fp).putInt("r_cod", co).putInt("r_q", q).apply();
                    startRender(f, FPS[fp], co == 0, SPEED_VALUES[sp], q == 1);
                })
                .setNegativeButton("Mégse", null)
                .show();
    }

    private void startRender(int fmtIdx, float fps, boolean hevc, float speed, boolean high) {
        Exporter.Settings s = new Exporter.Settings();
        s.width = DIMS[fmtIdx][0];
        s.height = DIMS[fmtIdx][1];
        s.equirect = fmtIdx >= 4;
        s.fps = fps;
        s.speed = speed;
        s.hevc = hevc;
        double br = DIMS[fmtIdx][2] * 1e6 * (fps > 30 ? 1.5 : 1) * (hevc ? 0.7 : 1) * (high ? 1.6 : 1);
        s.bitrate = (int) Math.min(br, 400e6);
        s.audio = true;
        s.yaw = renderer.gyro ? renderer.viewYaw : renderer.yawDeg;
        s.pitch = renderer.gyro ? renderer.viewPitch : renderer.pitchDeg;
        s.fov = renderer.fovDeg;
        s.planet = renderer.planet;

        String err = Exporter.checkEncoder(hevc, s.width, s.height, fps);
        if (err != null) {
            new AlertDialog.Builder(this).setTitle("Ez a beállítás nem megy")
                    .setMessage(err + "\n\nVálassz kisebb felbontást, 30 fps-t vagy a másik kódolást.")
                    .setPositiveButton("OK", null).show();
            return;
        }
        if (renderer.mode == PanoRenderer.MODE_FLAT && s.equirect) {
            Toast.makeText(this, "Lapos videóból nem készíthető 360°-os kimenet", Toast.LENGTH_LONG).show();
            return;
        }

        Stitch.Params lens = new Stitch.Params();
        lens.mode = renderer.mode;
        lens.videoAspect = renderer.videoAspect;
        lens.lensFovDeg = renderer.lensFovDeg;
        lens.circleScale = renderer.circleScale;
        lens.blendDeg = renderer.blendDeg;
        lens.frontRollDeg = renderer.frontRollDeg;
        lens.backRollDeg = renderer.backRollDeg;
        lens.swapLenses = renderer.swapLenses;

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        }
        String title = fileName + " → " + FORMATS[fmtIdx].split(" – ")[0] + " " + s.width + "×" + s.height;
        saveEdit();
        if (player != null) {
            // a 8K-s dekóderek kellenek a renderelőnek: a lejátszó azonnal elengedi őket
            resumePosUs = player.positionUs();
            pausedForRender = true;
            releasePlayer();
        }
        RenderService.enqueue(this, title, currentUri, edit, lens, s);
        Toast.makeText(this, "Renderelés elindítva – a háttérben fut, értesítésben látod a haladást",
                Toast.LENGTH_LONG).show();
    }

    /** Renderelés közben a lejátszó elengedi a dekódereket (a renderelőnek kellenek), utána visszatér. */
    private void handleRenderBusy() {
        boolean busy = RenderService.busy();
        if (busy && player != null) {
            resumePosUs = player.positionUs();
            pausedForRender = true;
            releasePlayer();
            hintText.setText("Renderelés folyamatban…\n\nA „Renderelések” gombnál látod a haladást.\n" +
                    "Kiléphetsz az appból, a háttérben tovább fut.");
            hintText.setVisibility(View.VISIBLE);
        } else if (!busy && pausedForRender) {
            pausedForRender = false;
            if (currentUri != null && surfaces != null) openUri(currentUri, resumePosUs, false);
        }
    }

    private void showRenders() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), dp(8));
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(box, new ViewGroup.LayoutParams(-1, -2));
        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("Renderelések")
                .setView(sv)
                .setPositiveButton("Bezárás", null)
                .setNeutralButton("Készek törlése a listából", (d, w) -> RenderService.clearFinished())
                .create();
        Runnable[] refresh = new Runnable[1];
        refresh[0] = () -> {
            box.removeAllViews();
            java.util.List<RenderService.Job> jobs = RenderService.jobs();
            if (jobs.isEmpty()) {
                TextView t = new TextView(this);
                t.setText("Még nincs renderelés. Szerkesztés → ▶ Renderelés.");
                box.addView(t);
            }
            for (RenderService.Job j : jobs) {
                TextView t = new TextView(this);
                t.setTextSize(14);
                t.setPadding(0, dp(8), 0, dp(2));
                String st;
                switch (j.state) {
                    case WAITING: st = "várakozik"; break;
                    case RUNNING: {
                        st = Math.round(j.progress * 100) + "%";
                        long el = System.currentTimeMillis() - j.startedMs;
                        if (j.progress > 0.02f) {
                            long left = (long) (el / j.progress - el);
                            st += ", még kb. " + fmt(left * 1000);
                        }
                        break;
                    }
                    case DONE: st = "kész (" + fmt((j.finishedMs - j.startedMs) * 1000) + " alatt)"; break;
                    case CANCELLED: st = "megszakítva"; break;
                    default: st = "hiba";
                }
                t.setText(j.title + "\n" + st + (j.message.isEmpty() ? "" : "\n" + j.message));
                box.addView(t);
                LinearLayout row = new LinearLayout(this);
                if (j.state == RenderService.State.RUNNING || j.state == RenderService.State.WAITING) {
                    android.widget.ProgressBar pb = new android.widget.ProgressBar(this, null,
                            android.R.attr.progressBarStyleHorizontal);
                    pb.setMax(1000);
                    pb.setProgress(Math.round(j.progress * 1000));
                    box.addView(pb, new LinearLayout.LayoutParams(-1, -2));
                    row.addView(dlgButton("Megszakítás", v -> j.cancel.set(true)));
                } else if (j.state == RenderService.State.DONE && j.output != null) {
                    row.addView(dlgButton("Lejátszás", v -> {
                        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(j.output, "video/mp4")
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        try { startActivity(i); } catch (Exception ignored) { }
                    }));
                    row.addView(dlgButton("Megosztás", v -> {
                        Intent i = new Intent(Intent.ACTION_SEND).setType("video/mp4")
                                .putExtra(Intent.EXTRA_STREAM, j.output)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(i, "Megosztás"));
                    }));
                }
                box.addView(row);
            }
            if (dlg.isShowing()) ui.postDelayed(refresh[0], 700);
        };
        dlg.setOnShowListener(d -> refresh[0].run());
        dlg.setOnDismissListener(d -> ui.removeCallbacks(refresh[0]));
        dlg.show();
    }

    private TextView dlgButton(String text, View.OnClickListener l) {
        TextView b = new TextView(this);
        b.setText(text);
        b.setTextColor(0xFF4A8BFF);
        b.setTextSize(14);
        b.setPadding(0, dp(6), dp(20), dp(6));
        b.setOnClickListener(l);
        return b;
    }

    // ---------- Fájl és lejátszás ----------

    private void openPicker() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(i, REQ_OPEN);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_OPEN && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri u = data.getData();
            try {
                getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) { }
            openUri(u, 0, true);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            openUri(intent.getData(), 0, true);
        }
    }

    private void onSurfacesReady(Surface[] s) {
        boolean reopen = player != null;
        long pos = reopen ? player.positionUs() : 0;
        releasePlayer();
        glView.queueEvent(renderer::releaseStale);
        surfaces = s;
        if (reopen && currentUri != null) {
            openUri(currentUri, pos, false);
        } else if (pendingUri != null) {
            Uri u = pendingUri;
            pendingUri = null;
            openUri(u, pendingStartUs, true);
        }
    }

    private void openUri(Uri u, long startUs, boolean autoPlay) {
        if (surfaces == null) {
            pendingUri = u;
            pendingStartUs = startUs;
            return;
        }
        releasePlayer();
        currentUri = u;
        fileName = queryName(u);
        edit = EditState.parse(prefs.getString("edit:" + u, null));
        renderer.grade = edit.grade;
        hintText.setText("Betöltés…\n" + fileName);
        hintText.setVisibility(View.VISIBLE);
        speedBtn.setText("1×");
        player = new Player(this, u, surfaces, this);
        player.prepare(startUs, autoPlay);
    }

    private void releasePlayer() {
        if (player != null) {
            player.release();
            player = null;
        }
    }

    private String queryName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null) return n;
            }
        } catch (Exception ignored) { }
        String p = u.getLastPathSegment();
        return p != null ? p : u.toString();
    }

    @Override
    public void onPrepared(Player p) {
        if (p != player) return;
        hintText.setVisibility(View.GONE);
        Player.TrackInfo t = p.tracks.get(0);
        renderer.textureCount = p.tracks.size();
        renderer.videoAspect = (float) t.width / t.height;
        setMode(detectMode(p, t));
        durationUs = p.durationUs;
        seekBar.setMax((int) (p.durationUs / 1000));
        durText.setText(fmt(p.durationUs));
        resetView();
        touchControls();

        StringBuilder warn = new StringBuilder();
        for (Player.TrackInfo ti : p.tracks) {
            if (!ti.hardware) warn.append("• Nincs hardveres dekóder ehhez: ").append(ti.mime).append('\n');
            else if (!ti.rateSupported) warn.append("• A dekóder hivatalosan nem bírja: ")
                    .append(ti.width).append('×').append(ti.height)
                    .append(ti.fps > 0 ? String.format(Locale.US, " @%.0f fps", ti.fps) : "").append('\n');
            if (!ti.twoInstances) warn.append("• A telefon nem enged két ilyen dekódert egyszerre\n");
        }
        if (warn.length() > 0) {
            new AlertDialog.Builder(this)
                    .setTitle("Figyelem: lehet, hogy akadni fog")
                    .setMessage(warn + "\nA lejátszó a lemaradó kockákat eldobja, hogy a kép és a hang " +
                            "szinkronban maradjon. Ha nagyon akad, próbáld ki a kamera .LRF (előnézeti) " +
                            "fájlját.")
                    .setPositiveButton("Rendben", null)
                    .show();
        }
    }

    private int detectMode(Player p, Player.TrackInfo t) {
        String n = fileName.toLowerCase(Locale.ROOT);
        float a = (float) t.width / t.height;
        if (p.tracks.size() >= 2) return PanoRenderer.MODE_DUAL;
        boolean twoToOne = Math.abs(a - 2f) < 0.05f;
        if (twoToOne && (n.endsWith(".osv") || n.endsWith(".lrf"))) return PanoRenderer.MODE_SBS;
        if (twoToOne) return PanoRenderer.MODE_EQUIRECT;
        return PanoRenderer.MODE_FLAT;
    }

    private void setMode(int m) {
        renderer.mode = m;
        modeBtn.setText(m == PanoRenderer.MODE_FLAT ? "Mód: lapos" : "Mód: 360°");
    }

    private void chooseMode() {
        new AlertDialog.Builder(this)
                .setTitle("Megjelenítési mód")
                .setSingleChoiceItems(MODE_NAMES, renderer.mode, (d, which) -> {
                    setMode(which);
                    d.dismiss();
                })
                .show();
    }

    private void togglePlay() {
        if (player == null) { openPicker(); return; }
        if (player.isPlaying()) player.pause();
        else player.play();
        touchControls();
    }

    private void skip(long deltaUs) {
        if (player != null) player.seekTo(player.positionUs() + deltaUs);
    }

    @Override
    public void onError(String msg) {
        hintText.setVisibility(View.GONE);
        new AlertDialog.Builder(this)
                .setTitle("Nem sikerült lejátszani")
                .setMessage(msg)
                .setPositiveButton("OK", null)
                .show();
    }

    @Override
    public void onCompleted() {
        setControlsVisible(true);
    }

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            handleRenderBusy();
            Player p = player;
            if (p != null && editing) {
                long pos = p.positionUs();
                long out = edit.effectiveOut(durationUs);
                if (p.isPlaying() && pos >= out - 20_000) {
                    p.pause();
                    p.seekTo(out);
                }
                timeline.set(durationUs, edit.inUs, out, pos, edit.keys());
            }
            if (p != null) {
                long pos = p.positionUs();
                if (!userSeeking) {
                    seekBar.setProgress((int) (pos / 1000));
                    timeText.setText(fmt(pos));
                }
                playBtn.setText(p.isPlaying() ? "⏸" : "▶");
                if (showInfo) infoText.setText(describe(p));
            }
            ui.postDelayed(this, editing ? 40 : 250);
        }
    };

    private String describe(Player p) {
        StringBuilder sb = new StringBuilder();
        sb.append(fileName).append('\n');
        int k = 1;
        for (Player.TrackInfo t : p.tracks) {
            sb.append(p.tracks.size() > 1 ? "Lencse " + k++ : "Videó").append(": ")
                    .append(t.mime.replace("video/", "")).append(' ')
                    .append(t.width).append('×').append(t.height);
            if (t.fps > 0) sb.append(String.format(Locale.US, " @%.0f fps", t.fps));
            sb.append("\n   ").append(t.decoder).append(t.hardware ? " (HW)" : " (SW)")
                    .append(t.rateSupported ? " ✓" : " ⚠").append('\n');
        }
        sb.append("Hang: ").append(p.audioInfo).append('\n');
        sb.append("Mód: ").append(MODE_NAMES[renderer.mode]).append('\n');
        sb.append("GPU: ").append(renderer.gpuName).append('\n');
        sb.append(String.format(Locale.US, "Kijelző: %.0f Hz, rajzolás: %.0f fps, élsimítás: %s%n",
                refreshHz, renderer.renderFps, renderer.supersample ? "4×" : "ki"));
        sb.append("Sebesség: ").append(fmtSpeed(p.speed()))
                .append(gyroOn ? ", giroszkóp" : "").append('\n');
        if (editing || !edit.keys().isEmpty()) {
            sb.append("Szerkesztés: ").append(fmt(edit.inUs)).append(" – ").append(fmt(edit.effectiveOut(p.durationUs)))
                    .append(", ").append(edit.keys().size()).append(" kulcskocka\n");
        }
        sb.append("Eldobott képkockák: ").append(p.droppedFrames())
                .append(", lencse-várakozás: ").append(renderer.lensSyncWaits);
        return sb.toString();
    }

    private static String fmt(long us) {
        long s = us / 1_000_000L;
        long h = s / 3600, m = (s / 60) % 60, sec = s % 60;
        return h > 0 ? String.format(Locale.US, "%d:%02d:%02d", h, m, sec)
                : String.format(Locale.US, "%d:%02d", m, sec);
    }

    // ---------- Lencse beállítások ----------

    private void loadLensPrefs() {
        renderer.lensFovDeg = prefs.getFloat("fov", 195f);
        renderer.circleScale = prefs.getFloat("circle", 1.0f);
        renderer.blendDeg = prefs.getFloat("blend", 3f);
        renderer.frontRollDeg = prefs.getFloat("frontRoll", 0f);
        renderer.backRollDeg = prefs.getFloat("backRoll", 0f);
        renderer.swapLenses = prefs.getBoolean("swap", false);
    }

    private void saveLensPrefs() {
        prefs.edit()
                .putFloat("fov", renderer.lensFovDeg)
                .putFloat("circle", renderer.circleScale)
                .putFloat("blend", renderer.blendDeg)
                .putFloat("frontRoll", renderer.frontRollDeg)
                .putFloat("backRoll", renderer.backRollDeg)
                .putBoolean("swap", renderer.swapLenses)
                .apply();
    }

    private interface FloatSetter { void set(float v); }

    private void addSlider(LinearLayout parent, String title, float min, float max, float step,
                           float value, String unit, FloatSetter setter) {
        TextView t = new TextView(this);
        t.setTextSize(14);
        parent.addView(t);
        SeekBar sb = new SeekBar(this);
        int steps = Math.round((max - min) / step);
        sb.setMax(steps);
        sb.setProgress(Math.round((value - min) / step));
        Runnable upd = () -> t.setText(String.format(Locale.US, "%s: %.1f%s", title, min + sb.getProgress() * step, unit));
        upd.run();
        sb.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean u) {
                setter.set(min + p * step);
                upd.run();
            }
            @Override public void onStartTrackingTouch(SeekBar s) { }
            @Override public void onStopTrackingTouch(SeekBar s) { }
        });
        parent.addView(sb, new LinearLayout.LayoutParams(-1, -2));
    }

    private void lensDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));
        addSlider(box, "Lencse látószöge", 170, 230, 0.5f, renderer.lensFovDeg, "°", v -> renderer.lensFovDeg = v);
        addSlider(box, "Képkör mérete", 0.80f, 1.15f, 0.005f, renderer.circleScale, "×", v -> renderer.circleScale = v);
        addSlider(box, "Varrási átmenet", 0, 10, 0.5f, renderer.blendDeg, "°", v -> renderer.blendDeg = v);
        addSlider(box, "Első lencse forgatása", -180, 180, 0.5f, renderer.frontRollDeg, "°", v -> renderer.frontRollDeg = v);
        addSlider(box, "Hátsó lencse forgatása", -180, 180, 0.5f, renderer.backRollDeg, "°", v -> renderer.backRollDeg = v);
        CheckBox swap = new CheckBox(this);
        swap.setText("Első / hátsó lencse csere");
        swap.setChecked(renderer.swapLenses);
        swap.setOnCheckedChangeListener((b, c) -> renderer.swapLenses = c);
        box.addView(swap);
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(box, new ViewGroup.LayoutParams(-1, -2));

        new AlertDialog.Builder(this)
                .setTitle("Lencse / varrás")
                .setView(sv)
                .setPositiveButton("Kész", (d, w) -> saveLensPrefs())
                .setNeutralButton("Alapértékek", (d, w) -> {
                    boolean aa = renderer.supersample;
                    prefs.edit().clear().putBoolean("aa", aa).apply();
                    loadLensPrefs();
                })
                .setOnCancelListener(d -> saveLensPrefs())
                .show();
    }

    // ---------- Életciklus ----------

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        glView.onResume();
        if (gyroOn && rotSensor != null) {
            sensors.registerListener(this, rotSensor, SensorManager.SENSOR_DELAY_FASTEST);
        }
    }

    @Override
    protected void onPause() {
        if (player != null) player.pause();
        if (sensors != null) sensors.unregisterListener(this);
        glView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        releasePlayer();
        super.onDestroy();
    }
}
