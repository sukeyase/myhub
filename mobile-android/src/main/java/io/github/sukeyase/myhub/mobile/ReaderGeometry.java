package io.github.sukeyase.myhub.mobile;

final class ReaderGeometry {
    static float zoom(float requested) {
        return Math.min(4f, Math.max(1f, requested));
    }

    static float anchoredPan(float coordinate, float viewport, float pan, float ratio) {
        float fromCenter = coordinate - viewport * .5f;
        return fromCenter - (fromCenter - pan) * ratio;
    }

    static float clampPan(float pan, float content, float viewport) {
        float limit = Math.max(0, (content - viewport) / 2);
        return Math.max(-limit, Math.min(limit, pan));
    }

    static int decodeLimit(int width, int height) {
        return Math.min(2048, Math.max(width, height) * 2);
    }

    static int sampleSize(int width, int height, int limit) {
        int sample = 1;
        while (Math.max(width, height) / sample > limit) sample *= 2;
        return sample;
    }

    static float imageSpan(int viewportWidth, int imageWidth, int imageHeight) {
        return Math.max(1f, (float) viewportWidth * Math.max(1, imageHeight) / Math.max(1, imageWidth));
    }

    static float forwardRemainder(float offset, float span) {
        return Math.max(0, offset - span);
    }

    static float backwardRemainder(float offset, float span) {
        return Math.max(0, span + offset);
    }

    static boolean isGif(byte[] bytes) {
        return bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F'
                && bytes[3] == '8' && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a';
    }

    private ReaderGeometry() {}
}

