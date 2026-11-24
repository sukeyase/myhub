package io.github.sukeyase.myhub.mobile;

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
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.accessibility.AccessibilityManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.SeekBar;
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
    private final LanClient.Session session;
    private final String resourceId;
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
    private final Runnable prepareTimeout = () -> failRecoverable("加载超时。");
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
    private int checkpointPositionMs;
    private Rate selectedSpeed = Rate.NORMAL;
    private Rate appliedSpeed = Rate.NORMAL;

    MediaPlaybackView(MobileUi ui, LanClient.Session session, String resourceId,
                      Runnable onSessionExpired) {
        this(ui, session, resourceId, onSessionExpired, null, null, null);
    }

    MediaPlaybackView(MobileUi ui, LanClient.Session session, String resourceId,
                      Runnable onSessionExpired, String title, Runnable onBack, Runnable fullscreen) {
        super(ui.context);
        this.ui = ui;
        this.session = session;
        this.resourceId = resourceId;
        resumeState = new PlaybackResumeState(session, resourceId);
        boolean isVideo = title != null;
        kind = isVideo ? "video" : "audio";
        this.onSessionExpired = onSessionExpired;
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
        if (preparing || playing || terminalFailure) return;
        if (player != null) {
            if (finished) {
                preparing = true;
                checkpointPositionMs = 0;
                finished = false;
                rememberCheckpoint();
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
            checkpointPositionMs = 0;
            finished = false;
            rememberCheckpoint();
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

    private void prepare(SurfaceTexture texture) {
        if (!preparing || player != null) return;
        try {
            source = LanClient.media(session, resourceId, kind);
            MediaPlayer next = new MediaPlayer();
            player = next;
            appliedSpeed = Rate.NORMAL;
            next.setAudioAttributes(audioAttributes);
            if (texture != null) attachSurface(texture);
            next.setOnPreparedListener(ready -> {
                if (ready != player) return;
                duration = Math.max(0, ready.getDuration());
                progress.setMax(Math.max(1, duration));
                int resumeAt = duration <= 0 ? 0
                        : Math.max(0, Math.min(checkpointPositionMs, duration - 1));
                checkpointPositionMs = resumeAt;
                rememberCheckpoint();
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
                rememberCheckpoint();
                abandonFocus();
                removeCallbacks(tick);
                progress.setProgress(duration);
                showTime(duration);
                showStatus("", false);
                renderControls();
                if (videoChrome != null) videoChrome.setControlsVisible(true);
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
            playing = true;
            finished = false;
            retryableFailure = false;
            terminalFailure = false;
            resumeState.setResumeOnForeground(false);
            rememberCheckpoint();
            showStatus("", false);
            renderControls();
            applySelectedSpeed();
            if (videoChrome != null) videoChrome.scheduleHide();
            updateProgress();
        } catch (IllegalStateException error) {
            failRecoverable("播放已中断。");
        }
    }

    private void pause() {
        try {
            player.pause();
            captureCurrentPosition();
            playing = false;
            resumeState.setResumeOnForeground(false);
            abandonFocus();
            removeCallbacks(tick);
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
            rememberCheckpoint();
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
            if (!scrubbing) {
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
        if (!playing || selectedSpeed == appliedSpeed) return;
        try {
            // A positive PlaybackParams speed can start a paused player.
            if (!player.isPlaying()) return;
            player.setPlaybackParams(new PlaybackParams()
                    .setPitch(1f)
                    .setAudioFallbackMode(PlaybackParams.AUDIO_FALLBACK_MODE_FAIL)
                    .setSpeed(selectedSpeed.value));
            appliedSpeed = selectedSpeed;
        } catch (IllegalArgumentException | IllegalStateException error) {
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

    private static String formatTime(int millis) {
        return formatSeconds(Math.max(0, millis) / 1000);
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
            rememberCheckpoint();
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
        rememberCheckpoint();
    }

    private void rememberCheckpoint() {
        resumeState.rememberPosition(checkpointPositionMs, duration);
        resumeState.rememberRate(selectedSpeed.value);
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

    void suspend() {
        captureCurrentPosition();
        resumeState.markSuspended(playing || preparing);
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
        suspend();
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

        void setFullscreen(boolean landscape, boolean canRotate) {
            this.landscape = landscape;
            fullscreen.setImageResource(landscape ? R.drawable.myhub_fullscreen_exit
                    : R.drawable.myhub_fullscreen_enter);
            fullscreen.setContentDescription(landscape ? "退出全屏" : "全屏播放");
            fullscreen.setVisibility(canRotate ? VISIBLE : GONE);
            speedOverlay.setLandscape(landscape);
            setControlsVisible(controlsVisible);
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
            return controlsVisible && playing && !scrubbing && speedOverlay.getVisibility() != VISIBLE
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
