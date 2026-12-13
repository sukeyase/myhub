package io.github.sukeyase.myhub.mobile;

final class VideoGestureState {
    enum Mode { IDLE, PENDING, SEEK, BRIGHTNESS, VOLUME, BOOST, DOUBLE_TAP }

    private Mode mode = Mode.IDLE;
    private float startX;
    private float startY;

    void begin(float x, float y) {
        mode = Mode.PENDING;
        startX = x;
        startY = y;
    }

    Mode move(float x, float y, float width, int slop) {
        if (mode != Mode.PENDING) return mode;
        float dx = Math.abs(x - startX);
        float dy = Math.abs(y - startY);
        if (Math.max(dx, dy) > slop) {
            mode = dx >= dy ? Mode.SEEK : (startX < width / 2f ? Mode.BRIGHTNESS : Mode.VOLUME);
        }
        return mode;
    }

    boolean boost() {
        if (mode != Mode.PENDING) return false;
        mode = Mode.BOOST;
        return true;
    }

    void doubleTap() {
        mode = Mode.DOUBLE_TAP;
    }

    Mode end() {
        Mode previous = mode;
        mode = Mode.IDLE;
        return previous;
    }

    boolean active() {
        return mode != Mode.IDLE;
    }

    boolean seeking() {
        return mode == Mode.SEEK;
    }
}
