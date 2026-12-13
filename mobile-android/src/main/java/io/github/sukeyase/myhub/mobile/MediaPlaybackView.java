package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Build;
import android.text.TextUtils;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.Window;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityManager;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;

import java.util.Locale;

import io.github.sukeyase.myhub.mobile.IconView.Icon;
import io.github.sukeyase.myhub.mobile.VideoSpeedOverlay.Rate;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class MediaPlaybackView extends LinearLayout implements TextureView.SurfaceTextureListener {
    private static final int PREPARE_TIMEOUT_MS = 16000;
    private final MobileUi ui;
    private final MobileModel model;
    private final LanClient.Session session;
    private final String resourceId;
    private final String title;
    private final LanClient.PlaybackIdentity playbackIdentity;
    private final boolean syncModeAtStart;
    private final long playbackModeRevisionAtStart;
    private final PlaybackResumeState resumeState;
    private final String kind;
    private final Runnable onSessionExpired;
    private final AudioManager audioManager;
    private final AudioAttributes audioAttributes;
    private final AudioFocusRequest focus;
    private final ImageButton playback;
    private final TextView status;
    private final SeekBar progress;
    private final TextView times;
    private final TextView audioState;
    private final TextView totalTime;
    private final LinearLayout audioTimes;
    private final VideoChrome videoChrome;
    private final TextureView video;
    private final Runnable prepareTimeout = this::onPrepareTimeout;
    private final Runnable tick = this::updateProgress;

    private MediaPlayer player;
    private LanClient.MediaSource source;
    private Surface surface;
    private int videoWidth;
    private int videoHeight;
    private int duration;
    private boolean preparing;
    private boolean playing;
    private boolean scrubbing;
    private boolean finished;
    private boolean focused;
    private boolean retryableFailure;
    private boolean terminalFailure;
    private boolean playbackTouched;
    private boolean suspended;
    private boolean restartFromBeginning;
    private boolean syncReadPending;
    private boolean syncReadFinished;
    private boolean syncReadSucceeded;
    private boolean syncBeginPending;
    private boolean syncLeaseReady;
    private boolean syncUnavailable;
    private boolean syncRetired;
    private boolean released;
    private PlaybackSyncController syncController;
    private int checkpointPositionMs;
    private Rate selectedSpeed = Rate.NORMAL;
    private boolean boostActive;
    private boolean boostApplied;
    private Rate appliedSpeed = Rate.NORMAL;

    MediaPlaybackView(MobileUi ui, MobileModel model, LanClient.Session session,
                      LanClient.Resource resource, LanClient.Detail detail,
                      Runnable onSessionExpired, String videoTitle, Runnable onBack,
                      Runnable fullscreen) {
        super(ui.context);
        this.ui = ui;
        this.model = model;
        this.session = session;
        resourceId = resource.resourceId;
        title = videoTitle == null ? resource.name : videoTitle;
        playbackIdentity = detail == null ? null : detail.playbackIdentity;
        syncModeAtStart = model.isPlaybackSyncMode();
        playbackModeRevisionAtStart = model.playbackModeRevision();
        resumeState = new PlaybackResumeState(session, resourceId);
        boolean isVideo = videoTitle != null;
        kind = isVideo ? "video" : "audio";
        this.onSessionExpired = onSessionExpired;
        if (!syncModeAtStart && playbackIdentity != null) {
            LocalPlaybackHistory.Record saved = model.localPlayback(
                    playbackIdentity.libraryId, playbackIdentity.playbackId);
            if (saved != null) {
                duration = boundedPosition(saved.durationMs);
                checkpointPositionMs = boundedPosition(saved.completed ? saved.durationMs : saved.positionMs);
                finished = saved.completed;
            }
        }
        setOrientation(VERTICAL);
        audioManager = ui.context.getSystemService(AudioManager.class);
        audioAttributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(isVideo ? AudioAttributes.CONTENT_TYPE_MOVIE
                        : AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(audioAttributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> {
                    if (change < 0 && playing) pause();
                })
                .build();

        status = ui.liveText();
        playback = playerButton(this::togglePlayback, ui.colors.primary, ui.colors.onPrimary);
        progress = new SeekBar(ui.context);
        progress.setContentDescription("播放进度");
        progress.setMinimumHeight(ui.dp(48));
        progress.setProgressTintList(ColorStateList.valueOf(ui.colors.primary));
        progress.setThumbTintList(ColorStateList.valueOf(ui.colors.primary));
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int value, boolean fromUser) {
                if (!fromUser) return;
                showTime(value);
                if (!scrubbing) seek(value);
                if (videoChrome != null) videoChrome.scheduleHide();
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {
                scrubbing = true;
                if (videoChrome != null) videoChrome.scheduleHide();
            }

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {
                scrubbing = false;
                seek(seekBar.getProgress());
                if (videoChrome != null) videoChrome.scheduleHide();
            }
        });
        times = ui.text("", 13, ui.colors.muted);
        times.setTypeface(Typeface.MONOSPACE);

        if (isVideo) {
            audioState = null;
            totalTime = null;
            audioTimes = null;
            video = new TextureView(ui.context);
            video.setOpaque(false);
            video.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            video.setSurfaceTextureListener(this);
            video.setVisibility(INVISIBLE);
            videoChrome = new VideoChrome(title, onBack, fullscreen);
            addView(videoChrome.frame, new LayoutParams(MATCH, MATCH));
        } else {
            videoChrome = null;
            video = null;
            setBackground(ui.shape(ui.colors.primarySoft, ui.colors.border, 16));
            setPadding(ui.dp(14), ui.dp(10), ui.dp(10), ui.dp(10));
            LinearLayout actionRow = ui.row();
            LinearLayout info = ui.weightedColumn(actionRow, 1, 0);
            info.setPaddingRelative(0, 0, ui.dp(12), 0);
            ui.add(info, ui.heading("音频播放", 15), 0);
            audioState = ui.text("", 13, ui.colors.muted);
            ui.add(info, audioState, 2);
            ui.add(info, status, 2);
            actionRow.addView(playback, new LayoutParams(ui.dp(48), ui.dp(48)));
            ui.add(this, actionRow, 0);

            // Keep the seek track aligned with its elapsed and total time labels.
            progress.setPaddingRelative(ui.dp(10), 0, ui.dp(10), 0);
            ui.add(this, progress, 2);
            totalTime = ui.text("", 13, ui.colors.muted);
            totalTime.setTypeface(Typeface.MONOSPACE);
            totalTime.setGravity(Gravity.END);
            audioTimes = ui.row();
            audioTimes.setPaddingRelative(ui.dp(10), 0, ui.dp(10), 0);
            audioTimes.addView(times, new LayoutParams(0, WRAP, 1));
            audioTimes.addView(totalTime, new LayoutParams(WRAP, WRAP));
            ui.add(this, audioTimes, 0);
            showStatus("", false);
        }
        renderControls();
    }

    void setVideoFullscreen(boolean landscape, boolean canRotate) {
        videoChrome.setFullscreen(landscape, canRotate);
        requestLayout();
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        if (videoChrome != null && !videoChrome.landscape) {
            int height = Math.round(MeasureSpec.getSize(widthMeasureSpec) * 9f / 16f);
            heightMeasureSpec = MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY);
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec);
    }

    void setOverlayInsets(int left, int top, int right, int bottom) {
        videoChrome.setInsets(left, top, right, bottom);
    }

    boolean dismissSpeedOverlay() {
        return videoChrome.dismissSpeedOverlay();
    }

    private void togglePlayback() {
        if (preparing) return;
        if (playing) pause();
        else play();
    }

    void autoplayVideo() {
        videoChrome.setControlsVisible(false);
        play();
    }

    void play() {
        if (released || preparing || playing || terminalFailure) return;
        suspended = false;
        if (awaitSyncRead()) return;
        if (player != null) {
            if (finished) {
                preparing = true;
                restartFromBeginning = true;
                showStatus("正在从头播放…", false);
                renderControls();
                postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS);
                try {
                    player.setOnSeekCompleteListener(seeker -> {
                        if (seeker != player) return;
                        seeker.setOnSeekCompleteListener(null);
                        removeCallbacks(prepareTimeout);
                        preparing = false;
                        start();
                    });
                    player.seekTo(0, MediaPlayer.SEEK_CLOSEST);
                } catch (IllegalStateException error) {
                    failRecoverable("无法从头重新播放。");
                }
                return;
            }
            start();
            return;
        }
        if (finished) {
            restartFromBeginning = true;
        }
        resumeState.setResumeOnForeground(false);
        preparing = true;
        showStatus(checkpointPositionMs > 0
                ? "正在恢复到 " + formatTime(checkpointPositionMs) + "…" : "正在加载…", false);
        renderControls();
        postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS);
        if (video == null) {
            prepare(null);
        } else {
            video.setVisibility(VISIBLE);
            if (video.isAvailable()) prepare(video.getSurfaceTexture());
        }
    }

    private boolean awaitSyncRead() {
        if (!syncModeAtStart || syncRetired || syncUnavailable || syncReadFinished || syncLeaseReady) return false;
        if (model.playbackModeRevision() != playbackModeRevisionAtStart) {
            syncUnavailable = true;
            return false;
        }
        if (playbackIdentity == null || !session.playbackSyncEnabled
                || !session.libraryId.equals(playbackIdentity.libraryId)) {
            syncUnavailable = true;
            showSyncUnavailable("此资源无法与电脑同步；本次进度不会保存。");
            return false;
        }
        if (syncReadPending) return true;
        if (syncController == null) syncController = model.createPlaybackSyncController(session, resourceId);
        if (syncController == null) {
            syncUnavailable = true;
            showSyncUnavailable("电脑同步暂不可用；本次将从头播放。");
            return false;
        }
        PlaybackSyncController requested = syncController;
        syncReadPending = true;
        preparing = true;
        showStatus("正在读取电脑播放进度…", false);
        renderControls();
        postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS);
        boolean started = requested.read(new PlaybackSyncController.Listener() {
            @Override
            public void onRead(LanClient.PlaybackProgress saved) {
                if (syncController != requested || released) return;
                boolean retainedPlayerReady = player != null;
                syncReadPending = false;
                syncReadFinished = true;
                syncReadSucceeded = true;
                preparing = false;
                removeCallbacks(prepareTimeout);
                restartFromBeginning = false;
                if (retainedPlayerReady) {
                    try {
                        duration = Math.max(0, player.getDuration());
                    } catch (IllegalStateException ignored) {
                        duration = 0;
                    }
                }
                if (saved != null) {
                    if (!retainedPlayerReady) duration = boundedPosition(saved.durationMs);
                    checkpointPositionMs = boundedPosition(saved.positionMs);
                    if (duration > 0) checkpointPositionMs = Math.min(checkpointPositionMs, duration);
                    finished = saved.completed;
                    if (finished && duration > 0) checkpointPositionMs = duration;
                    progress.setMax(Math.max(1, duration));
                    progress.setProgress(checkpointPositionMs);
                    showTime(checkpointPositionMs);
                } else {
                    if (!retainedPlayerReady) duration = 0;
                    checkpointPositionMs = 0;
                    finished = false;
                }
                progress.setMax(Math.max(1, duration));
                if (retainedPlayerReady) {
                    seekRetainedPlayerToCandidate();
                    return;
                }
                showStatus("", false);
                renderControls();
                play();
            }

            @Override
            public void onReadUnavailable() {
                if (syncController != requested || released) return;
                syncReadPending = false;
                syncReadFinished = true;
                syncReadSucceeded = false;
                syncUnavailable = true;
                preparing = false;
                removeCallbacks(prepareTimeout);
                showSyncUnavailable("暂时无法读取电脑进度；本次从头播放，进度不会同步。");
                play();
            }

            @Override
            public void onLeaseReady() {
                if (syncController != requested || released) return;
                syncBeginPending = false;
                syncLeaseReady = true;
                // The begin response only grants ownership; its progress must never replace the read candidate.
                requested.position(checkpointPositionMs, duration, finished, true);
            }

            @Override
            public void onLeaseUnavailable() {
                if (syncController != requested || released) return;
                syncBeginPending = false;
                syncLeaseReady = false;
                syncUnavailable = true;
                syncController = null;
                showSyncUnavailable("电脑无法授予进度同步；当前播放会继续，但不会同步进度。");
            }

            @Override
            public void onRetired() {
                if (released) return;
                syncRetired = true;
                if (syncController != requested) return;
                syncController = null;
                syncLeaseReady = false;
                syncUnavailable = true;
                if (syncReadPending) {
                    syncReadPending = false;
                    syncReadFinished = true;
                    syncReadSucceeded = false;
                    checkpointPositionMs = 0;
                    duration = 0;
                    finished = false;
                    preparing = false;
                    removeCallbacks(prepareTimeout);
                    showSyncUnavailable("电脑端播放记录无法读取；本次从头播放，进度不会同步。");
                    play();
                } else {
                    syncBeginPending = false;
                    showSyncUnavailable("电脑端播放记录已更改，本次进度不会继续同步。");
                }
            }
        });
        if (!started) {
            syncReadPending = false;
            syncReadFinished = true;
            syncReadSucceeded = false;
            syncUnavailable = true;
            syncController = null;
            preparing = false;
            removeCallbacks(prepareTimeout);
            showSyncUnavailable("电脑同步暂不可用；本次从头播放，进度不会同步。");
            return false;
        }
        return true;
    }

    private void showSyncUnavailable(String message) {
        Toast.makeText(ui.context, message, Toast.LENGTH_LONG).show();
    }

    private void seekRetainedPlayerToCandidate() {
        MediaPlayer current = player;
        if (current == null) {
            play();
            return;
        }
        int target = finished ? 0 : duration > 0
                ? Math.min(checkpointPositionMs, duration - 1) : checkpointPositionMs;
        if (!finished) checkpointPositionMs = target;
        restartFromBeginning = finished;
        preparing = true;
        showStatus("正在应用电脑播放进度…", false);
        renderControls();
        postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS);
        try {
            current.setOnSeekCompleteListener(seeker -> {
                if (seeker != player) return;
                seeker.setOnSeekCompleteListener(null);
                removeCallbacks(prepareTimeout);
                preparing = false;
                start();
            });
            current.seekTo(target, MediaPlayer.SEEK_CLOSEST);
        } catch (IllegalStateException error) {
            failRecoverable("无法恢复电脑播放进度。");
        }
    }

    private void prepare(SurfaceTexture texture) {
        if (!preparing || player != null) return;
        try {
            source = LanClient.media(session, resourceId, kind);
            MediaPlayer next = new MediaPlayer();
            player = next;
            appliedSpeed = Rate.NORMAL;
            boostApplied = false;
            next.setAudioAttributes(audioAttributes);
            if (texture != null) attachSurface(texture);
            next.setOnPreparedListener(ready -> {
                if (ready != player) return;
                duration = Math.max(0, ready.getDuration());
                progress.setMax(Math.max(1, duration));
                int resumeAt = restartFromBeginning || duration <= 0 ? 0
                        : Math.max(0, Math.min(checkpointPositionMs, duration - 1));
                if (!restartFromBeginning) checkpointPositionMs = resumeAt;
                progress.setProgress(resumeAt);
                showTime(resumeAt);
                if (resumeAt > 0) {
                    showStatus("正在恢复到 " + formatTime(resumeAt) + "…", false);
                    ready.setOnSeekCompleteListener(seeker -> {
                        if (seeker != player) return;
                        seeker.setOnSeekCompleteListener(null);
                        removeCallbacks(prepareTimeout);
                        preparing = false;
                        start();
                    });
                    try {
                        ready.seekTo(resumeAt, MediaPlayer.SEEK_CLOSEST);
                    } catch (IllegalStateException error) {
                        failRecoverable("无法恢复播放位置。");
                    }
                } else {
                    removeCallbacks(prepareTimeout);
                    preparing = false;
                    start();
                }
            });
            next.setOnVideoSizeChangedListener((ready, width, height) -> {
                if (ready != player) return;
                videoWidth = width;
                videoHeight = height;
                fitVideo();
            });
            next.setOnCompletionListener(completed -> {
                if (completed != player) return;
                playing = false;
                finished = true;
                retryableFailure = false;
                terminalFailure = false;
                checkpointPositionMs = duration;
                resumeState.setResumeOnForeground(false);
                rememberCheckpoint(true);
                abandonFocus();
                removeCallbacks(tick);
                progress.setProgress(duration);
                showTime(duration);
                showStatus("", false);
                renderControls();
                if (videoChrome != null) {
                    videoChrome.cancelGesture();
                    videoChrome.setControlsVisible(true);
                    videoChrome.advanceOnCompletion();
                }
            });
            next.setOnErrorListener((failed, what, extra) -> {
                if (failed != player) return true;
                captureCurrentPosition();
                LanClient.MediaFailure failure = source == null
                        ? LanClient.MediaFailure.INVALID_MEDIA : source.failure;
                if (failure == LanClient.MediaFailure.SESSION_INVALID) {
                    release();
                    onSessionExpired.run();
                } else if (failure == LanClient.MediaFailure.NETWORK) {
                    failRecoverable("网络中断。");
                } else if (failure == LanClient.MediaFailure.RESOURCE_UNAVAILABLE) {
                    failTerminal("电脑上的媒体文件暂不可用，请返回详情刷新后再试。");
                } else {
                    failTerminal("无法解码此媒体格式或文件已损坏，不能继续播放。");
                }
                return true;
            });
            next.setOnInfoListener((ready, what, extra) -> {
                if (ready != player) return false;
                if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) {
                    showStatus("正在缓冲…", false);
                    return true;
                }
                if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) {
                    showStatus("", false);
                    return true;
                }
                return false;
            });
            next.setDataSource(source);
            next.prepareAsync();
        } catch (JSONException | RuntimeException error) {
            failTerminal("无法加载此媒体，请返回详情刷新后再试。");
        }
    }

    private void start() {
        if (audioManager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            showStatus("手机音频正在使用，请稍后重试。", true);
            renderControls();
            return;
        }
        focused = true;
        try {
            player.start();
            if (restartFromBeginning) {
                checkpointPositionMs = 0;
                restartFromBeginning = false;
                progress.setProgress(0);
                showTime(0);
            }
            playing = true;
            finished = false;
            retryableFailure = false;
            terminalFailure = false;
            playbackTouched = true;
            resumeState.setResumeOnForeground(false);
            rememberCheckpoint(true);
            acquireSyncLeaseAfterStart();
            showStatus("", false);
            renderControls();
            applySelectedSpeed();
            if (videoChrome != null) videoChrome.scheduleHide();
            updateProgress();
        } catch (IllegalStateException error) {
            failRecoverable("播放已中断。");
        }
    }

    private void acquireSyncLeaseAfterStart() {
        if (!syncModeAtStart || !syncReadSucceeded || syncRetired || syncUnavailable || syncLeaseReady
                || syncBeginPending || model.playbackModeRevision() != playbackModeRevisionAtStart) return;
        PlaybackSyncController requested = syncController;
        if (requested == null) {
            syncUnavailable = true;
            showSyncUnavailable("电脑同步已失效；当前播放会继续，但不会同步进度。");
            return;
        }
        syncBeginPending = true;
        boolean started = requested.begin(new PlaybackSyncController.Listener() {
            @Override public void onRead(LanClient.PlaybackProgress ignored) { }
            @Override public void onReadUnavailable() { }

            @Override
            public void onLeaseReady() {
                if (syncController != requested || released) return;
                syncBeginPending = false;
                syncLeaseReady = true;
                // The read candidate remains authoritative even if begin returns newer progress.
                requested.position(checkpointPositionMs, duration, finished, true);
            }

            @Override
            public void onLeaseUnavailable() {
                if (syncController != requested || released) return;
                syncBeginPending = false;
                syncLeaseReady = false;
                syncUnavailable = true;
                syncController = null;
                showSyncUnavailable("电脑无法授予进度同步；当前播放会继续，但不会同步进度。");
            }

            @Override
            public void onRetired() {
                if (released) return;
                syncRetired = true;
                if (syncController != requested) return;
                syncBeginPending = false;
                syncLeaseReady = false;
                syncUnavailable = true;
                syncController = null;
                showSyncUnavailable("电脑端播放记录已更改，本次进度不会继续同步。");
            }
        });
        if (!started) {
            syncBeginPending = false;
            syncLeaseReady = false;
            syncUnavailable = true;
            syncController = null;
            showSyncUnavailable("电脑同步已失效；当前播放会继续，但不会同步进度。");
        }
    }

    private void pause() {
        try {
            if (videoChrome != null) videoChrome.clearBoost();
            player.pause();
            captureCurrentPosition();
            playing = false;
            resumeState.setResumeOnForeground(false);
            abandonFocus();
            removeCallbacks(tick);
            boolean closePendingBegin = syncBeginPending;
            if (closePendingBegin) closeSyncControllerAfterStop();
            showStatus("", false);
            renderControls();
            if (videoChrome != null) videoChrome.setControlsVisible(true);
        } catch (IllegalStateException error) {
            failRecoverable("播放已中断。");
        }
    }

    private void seek(int position) {
        if (player == null || preparing || duration <= 0) return;
        try {
            player.seekTo(Math.min(position, duration - 1), MediaPlayer.SEEK_CLOSEST);
            checkpointPositionMs = Math.max(0, Math.min(position, duration - 1));
            restartFromBeginning = false;
            rememberCheckpoint(true);
            if (finished) {
                finished = false;
                resumeState.setResumeOnForeground(false);
                renderControls();
            }
        } catch (IllegalStateException error) {
            failRecoverable("无法调整播放进度。");
        }
    }

    private void updateProgress() {
        if (!playing || player == null) return;
        try {
            applySelectedSpeed();
            if (!scrubbing && (videoChrome == null || !videoChrome.gesture.seeking())) {
                int position = player.getCurrentPosition();
                progress.setProgress(position);
                showTime(position);
                checkpointPositionMs = Math.max(0, Math.min(position, duration));
                rememberCheckpoint();
            }
            postDelayed(tick, 350);
        } catch (IllegalStateException error) {
            failRecoverable("播放已中断。");
        }
    }

    private void selectSpeed(Rate speed) {
        selectedSpeed = speed;
        rememberCheckpoint();
        videoChrome.renderSpeed(speed, true);
        applySelectedSpeed();
        videoChrome.dismissSpeedOverlay();
    }

    private void applySelectedSpeed() {
        Rate target = boostActive ? Rate.DOUBLE : selectedSpeed;
        if (!playing || target == appliedSpeed) return;
        try {
            // A positive PlaybackParams speed can start a paused player.
            if (!player.isPlaying()) return;
            player.setPlaybackParams(new PlaybackParams()
                    .setPitch(1f)
                    .setAudioFallbackMode(PlaybackParams.AUDIO_FALLBACK_MODE_FAIL)
                    .setSpeed(target.value));
            appliedSpeed = target;
            boostApplied = boostActive;
        } catch (IllegalArgumentException | IllegalStateException error) {
            if (boostActive) {
                boostActive = false;
                return;
            }
            if (boostApplied) return;
            selectedSpeed = appliedSpeed;
            videoChrome.renderSpeed(selectedSpeed, true);
            Toast.makeText(ui.context, "此视频暂不支持所选倍速。", Toast.LENGTH_SHORT).show();
        }
    }

    private void renderControls() {
        String label = video == null ? "播放音频" : "播放视频";
        if (playing) label = "暂停";
        else if (terminalFailure) label = "无法播放";
        else if (retryableFailure) label = checkpointPositionMs > 0 ? "继续播放" : "重试播放";
        else if (finished) label = "重新播放";
        else if (duration > 0) label = "继续播放";
        playback.setImageResource(playing ? R.drawable.myhub_pause : R.drawable.myhub_play);
        playback.setContentDescription(label);
        playback.setEnabled(!preparing && !terminalFailure);
        int timelineVisibility = duration > 0 ? VISIBLE : GONE;
        progress.setVisibility(timelineVisibility);
        if (videoChrome == null) {
            audioState.setText(playing ? "播放中" : terminalFailure ? "无法播放"
                    : retryableFailure ? "播放中断，可继续" : finished ? "播放完毕"
                    : duration > 0 ? "已暂停" : "未播放");
            audioTimes.setVisibility(timelineVisibility);
        } else {
            times.setVisibility(timelineVisibility);
            videoChrome.frame.setKeepScreenOn(playing);
            videoChrome.renderSpeed(selectedSpeed, player != null && !preparing);
        }
    }

    private void showTime(int position) {
        String elapsed = formatTime(position);
        String total = formatTime(duration);
        if (totalTime == null) {
            setTextIfChanged(times, elapsed + " / " + total);
        } else {
            setTextIfChanged(times, elapsed);
            setTextIfChanged(totalTime, total);
        }
    }

    private void setTextIfChanged(TextView view, String value) {
        if (!value.contentEquals(view.getText())) view.setText(value);
    }

    static String formatTime(int millis) {
        return formatSeconds(Math.max(0, millis) / 1000);
    }

    private static int boundedPosition(long millis) {
        return (int) Math.max(0, Math.min((long) Integer.MAX_VALUE, millis));
    }

    static String formatSeconds(int seconds) {
        int hours = seconds / 3600;
        if (hours > 0) return String.format(Locale.getDefault(), "%d:%02d:%02d",
                hours, seconds / 60 % 60, seconds % 60);
        return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60);
    }

    private void showStatus(String message, boolean error) {
        if (audioState != null) audioState.setVisibility(message.isEmpty() ? VISIBLE : GONE);
        int normalColor = videoChrome == null ? ui.colors.muted : 0xFFE4E7EB;
        status.setTextColor(error ? ui.colors.error : normalColor);
        ui.setStatus(status, message);
        if (error && videoChrome != null) videoChrome.setControlsVisible(true);
    }

    private void captureCurrentPosition() {
        MediaPlayer current = player;
        if (current == null || preparing || finished) {
            rememberCheckpoint(true);
            return;
        }
        try {
            int currentPosition = current.getCurrentPosition();
            if (currentPosition > 0 || checkpointPositionMs == 0) {
                checkpointPositionMs = Math.max(0, Math.min(currentPosition, duration));
            }
        } catch (IllegalStateException ignored) {
            // Keep the last position confirmed by the progress ticker or a user seek.
        }
        rememberCheckpoint(true);
    }

    private void rememberCheckpoint() {
        rememberCheckpoint(false);
    }

    private void rememberCheckpoint(boolean force) {
        resumeState.rememberPosition(checkpointPositionMs, duration);
        resumeState.rememberRate(selectedSpeed.value);
        if (!playbackTouched || playbackIdentity == null) return;
        if (syncModeAtStart) {
            if (syncLeaseReady && syncController != null && model.isPlaybackSyncMode()
                    && model.playbackModeRevision() == playbackModeRevisionAtStart) {
                syncController.position(checkpointPositionMs, duration, finished, force);
            }
        } else if (model.playbackModeRevision() == playbackModeRevisionAtStart
                && !model.isPlaybackSyncMode()) {
            model.rememberLocalPlayback(playbackIdentity.libraryId, playbackIdentity.playbackId,
                    title, kind, checkpointPositionMs, duration, finished, force);
        }
    }

    private void onPrepareTimeout() {
        if (syncReadPending) {
            syncReadPending = false;
            syncReadFinished = true;
            syncReadSucceeded = false;
            syncUnavailable = true;
            preparing = false;
            PlaybackSyncController current = syncController;
            syncController = null;
            if (current != null) current.cancelForModeChange();
            showSyncUnavailable("读取电脑播放进度超时；本次从头播放，进度不会同步。");
            play();
            return;
        }
        if (!syncBeginPending) {
            failRecoverable("加载超时。");
            return;
        }
        syncBeginPending = false;
        syncUnavailable = true;
        preparing = false;
        if (syncController != null) syncController.cancelForModeChange();
        syncController = null;
        showSyncUnavailable("读取电脑播放进度超时。再次播放将从头开始。");
        renderControls();
    }

    private void failRecoverable(String reason) {
        captureCurrentPosition();
        disposePlayer();
        retryableFailure = true;
        terminalFailure = false;
        resumeState.setResumeOnForeground(false);
        rememberCheckpoint();
        progress.setProgress(checkpointPositionMs);
        showTime(checkpointPositionMs);
        String message = checkpointPositionMs > 0
                ? reason + " 已保留到 " + formatTime(checkpointPositionMs) + "，联网后点继续播放可从这里恢复。"
                : reason + " 联网后点重试播放。";
        showStatus(message, true);
        renderControls();
    }

    private void failTerminal(String message) {
        captureCurrentPosition();
        disposePlayer();
        retryableFailure = false;
        terminalFailure = true;
        resumeState.markTerminal();
        rememberCheckpoint();
        progress.setProgress(checkpointPositionMs);
        showTime(checkpointPositionMs);
        showStatus(message, true);
        renderControls();
    }

    private void abandonFocus() {
        if (!focused) return;
        focused = false;
        audioManager.abandonAudioFocusRequest(focus);
    }

    private void closeSyncControllerAfterStop() {
        PlaybackSyncController current = syncController;
        if (current == null) return;
        syncController = null;
        boolean canSave = playbackTouched && syncReadSucceeded
                && (syncLeaseReady || syncBeginPending) && model.isPlaybackSyncMode()
                && model.playbackModeRevision() == playbackModeRevisionAtStart;
        syncLeaseReady = false;
        syncBeginPending = false;
        if (canSave) {
            current.closeAfterFinal(checkpointPositionMs, duration, finished);
            syncReadFinished = false;
            syncReadSucceeded = false;
            syncUnavailable = false;
        }
        else current.cancelForModeChange();
    }

    private void cancelPreStartSyncForSuspend() {
        PlaybackSyncController current = syncController;
        syncController = null;
        syncReadPending = false;
        syncReadFinished = false;
        syncReadSucceeded = false;
        syncBeginPending = false;
        syncLeaseReady = false;
        syncUnavailable = syncRetired;
        if (current != null) current.cancelForModeChange();
    }

    void suspend() {
        if (released || suspended) return;
        suspended = true;
        captureCurrentPosition();
        resumeState.markSuspended(playing || preparing);
        boolean syncWasStarted = syncModeAtStart && (syncLeaseReady || syncBeginPending);
        if (!syncWasStarted) cancelPreStartSyncForSuspend();
        disposePlayer();
        progress.setProgress(checkpointPositionMs);
        if (duration > 0) showTime(checkpointPositionMs);
        renderControls();
    }

    void resumeIfNeeded(LanClient.Session currentSession, String currentResourceId) {
        if (terminalFailure || !resumeState.takeResumeOnForeground(currentSession, currentResourceId)) return;
        checkpointPositionMs = resumeState.positionFor(currentSession, currentResourceId, duration);
        selectedSpeed = rateFor(resumeState.rateFor(currentSession, currentResourceId));
        progress.setProgress(checkpointPositionMs);
        if (duration > 0) showTime(checkpointPositionMs);
        if (videoChrome != null) videoChrome.setControlsVisible(true);
        play();
    }

    private static Rate rateFor(float value) {
        for (Rate rate : Rate.values()) {
            if (Math.abs(rate.value - value) < 0.001f) return rate;
        }
        return Rate.NORMAL;
    }

    void release() {
        if (released) return;
        if (!suspended) captureCurrentPosition();
        closeSyncControllerAfterStop();
        released = true;
        resumeState.clear();
        retryableFailure = false;
        terminalFailure = false;
        checkpointPositionMs = 0;
        finished = false;
        duration = 0;
        selectedSpeed = Rate.NORMAL;
        appliedSpeed = Rate.NORMAL;
        disposePlayer();
        if (video != null) {
            video.setVisibility(INVISIBLE);
            videoChrome.dismissSpeedOverlay();
            videoChrome.setControlsVisible(true);
        }
        showStatus("", false);
        renderControls();
    }

    private void disposePlayer() {
        if (videoChrome != null) videoChrome.cancelGesture();
        removeCallbacks(tick);
        removeCallbacks(prepareTimeout);
        MediaPlayer previous = player;
        player = null;
        if (source != null) {
            source.close();
            source = null;
        }
        if (previous != null) previous.release();
        releaseSurface();
        abandonFocus();
        preparing = false;
        playing = false;
        scrubbing = false;
        videoWidth = 0;
        videoHeight = 0;
    }

    @Override
    protected void onDetachedFromWindow() {
        if (!released) suspend();
        super.onDetachedFromWindow();
    }

    private void fitVideo() {
        if (video == null || videoWidth == 0 || videoHeight == 0
                || video.getWidth() == 0 || video.getHeight() == 0) return;
        float ratio = (float) videoWidth * video.getHeight() / ((float) videoHeight * video.getWidth());
        Matrix fit = new Matrix();
        fit.setScale(Math.min(1f, ratio), Math.min(1f, 1f / ratio),
                video.getWidth() / 2f, video.getHeight() / 2f);
        video.setTransform(fit);
    }

    @Override
    public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) {
        if (player == null) prepare(texture);
        else if (surface == null) {
            try {
                attachSurface(texture);
                fitVideo();
            } catch (IllegalStateException error) {
                failRecoverable("播放画面已中断。");
            }
        }
    }

    @Override
    public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) {
        fitVideo();
    }

    @Override
    public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
        if (player != null) {
            try {
                player.setSurface(null);
            } catch (IllegalStateException error) {
                failRecoverable("播放画面已中断。");
            }
        }
        releaseSurface();
        return true;
    }

    @Override
    public void onSurfaceTextureUpdated(SurfaceTexture texture) {
    }

    private void attachSurface(SurfaceTexture texture) {
        surface = new Surface(texture);
        player.setSurface(surface);
    }

    private void releaseSurface() {
        if (surface == null) return;
        surface.release();
        surface = null;
    }

    private ImageButton playerButton(Runnable onClick, int fill, int foreground) {
        ImageButton button = new ImageButton(ui.context);
        int padding = ui.dp(12);
        button.setPadding(padding, padding, padding, padding);
        button.setScaleType(ImageButton.ScaleType.CENTER_INSIDE);
        button.setImageTintList(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { ui.colors.muted, foreground }));
        button.setBackground(ui.actionBackground(fill, Color.TRANSPARENT, foreground, 24));
        button.setOnClickListener(view -> onClick.run());
        return button;
    }

    void cancelVideoGesture() {
        if (videoChrome != null) videoChrome.cancelGesture();
    }

    void setVideoQueue(Runnable previous, Runnable next, boolean available, boolean autoAdvance,
                       CompoundButton.OnCheckedChangeListener onAutoAdvanceChanged) {
        videoChrome.setQueue(previous, next, available, autoAdvance, onAutoAdvanceChanged);
    }

    private final class VideoChrome {
        private static final int PANEL = 0xF51A1C20;
        private static final int PANEL_BORDER = 0x6672747D;
        private static final int ROUND_ACTION = 0xDE26282D;
        private static final int HIDE_DELAY_MS = 4000;
        final FrameLayout frame = new FrameLayout(ui.context);
        final FrameLayout chrome = new FrameLayout(ui.context);
        final View toggleControls = new View(ui.context);
        final LinearLayout top = ui.row();
        final LinearLayout bottom = ui.column();
        final Button speed;
        final ImageButton fullscreen;
        final ImageButton previous;
        final ImageButton next;
        final Switch autoAdvance = new Switch(ui.context);
        boolean queueAvailable;
        Runnable advance;
        final TextView feedback = ui.text("", 16, Color.WHITE);
        final VideoGestureState gesture = new VideoGestureState();
        final Runnable hideFeedback = () -> feedback.setVisibility(GONE);
        final int slop = ViewConfiguration.get(ui.context).getScaledTouchSlop();
        GestureDetector detector;
        int gesturePosition;
        int previewPosition;
        int startVolume;
        float startBrightness;
        float downX;
        float downY;
        final VideoSpeedOverlay speedOverlay;
        final AccessibilityManager accessibility = ui.context.getSystemService(AccessibilityManager.class);
        final Runnable hide = () -> {
            if (canAutoHide()) setControlsVisible(false);
        };
        boolean controlsVisible;
        boolean landscape;

        VideoChrome(String title, Runnable onBack, Runnable onFullscreen) {
            int target = ui.dp(48);
            frame.setBackgroundColor(Color.BLACK);
            frame.addView(video, new FrameLayout.LayoutParams(MATCH, MATCH));
            frame.addView(chrome, new FrameLayout.LayoutParams(MATCH, MATCH));

            toggleControls.setFocusable(true);
            toggleControls.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            StateListDrawable surfaceFocus = new StateListDrawable();
            surfaceFocus.addState(new int[] { android.R.attr.state_focused },
                    ui.shape(Color.TRANSPARENT, Color.WHITE, 0));
            surfaceFocus.addState(new int[0], ui.shape(Color.TRANSPARENT, Color.TRANSPARENT, 0));
            toggleControls.setBackground(surfaceFocus);
            toggleControls.setOnClickListener(view -> setControlsVisible(!controlsVisible));
            chrome.addView(toggleControls, new FrameLayout.LayoutParams(MATCH, MATCH));
            setupGestureDetector();
            toggleControls.setOnTouchListener((view, event) -> handleGesture(event));
            feedback.setGravity(Gravity.CENTER);
            feedback.setPadding(ui.dp(16), ui.dp(10), ui.dp(16), ui.dp(10));
            feedback.setBackground(ui.shape(PANEL, PANEL_BORDER, 14));
            feedback.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            feedback.setVisibility(GONE);
            chrome.addView(feedback, new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER));

            top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                    new int[] { 0xBF000000, Color.TRANSPARENT }));
            ImageButton back = playerButton(onBack, ROUND_ACTION, Color.WHITE);
            back.setImageDrawable(Icon.BACK.drawable(ui.context, ui.dp(24)));
            back.setContentDescription("返回资源详情");
            top.addView(back, new LayoutParams(target, target));
            TextView heading = ui.text(title, 18, Color.WHITE);
            heading.setTypeface(MobileUi.MEDIUM);
            heading.setMaxLines(1);
            heading.setEllipsize(TextUtils.TruncateAt.END);
            heading.setShadowLayer(ui.dp(2), 0, ui.dp(1), Color.BLACK);
            LayoutParams headingParams = new LayoutParams(0, WRAP, 1);
            headingParams.setMarginStart(ui.dp(12));
            top.addView(heading, headingParams);
            autoAdvance.setText("连播");
            autoAdvance.setContentDescription("自动播放下一个视频");
            autoAdvance.setTextColor(Color.WHITE);
            autoAdvance.setSwitchPadding(ui.dp(8));
            autoAdvance.setPaddingRelative(ui.dp(8), 0, ui.dp(8), 0);
            autoAdvance.setMinHeight(target);
            autoAdvance.setGravity(Gravity.CENTER_VERTICAL);
            autoAdvance.setVisibility(GONE);
            top.addView(autoAdvance, new LayoutParams(WRAP, target));
            chrome.addView(top, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP));

            status.setGravity(Gravity.CENTER);
            status.setPadding(ui.dp(16), ui.dp(12), ui.dp(16), ui.dp(12));
            status.setBackground(ui.shape(PANEL, PANEL_BORDER, 14));
            FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER);
            statusParams.setMarginStart(ui.dp(24));
            statusParams.setMarginEnd(ui.dp(24));
            ui.setStatus(status, "");
            chrome.addView(status, statusParams);

            bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                    new int[] { 0xF0000000, 0xB0000000, Color.TRANSPARENT }));
            styleScrubber();
            bottom.addView(progress, new LayoutParams(MATCH, target));
            LinearLayout transport = ui.row();
            playback.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, Color.WHITE, 14));
            playback.setImageTintList(ColorStateList.valueOf(Color.WHITE));
            transport.addView(playback, new LayoutParams(target, target));
            previous = queueButton(Icon.BACK, "上一个视频");
            next = queueButton(Icon.NEXT, "下一个视频");
            transport.addView(previous, new LayoutParams(target, target));
            transport.addView(next, new LayoutParams(target, target));
            times.setTextColor(Color.WHITE);
            times.setMaxLines(2);
            times.setEllipsize(TextUtils.TruncateAt.END);
            times.setTypeface(MobileUi.MEDIUM);
            times.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            transport.addView(times, new LayoutParams(0, WRAP, 1));
            speed = ui.button(Rate.NORMAL.label, false, view -> openSpeedOverlay());
            speed.setPadding(ui.dp(8), 0, ui.dp(8), 0);
            speed.setTypeface(MobileUi.MEDIUM);
            speed.setTextColor(Color.WHITE);
            speed.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, Color.WHITE, 14));
            transport.addView(speed, new LayoutParams(WRAP, target));
            fullscreen = playerButton(() -> {
                scheduleHide();
                onFullscreen.run();
            }, Color.TRANSPARENT, Color.WHITE);
            transport.addView(fullscreen, new LayoutParams(target, target));
            bottom.addView(transport, new LayoutParams(MATCH, WRAP));
            chrome.addView(bottom, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.BOTTOM));

            speedOverlay = new VideoSpeedOverlay(ui, MediaPlaybackView.this::selectSpeed, this::dismissSpeedOverlay);
            frame.addView(speedOverlay, new FrameLayout.LayoutParams(MATCH, MATCH));
            setInsets(0, 0, 0, 0);
            setFullscreen(false, true);
            setControlsVisible(true);
        }

        private ImageButton queueButton(Icon icon, String label) {
            ImageButton button = playerButton(() -> {}, Color.TRANSPARENT, Color.WHITE);
            button.setImageDrawable(icon.drawable(ui.context, ui.dp(20)));
            button.setContentDescription(label);
            return button;
        }

        void setQueue(Runnable before, Runnable after, boolean available, boolean enabled,
                      CompoundButton.OnCheckedChangeListener onAutoAdvanceChanged) {
            bindQueueButton(previous, before);
            bindQueueButton(next, after);
            queueAvailable = available;
            advance = after;
            autoAdvance.setOnCheckedChangeListener(null);
            autoAdvance.setChecked(enabled);
            autoAdvance.setOnCheckedChangeListener(onAutoAdvanceChanged);
            autoAdvance.setVisibility(landscape && queueAvailable ? VISIBLE : GONE);
        }

        void advanceOnCompletion() {
            if (autoAdvance.isChecked() && advance != null) advance.run();
        }

        private void bindQueueButton(ImageButton button, Runnable action) {
            button.setOnClickListener(action == null ? null : view -> action.run());
            button.setVisibility(landscape && action != null ? VISIBLE : GONE);
        }

        void setFullscreen(boolean landscape, boolean canRotate) {
            cancelGesture();
            this.landscape = landscape;
            fullscreen.setImageResource(landscape ? R.drawable.myhub_fullscreen_exit
                    : R.drawable.myhub_fullscreen_enter);
            fullscreen.setContentDescription(landscape ? "退出全屏" : "全屏播放");
            fullscreen.setVisibility(canRotate ? VISIBLE : GONE);
            previous.setVisibility(landscape && previous.hasOnClickListeners() ? VISIBLE : GONE);
            next.setVisibility(landscape && next.hasOnClickListeners() ? VISIBLE : GONE);
            autoAdvance.setVisibility(landscape && queueAvailable ? VISIBLE : GONE);
            speedOverlay.setLandscape(landscape);
            setControlsVisible(controlsVisible);
        }

        private void setupGestureDetector() {
            detector = new GestureDetector(ui.context, new GestureDetector.SimpleOnGestureListener() {
                @Override
                public boolean onDown(MotionEvent event) {
                    return true;
                }

                @Override
                public boolean onSingleTapConfirmed(MotionEvent event) {
                    if (!released && !suspended) toggleControls.performClick();
                    return true;
                }

                @Override
                public boolean onDoubleTap(MotionEvent event) {
                    gesture.doubleTap();
                    float fraction = event.getX() / Math.max(1, toggleControls.getWidth());
                    if (fraction >= 1f / 3 && fraction <= 2f / 3) {
                        togglePlayback();
                        indicate(playing || preparing ? "播放" : "暂停", false);
                    } else if (canSeek()) {
                        boolean forward = fraction > 0.5f;
                        finishSeek(boundPosition(currentGesturePosition() + (forward ? 10000L : -10000L)));
                        indicate(forward ? "+10 秒" : "−10 秒", false);
                    }
                    return true;
                }

                @Override
                public void onLongPress(MotionEvent event) {
                    if (!playing || !gesture.boost()) return;
                    boostActive = true;
                    applySelectedSpeed();
                    if (boostActive) indicate("2×", true);
                }
            });
        }

        private boolean handleGesture(MotionEvent event) {
            if (accessibility != null && accessibility.isTouchExplorationEnabled()) {
                if (gesture.active()) cancelGesture();
                return false;
            }
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getX();
                    downY = event.getY();
                    gesture.begin(downX, downY);
                    gesturePosition = currentGesturePosition();
                    previewPosition = -1;
                    startVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                    startBrightness = window().getAttributes().screenBrightness;
                    if (startBrightness < 0) {
                        startBrightness = android.provider.Settings.System.getInt(
                                ui.context.getContentResolver(),
                                android.provider.Settings.System.SCREEN_BRIGHTNESS, 128) / 255f;
                    }
                    frame.removeCallbacks(hide);
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (gesture.active()) updateGesture(event);
                    break;
                case MotionEvent.ACTION_UP:
                    boolean seekOnLift = gesture.end() == VideoGestureState.Mode.SEEK && canSeek();
                    clearBoost();
                    if (seekOnLift && previewPosition >= 0) finishSeek(previewPosition);
                    fadeFeedback();
                    scheduleHide();
                    break;
                case MotionEvent.ACTION_POINTER_DOWN:
                case MotionEvent.ACTION_CANCEL:
                    cancelGesture();
                    return true;
                default:
                    break;
            }
            detector.onTouchEvent(event);
            return true;
        }

        private void updateGesture(MotionEvent event) {
            int width = Math.max(1, toggleControls.getWidth());
            int height = Math.max(1, toggleControls.getHeight());
            float vertical = (downY - event.getY()) / height;
            switch (gesture.move(event.getX(), event.getY(), width, slop)) {
                case SEEK:
                    if (canSeek()) {
                        previewPosition = boundPosition(gesturePosition
                                + Math.round((event.getX() - downX) / width * Math.min(duration, 120000)));
                        progress.setProgress(previewPosition);
                        showTime(previewPosition);
                        indicate(formatTime(previewPosition) + " / " + formatTime(duration), true);
                    }
                    break;
                case BRIGHTNESS:
                    Window window = window();
                    WindowManager.LayoutParams attributes = window.getAttributes();
                    attributes.screenBrightness = Math.max(0.01f, Math.min(1f, startBrightness + vertical));
                    window.setAttributes(attributes);
                    indicate("亮度 " + Math.round(attributes.screenBrightness * 100) + "%", true);
                    break;
                case VOLUME:
                    int stream = AudioManager.STREAM_MUSIC;
                    int maximum = audioManager.getStreamMaxVolume(stream);
                    int minimum = Build.VERSION.SDK_INT >= 28 ? audioManager.getStreamMinVolume(stream) : 0;
                    int target = Math.max(minimum, Math.min(maximum,
                            startVolume + Math.round(vertical * (maximum - minimum))));
                    if (target != audioManager.getStreamVolume(stream)) {
                        audioManager.setStreamVolume(stream, target, 0);
                    }
                    int current = audioManager.getStreamVolume(stream);
                    int percent = maximum > minimum ? 100 * (current - minimum) / (maximum - minimum) : 0;
                    indicate("音量 " + percent + "%", true);
                    break;
                default:
                    break;
            }
        }

        private Window window() {
            return ((Activity) ui.context).getWindow();
        }

        private boolean canSeek() {
            return player != null && !preparing && duration > 0;
        }

        private int currentGesturePosition() {
            if (canSeek()) {
                try {
                    return player.getCurrentPosition();
                } catch (IllegalStateException ignored) {
                    // Fall back to the last confirmed position.
                }
            }
            return checkpointPositionMs;
        }

        private int boundPosition(long position) {
            return (int) Math.max(0, Math.min(position, duration - 1L));
        }

        private void finishSeek(int position) {
            seek(position);
            progress.setProgress(checkpointPositionMs);
            showTime(checkpointPositionMs);
        }

        private void indicate(String message, boolean held) {
            feedback.setText(message);
            feedback.setVisibility(VISIBLE);
            frame.removeCallbacks(hideFeedback);
            if (!held) fadeFeedback();
        }

        private void fadeFeedback() {
            frame.removeCallbacks(hideFeedback);
            frame.postDelayed(hideFeedback, 700);
        }

        private void clearBoost() {
            if (!boostActive) return;
            boostActive = false;
            applySelectedSpeed();
        }

        void cancelGesture() {
            boolean seeking = gesture.end() == VideoGestureState.Mode.SEEK;
            clearBoost();
            if (seeking && duration > 0) {
                progress.setProgress(checkpointPositionMs);
                showTime(checkpointPositionMs);
            }
            long now = android.os.SystemClock.uptimeMillis();
            MotionEvent cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0, 0, 0);
            detector.onTouchEvent(cancel);
            cancel.recycle();
            frame.removeCallbacks(hideFeedback);
            hideFeedback.run();
            scheduleHide();
        }

        private void styleScrubber() {
            Drawable track = ui.shape(0x63FFFFFF, Color.TRANSPARENT, 2);
            Drawable played = new ClipDrawable(ui.shape(ui.colors.primary, Color.TRANSPARENT, 2),
                    Gravity.LEFT, ClipDrawable.HORIZONTAL);
            LayerDrawable layers = new LayerDrawable(new Drawable[] { track, played });
            layers.setId(0, android.R.id.background);
            layers.setId(1, android.R.id.progress);
            progress.setProgressTintList(null);
            progress.setProgressDrawable(layers);
            progress.setPadding(ui.dp(14), ui.dp(22), ui.dp(14), ui.dp(22));
            progress.setSplitTrack(false);
            GradientDrawable handle = new GradientDrawable();
            handle.setShape(GradientDrawable.OVAL);
            handle.setSize(ui.dp(12), ui.dp(12));
            handle.setColor(ui.colors.ink);
            progress.setThumbTintList(null);
            progress.setThumb(handle);
            progress.setThumbOffset(ui.dp(6));
            progress.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, Color.WHITE, 14));
            progress.setOnTouchListener((view, event) -> {
                if (event.getActionMasked() == MotionEvent.ACTION_DOWN) frame.removeCallbacks(hide);
                else if (event.getActionMasked() == MotionEvent.ACTION_CANCEL
                        || event.getActionMasked() == MotionEvent.ACTION_UP) scheduleHide();
                return false;
            });
        }

        void setInsets(int left, int topInset, int right, int bottomInset) {
            int gutter = ui.dp(8);
            top.setPadding(gutter + left, topInset, gutter + right, ui.dp(12));
            bottom.setPadding(gutter + left, 0, gutter + right, ui.dp(2) + bottomInset);
            speedOverlay.setInsets(left, topInset, right, bottomInset);
        }

        void renderSpeed(Rate rate, boolean available) {
            setTextIfChanged(speed, rate.label);
            speed.setContentDescription("播放速度，" + rate.label);
            speed.setEnabled(available);
        }

        private void openSpeedOverlay() {
            chrome.setDescendantFocusability(FOCUS_BLOCK_DESCENDANTS);
            chrome.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            speedOverlay.show(selectedSpeed);
            scheduleHide();
        }

        boolean dismissSpeedOverlay() {
            if (speedOverlay.getVisibility() != VISIBLE) return false;
            speedOverlay.setVisibility(GONE);
            chrome.setDescendantFocusability(FOCUS_BEFORE_DESCENDANTS);
            chrome.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            VideoSpeedOverlay.focusControl(speed);
            scheduleHide();
            return true;
        }

        void scheduleHide() {
            frame.removeCallbacks(hide);
            if (canAutoHide()) frame.postDelayed(hide, HIDE_DELAY_MS);
        }

        private boolean canAutoHide() {
            return controlsVisible && playing && !gesture.active() && !scrubbing && speedOverlay.getVisibility() != VISIBLE
                    && (accessibility == null || !accessibility.isTouchExplorationEnabled());
        }

        void setControlsVisible(boolean visible) {
            controlsVisible = visible;
            if (!visible && (bottom.hasFocus() || top.hasFocus())) toggleControls.requestFocus();
            top.setVisibility(visible && landscape ? VISIBLE : GONE);
            bottom.setVisibility(visible ? VISIBLE : GONE);
            toggleControls.setContentDescription(visible ? "隐藏播放控件" : "显示播放控件");
            scheduleHide();
        }
    }
}
