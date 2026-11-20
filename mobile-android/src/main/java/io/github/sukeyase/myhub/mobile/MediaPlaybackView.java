package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import org.json.JSONException;

import java.util.Locale;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class MediaPlaybackView extends LinearLayout implements TextureView.SurfaceTextureListener {
    private static final int PREPARE_TIMEOUT_MS = 16000;
    private final MobileUi ui;
    private final LanClient.Session session;
    private final String resourceId;
    private final String kind;
    private final Runnable onSessionExpired;
    private final AudioManager audioManager;
    private final AudioAttributes audioAttributes;
    private final AudioFocusRequest focus;
    private final Button playback;
    private final TextView status;
    private final SeekBar progress;
    private final TextView times;
    private final VideoChrome videoChrome;
    private final TextureView video;
    private final Runnable prepareTimeout = () -> fail("加载超时，请检查电脑连接后重试。");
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
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {
                scrubbing = true;
            }

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {
                scrubbing = false;
                seek(seekBar.getProgress());
            }
        });
        times = ui.text("", 13, ui.colors.muted);

        if (isVideo) {
            playback = null;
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
            playback = ui.button("", true, view -> togglePlayback());
            ui.add(this, playback, 0);
            ui.add(this, status, 6);
            ui.add(this, progress, 0);
            ui.add(this, times, 0);
        }
        renderControls();
    }

    void setVideoFullscreen(boolean landscape, boolean canRotate) {
        videoChrome.setFullscreen(landscape, canRotate);
    }

    void setOverlayInsets(int left, int top, int right, int bottom) {
        videoChrome.setInsets(left, top, right, bottom);
    }

    private void togglePlayback() {
        if (preparing) return;
        if (playing) pause();
        else play();
    }

    void play() {
        if (preparing || playing) return;
        if (player != null) {
            start();
            return;
        }
        preparing = true;
        showStatus("正在加载…", false);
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
            next.setAudioAttributes(audioAttributes);
            if (texture != null) attachSurface(texture);
            next.setOnPreparedListener(ready -> {
                if (ready != player) return;
                removeCallbacks(prepareTimeout);
                preparing = false;
                duration = Math.max(0, ready.getDuration());
                progress.setMax(Math.max(1, duration));
                progress.setProgress(0);
                showTime(0);
                start();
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
                abandonFocus();
                removeCallbacks(tick);
                progress.setProgress(duration);
                showTime(duration);
                showStatus("", false);
                renderControls();
            });
            next.setOnErrorListener((failed, what, extra) -> {
                if (failed != player) return true;
                int httpStatus = source.httpStatus;
                if (httpStatus == 401) {
                    release();
                    onSessionExpired.run();
                } else {
                    fail(httpStatus == 404 ? "电脑上的媒体文件暂不可用。"
                            : "无法播放，请检查连接和手机支持的媒体格式。");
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
            fail("无法加载媒体，请检查电脑连接后重试。");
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
            showStatus("", false);
            renderControls();
            updateProgress();
        } catch (IllegalStateException error) {
            fail("播放已中断，请重试。");
        }
    }

    private void pause() {
        try {
            player.pause();
            playing = false;
            abandonFocus();
            removeCallbacks(tick);
            showStatus("", false);
            renderControls();
        } catch (IllegalStateException error) {
            fail("播放已中断，请重试。");
        }
    }

    private void seek(int position) {
        if (player == null || preparing || duration <= 0) return;
        try {
            player.seekTo(Math.min(position, duration - 1), MediaPlayer.SEEK_CLOSEST);
            if (finished) {
                finished = false;
                renderControls();
            }
        } catch (IllegalStateException error) {
            fail("无法调整播放进度，请重试。");
        }
    }

    private void updateProgress() {
        if (!playing || player == null) return;
        try {
            if (!scrubbing) {
                int position = player.getCurrentPosition();
                progress.setProgress(position);
                showTime(position);
            }
            postDelayed(tick, 350);
        } catch (IllegalStateException error) {
            fail("播放已中断，请重试。");
        }
    }

    private void renderControls() {
        String label = video == null ? "播放音频" : "播放视频";
        if (playing) label = "暂停";
        else if (finished) label = "重新播放";
        else if (duration > 0) label = "继续播放";
        if (videoChrome == null) {
            playback.setText(label);
            ui.leadingIcon(playback, playing ? Icon.PAUSE : Icon.PLAY, 16, 6);
            playback.setEnabled(!preparing);
        } else {
            videoChrome.playback.setImageResource(playing ? R.drawable.myhub_pause : R.drawable.myhub_play);
            videoChrome.playback.setContentDescription(label);
            videoChrome.playback.setEnabled(!preparing);
            videoChrome.frame.setKeepScreenOn(playing);
        }
        progress.setVisibility(duration > 0 ? VISIBLE : GONE);
        times.setVisibility(duration > 0 ? VISIBLE : GONE);
    }

    private void showTime(int position) {
        times.setText(formatTime(position) + " / " + formatTime(duration));
    }

    private static String formatTime(int millis) {
        int seconds = Math.max(0, millis) / 1000;
        int hours = seconds / 3600;
        if (hours > 0) return String.format(Locale.getDefault(), "%d:%02d:%02d",
                hours, seconds / 60 % 60, seconds % 60);
        return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60);
    }

    private void showStatus(String message, boolean error) {
        status.setTextColor(error ? ui.colors.error : ui.colors.muted);
        ui.setStatus(status, message);
        if (error && videoChrome != null) videoChrome.setControlsVisible(true);
    }

    private void fail(String message) {
        release();
        showStatus(message, true);
    }

    private void abandonFocus() {
        if (!focused) return;
        focused = false;
        audioManager.abandonAudioFocusRequest(focus);
    }

    void release() {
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
        finished = false;
        duration = 0;
        videoWidth = 0;
        videoHeight = 0;
        if (video != null) {
            video.setVisibility(INVISIBLE);
            videoChrome.setControlsVisible(true);
        }
        showStatus("", false);
        renderControls();
    }

    @Override
    protected void onDetachedFromWindow() {
        release();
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
                fail("播放画面已中断，请重试。");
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
                fail("播放画面已中断，请重试。");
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

    private final class VideoChrome {
        private static final int EDGE_SHADE = 0xE8000000;
        private static final int CONTROL_SHADE = 0xC0000000;
        final FrameLayout frame = new FrameLayout(ui.context);
        final View toggleControls = new View(ui.context);
        final LinearLayout top = ui.row();
        final LinearLayout bottom = ui.column();
        final LinearLayout transport = ui.row();
        final ImageButton playback = button(MediaPlaybackView.this::togglePlayback);
        final ImageButton fullscreen;
        boolean controlsVisible;

        VideoChrome(String title, Runnable onBack, Runnable onFullscreen) {
            int target = ui.dp(48);
            frame.setBackgroundColor(Color.BLACK);
            frame.addView(video, new FrameLayout.LayoutParams(MATCH, MATCH));
            toggleControls.setFocusable(true);
            toggleControls.setOnClickListener(view -> setControlsVisible(!controlsVisible));
            frame.addView(toggleControls, new FrameLayout.LayoutParams(MATCH, MATCH));

            top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                    new int[] { EDGE_SHADE, CONTROL_SHADE, Color.TRANSPARENT }));
            ImageButton back = button(onBack);
            back.setImageResource(R.drawable.myhub_chevron_left);
            back.setContentDescription("返回资源详情");
            top.addView(back, new LayoutParams(target, target));
            TextView heading = ui.text(title, 16, Color.WHITE);
            heading.setTypeface(MobileUi.MEDIUM);
            heading.setMaxLines(1);
            heading.setEllipsize(TextUtils.TruncateAt.END);
            LayoutParams headingParams = new LayoutParams(0, WRAP, 1);
            headingParams.setMarginStart(ui.dp(10));
            top.addView(heading, headingParams);
            frame.addView(top, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP));

            status.setGravity(Gravity.CENTER);
            status.setPadding(ui.dp(14), ui.dp(9), ui.dp(14), ui.dp(9));
            status.setBackground(ui.shape(0xEA121212, Color.TRANSPARENT, 10));
            FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER);
            statusParams.setMarginStart(ui.dp(24));
            statusParams.setMarginEnd(ui.dp(24));
            frame.addView(status, statusParams);

            bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                    new int[] { EDGE_SHADE, CONTROL_SHADE, Color.TRANSPARENT }));
            progress.setProgressBackgroundTintList(ColorStateList.valueOf(0xFFB0B0B0));
            bottom.addView(progress, new LayoutParams(MATCH, target));
            transport.addView(playback, new LayoutParams(target, target));
            times.setTextColor(Color.WHITE);
            times.setSingleLine(true);
            times.setPaddingRelative(ui.dp(8), 0, ui.dp(8), 0);
            transport.addView(times, new LayoutParams(WRAP, WRAP));
            fullscreen = button(onFullscreen);
            transport.addView(fullscreen, new LayoutParams(target, target));
            bottom.addView(transport, new LayoutParams(MATCH, WRAP));
            frame.addView(bottom, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.BOTTOM));
            setInsets(0, 0, 0, 0);
            setFullscreen(false, true);
            setControlsVisible(true);
        }

        private ImageButton button(Runnable onClick) {
            ImageButton button = new ImageButton(ui.context);
            button.setPadding(0, 0, 0, 0);
            button.setScaleType(ImageButton.ScaleType.CENTER);
            button.setImageTintList(ColorStateList.valueOf(Color.WHITE));
            button.setBackground(ui.actionBackground(0xB51A1A1A, Color.TRANSPARENT, Color.WHITE, 24));
            button.setOnClickListener(view -> onClick.run());
            return button;
        }

        void setFullscreen(boolean landscape, boolean canRotate) {
            fullscreen.setImageResource(landscape ? R.drawable.myhub_fullscreen_exit
                    : R.drawable.myhub_fullscreen_enter);
            fullscreen.setContentDescription(landscape ? "退出全屏" : "全屏播放");
            fullscreen.setVisibility(canRotate ? VISIBLE : GONE);

            boolean progressInTransport = progress.getParent() == transport;
            if (landscape && !progressInTransport) {
                bottom.removeView(progress);
                transport.addView(progress, 1, new LayoutParams(0, ui.dp(48), 1));
            } else if (!landscape && progressInTransport) {
                transport.removeView(progress);
                bottom.addView(progress, 0, new LayoutParams(MATCH, ui.dp(48)));
            }
            ((LayoutParams) times.getLayoutParams()).weight = landscape ? 0 : 1;
            times.requestLayout();
        }

        void setInsets(int left, int topInset, int right, int bottomInset) {
            int gutter = ui.dp(12);
            top.setPadding(gutter + left, ui.dp(6) + topInset, gutter + right, ui.dp(6));
            bottom.setPadding(gutter + left, 0, gutter + right, ui.dp(8) + bottomInset);
        }

        void setControlsVisible(boolean visible) {
            controlsVisible = visible;
            top.setVisibility(visible ? VISIBLE : INVISIBLE);
            bottom.setVisibility(visible ? VISIBLE : INVISIBLE);
            toggleControls.setContentDescription(visible ? "隐藏播放控件" : "显示播放控件");
        }
    }
}
