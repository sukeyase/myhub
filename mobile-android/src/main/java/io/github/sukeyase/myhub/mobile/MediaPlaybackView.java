package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.view.Surface;
import android.view.TextureView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import org.json.JSONException;

import java.util.Locale;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;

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
    private final FrameLayout videoFrame;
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

    MediaPlaybackView(MobileUi ui, LanClient.Session session, String resourceId, String kind,
                      Runnable onSessionExpired) {
        super(ui.context);
        this.ui = ui;
        this.session = session;
        this.resourceId = resourceId;
        this.kind = kind;
        this.onSessionExpired = onSessionExpired;
        setOrientation(VERTICAL);
        audioManager = ui.context.getSystemService(AudioManager.class);
        audioAttributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType("video".equals(kind) ? AudioAttributes.CONTENT_TYPE_MOVIE
                        : AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(audioAttributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> {
                    if (change < 0 && playing) pause();
                })
                .build();

        playback = ui.button("", true, view -> togglePlayback());
        ui.add(this, playback, 0);
        status = ui.liveText();
        ui.add(this, status, 6);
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
        ui.add(this, progress, 0);
        times = ui.text("", 13, ui.colors.muted);
        ui.add(this, times, 0);

        if ("video".equals(kind)) {
            videoFrame = new FrameLayout(ui.context);
            videoFrame.setBackground(ui.shape(Color.BLACK, Color.TRANSPARENT, 8));
            videoFrame.setClipToOutline(true);
            videoFrame.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            video = new TextureView(ui.context);
            video.setSurfaceTextureListener(this);
            videoFrame.addView(video, new FrameLayout.LayoutParams(MATCH, MATCH));
            int height = ui.context.getResources().getConfiguration().screenHeightDp;
            LayoutParams params = new LayoutParams(MATCH, ui.dp(Math.min(224, Math.max(128, height / 3))));
            params.topMargin = ui.dp(8);
            addView(videoFrame, params);
            videoFrame.setVisibility(GONE);
        } else {
            videoFrame = null;
            video = null;
        }
        renderControls();
    }

    private void togglePlayback() {
        if (preparing) return;
        if (playing) {
            pause();
        } else if (player != null) {
            start();
        } else {
            preparing = true;
            showStatus("正在加载…", false);
            renderControls();
            postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS);
            if (videoFrame == null) {
                prepare(null);
            } else {
                videoFrame.setVisibility(VISIBLE);
                if (video.isAvailable()) prepare(video.getSurfaceTexture());
            }
        }
    }

    private void prepare(SurfaceTexture texture) {
        if (!preparing || player != null) return;
        try {
            source = LanClient.media(session, resourceId, kind);
            MediaPlayer next = new MediaPlayer();
            player = next;
            next.setAudioAttributes(audioAttributes);
            if (texture != null) {
                surface = new Surface(texture);
                next.setSurface(surface);
            }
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
        String playLabel = "video".equals(kind) ? "播放视频" : "播放音频";
        if (playing) playback.setText("暂停");
        else if (finished) playback.setText("重新播放");
        else if (duration > 0) playback.setText("继续播放");
        else playback.setText(playLabel);
        ui.leadingIcon(playback, playing ? Icon.PAUSE : Icon.PLAY, 16, 6);
        playback.setEnabled(!preparing);
        progress.setVisibility(duration > 0 ? VISIBLE : GONE);
        times.setVisibility(duration > 0 ? VISIBLE : GONE);
        if (videoFrame != null) videoFrame.setKeepScreenOn(playing);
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
        if (surface != null) {
            surface.release();
            surface = null;
        }
        abandonFocus();
        preparing = false;
        playing = false;
        scrubbing = false;
        finished = false;
        duration = 0;
        videoWidth = 0;
        videoHeight = 0;
        if (videoFrame != null) videoFrame.setVisibility(GONE);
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
        prepare(texture);
    }

    @Override
    public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) {
        fitVideo();
    }

    @Override
    public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
        if (player != null) release();
        return true;
    }

    @Override
    public void onSurfaceTextureUpdated(SurfaceTexture texture) {
    }
}
