package io.github.sukeyase.myhub.mobile;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONException;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/** Owns a playback lease, acquired only after the player has successfully started. */
final class PlaybackSyncController {
    interface Listener {
        void onRead(LanClient.PlaybackProgress progress);
        void onReadUnavailable();
        void onLeaseReady();
        void onLeaseUnavailable();
        void onRetired();
    }

    private static final long MIN_POSITION_INTERVAL_MS = 3_000;

    private final LanClient.Session session;
    private final String resourceId;
    private final long modeRevision;
    private final LongSupplier currentModeRevision;
    private final Consumer<PlaybackSyncController> onClosed;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();
    private final Runnable delayedDrain = () -> {
        synchronized (lock) {
            drainScheduled = false;
            scheduleDrainLocked();
        }
    };

    private long generation = 1;
    private long nextSequence = 1;
    private long lastAttemptElapsedMs;
    private String lease = "";
    private Sample pending;
    private Sample deferredFinal;
    private Listener listener;
    private boolean readPending;
    private boolean readAttempted;
    private boolean beginPending;
    private boolean inFlight;
    private boolean closing;
    private boolean discardOnClose;
    private boolean drainScheduled;
    private boolean closed;
    private boolean closeNotified;

    PlaybackSyncController(LanClient.Session session, String resourceId, long modeRevision,
                           LongSupplier currentModeRevision,
                           Consumer<PlaybackSyncController> onClosed) {
        this.session = session;
        this.resourceId = resourceId;
        this.modeRevision = modeRevision;
        this.currentModeRevision = currentModeRevision;
        this.onClosed = onClosed;
    }

    /** Reads a resume candidate without acquiring or changing playback ownership. */
    boolean read(Listener listener) {
        final long requestGeneration;
        synchronized (lock) {
            if (closed || closing || readPending || beginPending || !isCurrentMode()) return false;
            readPending = true;
            readAttempted = true;
            this.listener = listener;
            requestGeneration = generation;
        }
        worker.execute(() -> {
            LanClient.PlaybackProgress progress = null;
            LanClient.ApiError apiFailure = null;
            boolean failed = false;
            try {
                progress = LanClient.readPlayback(session, resourceId);
            } catch (LanClient.ApiError error) {
                apiFailure = error;
                failed = true;
            } catch (IOException | JSONException error) {
                failed = true;
            }
            boolean stale;
            synchronized (lock) {
                stale = generation != requestGeneration || closed || discardOnClose || !isCurrentMode();
                readPending = false;
            }
            if (stale) {
                finishWithoutLease();
                return;
            }
            if (apiFailure != null && retiresLease(apiFailure)) {
                retireStaleLease();
                return;
            }
            if (failed) {
                main.post(() -> {
                    if (isCurrent(requestGeneration)) listener.onReadUnavailable();
                });
            } else {
                LanClient.PlaybackProgress candidate = progress;
                main.post(() -> {
                    if (isCurrent(requestGeneration)) listener.onRead(candidate);
                });
            }
        });
        return true;
    }

    /** Acquires ownership only after MediaPlayer.start() has succeeded. */
    boolean begin(Listener listener) {
        final long requestGeneration;
        synchronized (lock) {
            if (closed || closing || readPending || beginPending || !readAttempted
                    || !lease.isEmpty() || !isCurrentMode()) return false;
            beginPending = true;
            this.listener = listener;
            requestGeneration = generation;
        }
        worker.execute(() -> {
            LanClient.PlaybackBegin result = null;
            LanClient.ApiError apiFailure = null;
            try {
                result = LanClient.beginPlayback(session, resourceId);
            } catch (LanClient.ApiError error) {
                apiFailure = error;
            } catch (IOException | JSONException ignored) {
                // A failed begin does not block local playback and has no lease to retry.
            }
            boolean stale;
            synchronized (lock) {
                stale = generation != requestGeneration || closed || discardOnClose || !isCurrentMode();
                beginPending = false;
                if (!stale && result != null) {
                    lease = result.lease;
                    if (deferredFinal != null && !discardOnClose) pending = deferredFinal;
                    deferredFinal = null;
                }
            }
            if (result != null && stale) {
                bestEffortClose(result.lease);
                finishWithoutLease();
                return;
            }
            if (apiFailure != null && retiresLease(apiFailure)) {
                retireStaleLease();
                return;
            }
            if (result == null) {
                boolean report;
                synchronized (lock) {
                    report = !closing && !closed && isCurrentMode();
                    closing = true;
                    closed = true;
                    worker.shutdown();
                }
                if (report) main.post(listener::onLeaseUnavailable);
                notifyClosed();
                return;
            }
            main.post(() -> {
                if (isCurrent(requestGeneration)) listener.onLeaseReady();
            });
            synchronized (lock) {
                scheduleDrainLocked();
            }
        });
        return true;
    }

    void position(long positionMs, long durationMs, boolean completed, boolean force) {
        synchronized (lock) {
            if (closed || closing || lease.isEmpty() || !isCurrentMode()) return;
            pending = new Sample(positionMs, durationMs, completed, force);
            if (force && drainScheduled) {
                main.removeCallbacks(delayedDrain);
                drainScheduled = false;
            }
            scheduleDrainLocked();
        }
    }

