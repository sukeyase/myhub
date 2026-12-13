package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.widget.Toast;

import org.json.JSONException;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class MobileAudioController {
    private final Context context;
    private final MobileModel model;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newFixedThreadPool(2);
    private final AudioManager audioManager;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    private final AudioFocusRequest focus;
    private final Set<PlaybackSyncController> finalizing = new HashSet<>();
    private final Runnable tick = this::tick;
    private Runnable observer;
    private Runnable afterFinal;
    private final Runnable finalDeadline = this::runAfterFinal;
    private Queue queue;
    private Track track;

    MobileAudioController(Context context, MobileModel model) {
        this.context = context.getApplicationContext();
        this.model = model;
        audioManager = context.getSystemService(AudioManager.class);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> {
                    if (change < 0) pause();
                }, main).build();
    }

    void attach(Runnable observer) {
        this.observer = observer;
        observer.run();
    }

    void detach(Runnable observer) {
        if (this.observer == observer) this.observer = null;
    }

    void open(LanClient.Session session, LanClient.Resource resource, LanClient.Detail detail,
              List<LanClient.Resource> contextItems) {
        if (model.disconnecting || session != model.session || resource.resourceId.isEmpty()) return;
        if (track != null && track.queue.session == session
                && track.resource.resourceId.equals(resource.resourceId)) {
            play();
            return;
        }
        Queue opened = new Queue(session, resource, contextItems);
        load(opened, opened.index, detail);
        if (track == null) return;
        try {
            MobileAudioService.requestStart(context, this);
        } catch (RuntimeException unavailable) {
            fail(track, "无法启动后台音频播放。");
        }
    }

    boolean active() { return track != null; }
    boolean playing() { return track != null && track.playing; }
    boolean busy() { return track != null && (!track.ready || track.restoring); }
    boolean ready() { return active() && !busy(); }
    int position() { return track == null ? 0 : track.position; }
    int duration() { return track == null ? 0 : track.duration; }
    Bitmap artwork() { return track == null ? null : track.artwork; }
    String status() { return track == null ? "" : track.status; }
    String title() { return track == null ? "" : track.title; }
    boolean canSkip(int step) {
        return queue != null && queue.index + step >= 0 && queue.index + step < queue.items.size();
    }

    void skip(int step) {
        if (canSkip(step)) load(queue, queue.index + step, null);
    }

    void toggle() {
        if (playing()) pause();
        else play();
    }

    void play() {
        Track current = track;
        if (!ready() || current.playing) return;
        try {
            if (audioManager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                current.status = "暂时无法获取音频焦点";
                changed();
                return;
            }
            if (current.finished) {
                current.player.seekTo(0, MediaPlayer.SEEK_CLOSEST);
                current.position = 0;
                current.finished = false;
            }
            current.player.start();
            current.playing = true;
            current.started = true;
            current.status = current.syncUnavailable ? "当前播放不会同步进度" : "";
            if (current.needsLease && current.pauseDrain == null) readFreshLease(current);
            beginSync(current);
            save(current, true);
            changed();
            main.removeCallbacks(tick);
            main.postDelayed(tick, 1000);
        } catch (IllegalStateException failure) {
            fail(current, "无法播放此音频。");
        }
    }

    void pause() {
        Track current = track;
        if (current == null || !current.playing) return;
        try {
            current.player.pause();
            current.playing = false;
            capture(current);
            if (current.beginPending) {
                current.pauseDrain = current.sync;
                current.sync = null;
                current.syncRead = false;
                current.beginPending = false;
                current.beginAttempted = false;
                current.needsLease = true;
                drain(current, current.pauseDrain);
            } else {
                save(current, true);
            }
            main.removeCallbacks(tick);
            audioManager.abandonAudioFocusRequest(focus);
            changed();
        } catch (IllegalStateException failure) {
            fail(current, "无法暂停此音频。");
        }
    }

    void seek(long requested) {
        Track current = track;
        if (!ready() || current.duration <= 0) return;
        try {
            current.position = (int) Math.max(0, Math.min(requested, current.duration - 1));
            current.finished = false;
            current.seeking = true;
            current.player.setOnSeekCompleteListener(seeked -> {
                if (track != current) return;
                current.seeking = false;
                capture(current);
                save(current, true);
                changed();
            });
            current.player.seekTo(current.position, MediaPlayer.SEEK_CLOSEST);
            save(current, true);
            changed();
        } catch (IllegalStateException failure) {
            fail(current, "无法跳转到此播放位置。");
        }
    }

    void close() {
        if (track == null) return;
        retireTrack();
        queue = null;
        MobileAudioService.requestStop(this);
        changed();
    }

    void afterFinal(Runnable action) {
        if (finalizing.isEmpty()) action.run();
        else {
            afterFinal = action;
            main.postDelayed(finalDeadline, 16000);
        }
    }

    void syncClosed(PlaybackSyncController controller) {
        finalizing.remove(controller);
        Track current = track;
        if (current != null && current.pauseDrain == controller) {
            current.pauseDrain = null;
            if (current.playing && current.needsLease) readFreshLease(current);
        }
        if (finalizing.isEmpty()) runAfterFinal();
    }

    boolean isFinalizing(PlaybackSyncController controller) {
        return finalizing.contains(controller);
    }

    private void runAfterFinal() {
        Runnable done = afterFinal;
        afterFinal = null;
        main.removeCallbacks(finalDeadline);
        if (done != null) done.run();
    }

    private void load(Queue queue, int index, LanClient.Detail known) {
        retireTrack();
        this.queue = queue;
        queue.index = index;
        Track opened = new Track(queue, queue.items.get(index), model.playbackModeRevision());
        track = opened;
        main.postDelayed(opened.timeout, 20000);
        changed();
        loadArtwork(opened);
        if (known != null && known.playbackIdentity != null) {
            readResume(opened, known);
            return;
        }
        network.execute(() -> {
            try {
                LanClient.Detail detail = LanClient.detail(queue.session, opened.resource.resourceId);
                main.post(() -> {
                    if (track != opened) return;
                    if ("audio".equals(detail.mediaKind)) readResume(opened, detail);
                    else fail(opened, "电脑上的音频暂不可用。");
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (track != opened) return;
                    if (error.status == 401) model.mediaSessionExpired(queue.session);
                    else fail(opened, "电脑上的音频暂不可用。");
                });
            } catch (IOException | JSONException failure) {
                main.post(() -> {
                    if (track != opened) return;
                    if (known != null) readResume(opened, known);
                    else fail(opened, "无法读取音频详情。");
                });
            }
        });
    }

    private void loadArtwork(Track opened) {
        String coverId = opened.resource.coverId;
        if (coverId == null || coverId.isEmpty()) return;
        opened.artwork = model.covers.cached(coverId);
        if (opened.artwork != null) {
            changed();
            return;
        }
        network.execute(() -> {
            try {
                byte[] bytes = LanClient.cover(opened.queue.session, coverId);
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                options.inSampleSize = 1;
                while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 512) {
                    options.inSampleSize *= 2;
                }
                options.inJustDecodeBounds = false;
                Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                main.post(() -> {
                    if (track != opened) return;
                    opened.artwork = bitmap;
                    changed();
                });
            } catch (IOException ignored) {
                // Keep the audio icon when the cover is unavailable.
            }
        });
    }

    private void readResume(Track current, LanClient.Detail detail) {
        current.title = detail.name;
        LanClient.PlaybackIdentity identity = detail.playbackIdentity;
        if (identity != null && current.queue.session.libraryId.equals(identity.libraryId)) {
            current.identity = identity;
        }
        if (model.isPlaybackSyncMode()) {
            if (current.identity != null) {
                if (readSync(current, false)) return;
            }
            current.syncUnavailable = true;
        } else if (current.identity != null) {
            LocalPlaybackHistory.Record saved = model.localPlayback(identity.libraryId, identity.playbackId);
            if (saved != null && !saved.completed) current.position = bounded(saved.positionMs);
        }
        prepare(current);
    }

    private boolean readSync(Track current, boolean keepPosition) {
        if (current.mode != model.playbackModeRevision()) return false;
        PlaybackSyncController sync = model.createPlaybackSyncController(current.queue.session, current.resource.resourceId,
                () -> current.finalDraining ? current.mode : model.playbackModeRevision());
        if (sync == null) return false;
        current.sync = sync;
        if (sync.read(current.listener(sync, keepPosition))) return true;
        current.sync = null;
        sync.cancelForModeChange();
        return false;
    }

    private void readFreshLease(Track current) {
        current.needsLease = false;
        if (!readSync(current, true)) {
            current.syncUnavailable = true;
            current.status = "当前播放不会同步进度";
            changed();
        }
    }

    private void beginSync(Track current) {
        if (!current.playing || !current.syncRead || current.beginAttempted || current.sync == null) return;
        current.beginAttempted = true;
        current.beginPending = current.sync.begin(current.listener(current.sync, true));
    }

    private void drain(Track current, PlaybackSyncController sync) {
        finalizing.add(sync);
        sync.closeAfterFinal(current.position, current.duration, current.finished);
    }

    private void prepare(Track current) {
        try {
            current.source = LanClient.media(current.queue.session, current.resource.resourceId, "audio");
            MediaPlayer player = new MediaPlayer();
            current.player = player;
            player.setAudioAttributes(attributes);
            player.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK);
            player.setOnPreparedListener(ready -> {
                if (track != current) return;
                current.ready = true;
                current.duration = Math.max(0, ready.getDuration());
                current.position = Math.min(current.position, Math.max(0, current.duration - 1));
                if (current.position == 0) {
                    ready(current);
                    return;
                }
                current.restoring = true;
                ready.setOnSeekCompleteListener(seeked -> {
                    if (track != current) return;
                    seeked.setOnSeekCompleteListener(null);
                    current.restoring = false;
                    ready(current);
                });
                try {
                    ready.seekTo(current.position, MediaPlayer.SEEK_CLOSEST);
                } catch (IllegalStateException failure) {
                    fail(current, "无法恢复音频播放位置。");
                }
            });
            player.setOnCompletionListener(finished -> {
                if (track != current) return;
                current.playing = false;
                current.finished = true;
                current.position = current.duration;
                save(current, true);
                if (canSkip(1)) skip(1);
                else {
                    audioManager.abandonAudioFocusRequest(focus);
                    changed();
                }
            });
            player.setOnErrorListener((failed, what, extra) -> {
                if (track != current) return true;
                if (current.source.failure == LanClient.MediaFailure.SESSION_INVALID) {
                    model.mediaSessionExpired(current.queue.session);
                } else fail(current, "无法继续播放，请检查音频或电脑连接。");
                return true;
            });
            player.setDataSource(current.source);
            player.prepareAsync();
        } catch (JSONException | RuntimeException failure) {
            fail(current, "无法加载此音频。");
        }
    }

    private void ready(Track current) {
        main.removeCallbacks(current.timeout);
        play();
        changed();
    }

    private void tick() {
        Track current = track;
        if (!playing()) return;
        capture(current);
        save(current, false);
        changed();
        main.postDelayed(tick, 1000);
    }

    private void capture(Track current) {
        if (!current.ready || current.finished || current.seeking) return;
        try {
            current.position = PlaybackResumeState.clampPosition(current.player.getCurrentPosition(), current.duration);
        } catch (IllegalStateException ignored) {
            // The last sample remains valid after a player error.
        }
    }

    private void save(Track current, boolean force) {
        if (!current.started || current.identity == null || current.mode != model.playbackModeRevision()) return;
        if (current.sync != null) {
            current.sync.position(current.position, current.duration, current.finished, force);
        } else if (!model.isPlaybackSyncMode()) {
            model.rememberLocalPlayback(current.identity.libraryId, current.identity.playbackId,
                    current.title, "audio", current.position, current.duration, current.finished, force);
        }
    }

    private void retireTrack() {
        Track current = track;
        if (current == null) return;
        track = null;
        capture(current);
        save(current, true);
        if (current.pauseDrain != null) current.finalDraining = true;
        if (current.sync != null) {
            if (current.started && current.beginAttempted) {
                current.finalDraining = true;
                drain(current, current.sync);
            } else {
                current.sync.cancelForModeChange();
            }
        }
        main.removeCallbacks(current.timeout);
        main.removeCallbacks(tick);
        if (current.source != null) current.source.close();
        if (current.player != null) current.player.release();
        audioManager.abandonAudioFocusRequest(focus);
    }

    private void fail(Track failed, String message) {
        if (failed == null || failed != track) return;
        close();
        Toast.makeText(context, message, Toast.LENGTH_SHORT).show();
    }

    private void changed() {
        if (observer != null) observer.run();
        MobileAudioService.refresh(this);
    }

    private static int bounded(long value) {
        return (int) Math.max(0, Math.min(value, Integer.MAX_VALUE));
    }

    private final class Track {
        final Runnable timeout = () -> fail(this, "读取音频超时，请检查电脑连接。");
        final Queue queue;
        final LanClient.Resource resource;
        final long mode;
        String title;
        String status = "正在加载音频";
        Bitmap artwork;
        MediaPlayer player;
        LanClient.MediaSource source;
        LanClient.PlaybackIdentity identity;
        PlaybackSyncController sync;
        PlaybackSyncController pauseDrain;
        boolean ready;
        boolean restoring;
        boolean seeking;
        boolean playing;
        boolean started;
        boolean finished;
        volatile boolean finalDraining;
        boolean syncRead;
        boolean beginAttempted;
        boolean beginPending;
        boolean needsLease;
        boolean syncUnavailable;
        int position;
        int duration;

        Track(Queue queue, LanClient.Resource resource, long mode) {
            this.queue = queue;
            this.resource = resource;
            this.mode = mode;
            title = resource.name;
        }

        PlaybackSyncController.Listener listener(PlaybackSyncController expected, boolean keepPosition) {
            return new PlaybackSyncController.Listener() {
                private boolean current() { return track == Track.this && sync == expected; }

                @Override public void onRead(LanClient.PlaybackProgress progress) {
                    if (!current()) return;
                    syncRead = true;
                    if (keepPosition) {
                        beginSync(Track.this);
                    } else {
                        if (progress != null && !progress.completed) position = bounded(progress.positionMs);
                        prepare(Track.this);
                    }
                }

                @Override public void onReadUnavailable() {
                    if (!current()) return;
                    if (keepPosition) unavailable();
                    else {
                        syncUnavailable = true;
                        prepare(Track.this);
                    }
                }

                @Override public void onLeaseReady() {
                    if (!current()) return;
                    beginPending = false;
                    capture(Track.this);
                    save(Track.this, true);
                }

                @Override public void onLeaseUnavailable() {
                    if (current()) unavailable();
                }

                @Override public void onRetired() {
                    if (!current()) return;
                    unavailable();
                    if (player == null) prepare(Track.this);
                }

                private void unavailable() {
                    beginPending = false;
                    sync = null;
                    expected.cancelForModeChange();
                    syncUnavailable = true;
                    status = "当前播放不会同步进度";
                    changed();
                }
            };
        }
    }

    private static final class Queue {
        final LanClient.Session session;
        final List<LanClient.Resource> items = new ArrayList<>();
        int index;

        Queue(LanClient.Session session, LanClient.Resource selected, List<LanClient.Resource> context) {
            this.session = session;
            Set<String> seen = new HashSet<>();
            for (LanClient.Resource candidate : context) {
                if (candidate.resourceId.isEmpty() || !"audio".equals(candidate.type)) continue;
                if (!seen.add(candidate.resourceId)) continue;
                items.add(candidate);
            }
            for (int i = 0; i < items.size(); i++) {
                if (items.get(i).resourceId.equals(selected.resourceId)) {
                    items.set(i, selected);
                    index = i;
                    return;
                }
            }
            items.clear();
            items.add(selected);
        }
    }
}
