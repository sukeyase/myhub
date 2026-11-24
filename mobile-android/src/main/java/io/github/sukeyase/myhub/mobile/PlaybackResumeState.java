package io.github.sukeyase.myhub.mobile;

/** In-memory playback checkpoint tied to the exact paired session and resource. */
final class PlaybackResumeState {
    private final Object sessionIdentity;
    private final String resourceId;
    private int positionMs;
    private int durationMs;
    private float playbackRate = 1f;
    private boolean resumeOnForeground;
    private boolean terminal;

    PlaybackResumeState(Object sessionIdentity, String resourceId) {
        this.sessionIdentity = sessionIdentity;
        this.resourceId = resourceId;
    }

    void rememberPosition(int positionMs, int durationMs) {
        this.durationMs = Math.max(0, durationMs);
        this.positionMs = clampPosition(positionMs, this.durationMs);
    }

    void rememberRate(float playbackRate) {
        if (Float.isFinite(playbackRate) && playbackRate > 0f) this.playbackRate = playbackRate;
    }

    void setResumeOnForeground(boolean resumeOnForeground) {
        this.resumeOnForeground = resumeOnForeground && !terminal;
    }

    void markSuspended(boolean playbackWasActive) {
        if (playbackWasActive && !terminal) resumeOnForeground = true;
    }

    boolean matches(Object currentSession, String currentResourceId) {
        return sessionIdentity == currentSession && resourceId != null
                && resourceId.equals(currentResourceId);
    }

    int positionFor(Object currentSession, String currentResourceId, int currentDurationMs) {
        if (!matches(currentSession, currentResourceId)) return 0;
        return clampPosition(positionMs, currentDurationMs);
    }

    float rateFor(Object currentSession, String currentResourceId) {
        return matches(currentSession, currentResourceId) ? playbackRate : 1f;
    }

    boolean takeResumeOnForeground(Object currentSession, String currentResourceId) {
        if (!matches(currentSession, currentResourceId) || terminal || !resumeOnForeground) return false;
        resumeOnForeground = false;
        return true;
    }

    void markTerminal() {
        terminal = true;
        resumeOnForeground = false;
    }

    void clear() {
        positionMs = 0;
        durationMs = 0;
        playbackRate = 1f;
        resumeOnForeground = false;
        terminal = false;
    }

    static int clampPosition(int positionMs, int durationMs) {
        int position = Math.max(0, positionMs);
        return durationMs > 0 ? Math.min(position, durationMs) : position;
    }
}