    /** Preserves the final sample from a started player, including while begin is in flight. */
    void closeAfterFinal(long positionMs, long durationMs, boolean completed) {
        synchronized (lock) {
            if (closed || closing) return;
            closing = true;
            removeDelayedDrainLocked();
            if (isCurrentMode()) {
                Sample sample = new Sample(positionMs, durationMs, completed, true);
                if (!lease.isEmpty()) pending = sample;
                else if (beginPending) deferredFinal = sample;
            }
            scheduleDrainLocked();
        }
    }

    /** Invalidates queued work immediately after a mode/profile change. */
    void cancelForModeChange() {
        synchronized (lock) {
            if (closed) return;
            generation++;
            pending = null;
            deferredFinal = null;
            discardOnClose = true;
            closing = true;
            removeDelayedDrainLocked();
            if (!readPending && !beginPending) scheduleDrainLocked();
        }
    }

    private void removeDelayedDrainLocked() {
        if (!drainScheduled) return;
        main.removeCallbacks(delayedDrain);
        drainScheduled = false;
    }

    private boolean isCurrent(long expectedGeneration) {
        synchronized (lock) {
            return generation == expectedGeneration && !closed && !closing
                    && !discardOnClose && isCurrentMode();
        }
    }

    private boolean isCurrentMode() {
        return currentModeRevision.getAsLong() == modeRevision;
    }

    private void scheduleDrainLocked() {
        if (inFlight || readPending || beginPending || closed || drainScheduled) return;
        if (lease.isEmpty()) {
            if (closing && !readPending && !beginPending) {
                closed = true;
                worker.shutdown();
                main.post(this::notifyClosed);
            }
            return;
        }
        if (discardOnClose) pending = null;
        if (pending == null && !closing) return;
        long delay = 0;
        if (pending != null && !pending.force) {
            long elapsed = SystemClock.elapsedRealtime();
            delay = Math.max(0, MIN_POSITION_INTERVAL_MS - (elapsed - lastAttemptElapsedMs));
        }
        if (delay > 0) {
            drainScheduled = true;
            main.postDelayed(delayedDrain, delay);
            return;
        }
        inFlight = true;
        final Sample sample = pending;
        if (sample != null) pending = null;
        final String currentLease = lease;
        final long sequence = sample == null ? 0 : nextSequence++;
        if (sample != null) lastAttemptElapsedMs = SystemClock.elapsedRealtime();
        worker.execute(() -> {
            LanClient.ApiError staleLease = null;
            if (sample != null && isCurrentMode()) {
                try {
                    LanClient.savePlaybackPosition(session, resourceId, currentLease, sequence,
                            sample.positionMs, sample.durationMs, sample.completed);
                } catch (LanClient.ApiError error) {
                    if (retiresLease(error)) staleLease = error;
                } catch (IOException | JSONException ignored) {
                    // A later live sample may replace this one using the same lease; never replay it.
                }
            }
            if (staleLease != null) {
                retireStaleLease();
                return;
            }
            boolean closeNow;
            synchronized (lock) {
                inFlight = false;
                closeNow = closing && pending == null && !readPending && !beginPending;
                if (!closeNow) scheduleDrainLocked();
                else {
                    lease = "";
                    closed = true;
                    worker.shutdown();
                }
            }
            if (closeNow) {
                bestEffortClose(currentLease);
                notifyClosed();
            }
        });
    }

    private void finishWithoutLease() {
        synchronized (lock) {
            closing = true;
            closed = true;
            worker.shutdown();
        }
        notifyClosed();
    }

    private void bestEffortClose(String currentLease) {
        try {
            LanClient.closePlayback(session, resourceId, currentLease);
        } catch (LanClient.ApiError | IOException | JSONException ignored) {
            // Closing is best effort; an expired or replaced session is never reclaimed here.
        }
    }

    private boolean retiresLease(LanClient.ApiError error) {
        if (error.status == 404 || error.status == 409 || error.status == 401) return true;
        String code = error.code == null ? "" : error.code.toLowerCase(java.util.Locale.ROOT);
        return code.contains("lease") || code.contains("playback_profile") || code.contains("library");
    }

    private void retireStaleLease() {
        Listener callback;
        synchronized (lock) {
            generation++;
            pending = null;
            deferredFinal = null;
            lease = "";
            closing = true;
            closed = true;
            readPending = false;
            beginPending = false;
            inFlight = false;
            removeDelayedDrainLocked();
            worker.shutdown();
            callback = listener;
        }
        if (callback != null) main.post(callback::onRetired);
        notifyClosed();
    }

    private void notifyClosed() {
        synchronized (lock) {
            if (closeNotified) return;
            closeNotified = true;
        }
        main.post(() -> onClosed.accept(this));
    }

    private static final class Sample {
        final long positionMs;
        final long durationMs;
        final boolean completed;
        final boolean force;

        Sample(long positionMs, long durationMs, boolean completed, boolean force) {
            this.positionMs = Math.max(0, positionMs);
            this.durationMs = Math.max(0, durationMs);
            this.completed = completed;
            this.force = force;
        }
    }
}
