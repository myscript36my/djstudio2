package com.djstudio2.app;

/** Közös lejátszási óra: minden dekóder ehhez igazítja a képkockákat. Állítható sebességgel (lassítás). */
final class MediaClock {
    private long basePtsUs = 0;
    private long baseNanos = 0;
    private boolean running = false;
    private float speed = 1f;

    synchronized long nowUs() {
        if (!running) return basePtsUs;
        return basePtsUs + (long) ((System.nanoTime() - baseNanos) / 1000.0 * speed);
    }

    synchronized boolean isRunning() {
        return running;
    }

    synchronized float speed() {
        return speed;
    }

    synchronized void setSpeed(float s) {
        long now = nowUs();
        basePtsUs = now;
        baseNanos = System.nanoTime();
        speed = s;
    }

    synchronized void start() {
        if (running) return;
        baseNanos = System.nanoTime();
        running = true;
    }

    synchronized void pause() {
        if (!running) return;
        basePtsUs = nowUs();
        running = false;
    }

    synchronized void setPosition(long us) {
        basePtsUs = us;
        baseNanos = System.nanoTime();
    }
}
