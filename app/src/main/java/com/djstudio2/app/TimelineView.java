package com.djstudio2.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

import java.util.List;

/**
 * Idővonal a szerkesztőhöz: vágási tartomány (fogantyúkkal húzható kezdet/vég),
 * kulcskockák (sárga rombuszok, koppintásra odaugrik), lejátszófej (húzással teker).
 */
final class TimelineView extends View {

    interface Listener {
        void onScrub(long us, boolean finished);
        void onTrimChanged(long inUs, long outUs, boolean finished);
    }

    private static final int DRAG_NONE = 0, DRAG_IN = 1, DRAG_OUT = 2, DRAG_HEAD = 3;

    private final Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint range = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint handle = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint key = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint head = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF r = new RectF();
    private final Path diamond = new Path();
    private final float dp;

    private Listener listener;
    private long durationUs = 1, inUs, outUs = 1, posUs;
    private List<EditState.Key> keys;
    private int drag = DRAG_NONE;
    private float downX;
    private boolean moved;

    TimelineView(Context c) {
        super(c);
        dp = c.getResources().getDisplayMetrics().density;
        bg.setColor(0xFF2A2A2E);
        range.setColor(0xFF3D6FD9);
        handle.setColor(0xFFFFFFFF);
        key.setColor(0xFFFFC83D);
        head.setColor(0xFFFF4D4D);
        head.setStrokeWidth(2 * dp);
        text.setColor(0xFFDDDDDD);
        text.setTextSize(11 * dp);
    }

    void setListener(Listener l) {
        listener = l;
    }

    void set(long durationUs, long inUs, long outUs, long posUs, List<EditState.Key> keys) {
        this.durationUs = Math.max(1, durationUs);
        this.inUs = inUs;
        this.outUs = Math.min(outUs, this.durationUs);
        if (drag != DRAG_HEAD) this.posUs = posUs;
        this.keys = keys;
        invalidate();
    }

    private float pad() { return 14 * dp; }

    private float x(long us) {
        float w = getWidth() - 2 * pad();
        return pad() + w * (float) ((double) us / durationUs);
    }

    private long us(float x) {
        float w = Math.max(1, getWidth() - 2 * pad());
        double f = Math.max(0, Math.min(1, (x - pad()) / w));
        return (long) (f * durationUs);
    }

    @Override
    protected void onMeasure(int wSpec, int hSpec) {
        setMeasuredDimension(MeasureSpec.getSize(wSpec), (int) (56 * dp));
    }

    @Override
    protected void onDraw(Canvas c) {
        float h = getHeight();
        float top = 14 * dp, bot = h - 8 * dp;
        r.set(pad(), top, getWidth() - pad(), bot);
        c.drawRoundRect(r, 6 * dp, 6 * dp, bg);
        r.set(x(inUs), top, x(outUs), bot);
        c.drawRoundRect(r, 6 * dp, 6 * dp, range);

        float hw = 4 * dp;
        c.drawRect(x(inUs) - hw, top - 4 * dp, x(inUs) + hw, bot + 4 * dp, handle);
        c.drawRect(x(outUs) - hw, top - 4 * dp, x(outUs) + hw, bot + 4 * dp, handle);

        if (keys != null) {
            float cy = (top + bot) / 2, s = 7 * dp;
            for (EditState.Key k : keys) {
                float cx = x(k.tUs);
                diamond.reset();
                diamond.moveTo(cx, cy - s);
                diamond.lineTo(cx + s, cy);
                diamond.lineTo(cx, cy + s);
                diamond.lineTo(cx - s, cy);
                diamond.close();
                c.drawPath(diamond, key);
            }
        }
        float px = x(posUs);
        c.drawLine(px, 2 * dp, px, h, head);
        c.drawText(fmt(posUs), Math.min(px + 4 * dp, getWidth() - 48 * dp), 11 * dp, text);
    }

    private static String fmt(long us) {
        long ms = us / 1000;
        return String.format(java.util.Locale.US, "%d:%02d.%d", ms / 60000, (ms / 1000) % 60, (ms / 100) % 10);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float ex = e.getX();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                getParent().requestDisallowInterceptTouchEvent(true);
                downX = ex;
                moved = false;
                float grab = 22 * dp;
                float di = Math.abs(ex - x(inUs)), dout = Math.abs(ex - x(outUs));
                if (di < grab && di <= dout) drag = DRAG_IN;
                else if (dout < grab) drag = DRAG_OUT;
                else {
                    drag = DRAG_HEAD;
                    posUs = us(ex);
                    if (listener != null) listener.onScrub(posUs, false);
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (Math.abs(ex - downX) > 6 * dp) moved = true;
                long t = us(ex);
                if (drag == DRAG_IN) {
                    inUs = Math.min(t, outUs - 500_000);
                    inUs = Math.max(0, inUs);
                    if (listener != null) listener.onTrimChanged(inUs, outUs, false);
                } else if (drag == DRAG_OUT) {
                    outUs = Math.max(t, inUs + 500_000);
                    outUs = Math.min(durationUs, outUs);
                    if (listener != null) listener.onTrimChanged(inUs, outUs, false);
                } else if (drag == DRAG_HEAD) {
                    posUs = t;
                    if (listener != null) listener.onScrub(posUs, false);
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                if (drag == DRAG_IN || drag == DRAG_OUT) {
                    if (listener != null) listener.onTrimChanged(inUs, outUs, true);
                } else if (drag == DRAG_HEAD) {
                    // koppintás egy kulcskockára: pontosan oda ugrik
                    if (!moved && keys != null) {
                        for (EditState.Key k : keys) {
                            if (Math.abs(x(k.tUs) - ex) < 14 * dp) { posUs = k.tUs; break; }
                        }
                    }
                    if (listener != null) listener.onScrub(posUs, true);
                }
                drag = DRAG_NONE;
                invalidate();
                return true;
            }
        }
        return super.onTouchEvent(e);
    }
}
