package io.github.sukeyase.myhub.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.IBinder;
import android.os.SystemClock;

public final class MobileAudioService extends Service {
    private static final String CHANNEL = "myhub.audio.playback";
    private static final int NOTIFICATION = 51;
    private static final String START = "audio.start";
    private static final String PREVIOUS = "audio.previous";
    private static final String NEXT = "audio.next";
    private static final String TOGGLE = "audio.toggle";
    private static final String CLOSE = "audio.close";

    // Android lifecycle and controller callbacks all run on the main thread.
    private static MobileAudioController requested;
    private static MobileAudioService running;
    private static boolean startPending;

    private NotificationManager notifications;
    private MediaSession session;
    private PendingIntent reopen;
    private boolean foreground;
    private boolean stopping;
    private int lastStartId;
    private String title;
    private String status;
    private Bitmap artwork;
    private int duration;
    private boolean playing;
    private boolean previous;
    private boolean next;

    static void requestStart(Context context, MobileAudioController audio) {
        if (requested == audio) return;
        requested = audio;
        if (startPending) return;
        startPending = true;
        try {
            context.startForegroundService(new Intent(context, MobileAudioService.class).setAction(START));
        } catch (RuntimeException failure) {
            startPending = false;
            requested = null;
            throw failure;
        }
    }

    static void requestStop(MobileAudioController audio) {
        if (requested != audio) return;
        requested = null;
        // The pending command must acknowledge startForegroundService before we stop.
        if (!startPending && running != null) running.stopPlaybackService();
    }

    static void refresh(MobileAudioController audio) {
        if (!startPending && requested == audio && running != null && !running.stopping && audio.active()) {
            running.render(audio);
        }
    }

    private void stopPlaybackService() {
        stopping = true;
        foreground = false;
        session.setActive(false);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf(lastStartId);
    }

    private MobileAudioController currentAudio() {
        return running == this && !stopping && !startPending ? requested : null;
    }

    @Override public void onCreate() {
        super.onCreate();
        running = this;
        notifications = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "音频播放", NotificationManager.IMPORTANCE_LOW);
        notifications.createNotificationChannel(channel);
        reopen = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        session = new MediaSession(this, "myhub-audio");
        session.setSessionActivity(reopen);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.play();
            }
            @Override public void onPause() {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.pause();
            }
            @Override public void onStop() {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.close();
            }
            @Override public void onSkipToPrevious() {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.skip(-1);
            }
            @Override public void onSkipToNext() {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.skip(1);
            }
            @Override public void onSeekTo(long position) {
                MobileAudioController audio = currentAudio();
                if (audio != null) audio.seek(position);
            }
        });
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        lastStartId = startId;
        String action = intent == null ? null : intent.getAction();
        if (START.equals(action)) {
            startPending = false;
            MobileAudioController audio = requested;
            if (audio != null && audio.active()) {
                stopping = false;
                render(audio);
            } else {
                // A fast close may beat service creation; fulfill Android's start contract first.
                Notification acknowledgment = new Notification.Builder(this, CHANNEL)
                        .setSmallIcon(R.drawable.myhub_audio)
                        .setContentTitle(getString(R.string.app_name))
                        .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()))
                        .build();
                startForeground(NOTIFICATION, acknowledgment);
                stopPlaybackService();
            }
            return START_NOT_STICKY;
        }
        if (startPending) return START_NOT_STICKY;
        MobileAudioController audio = currentAudio();
        if (audio == null || !audio.active()) {
            stopPlaybackService();
            return START_NOT_STICKY;
        }
        if (TOGGLE.equals(action)) audio.toggle();
        else if (PREVIOUS.equals(action)) audio.skip(-1);
        else if (NEXT.equals(action)) audio.skip(1);
        else if (CLOSE.equals(action)) audio.close();
        return START_NOT_STICKY;
    }

    private void render(MobileAudioController audio) {
        long actions = PlaybackState.ACTION_STOP;
        if (audio.ready()) actions |= PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_SEEK_TO;
        if (audio.canSkip(-1)) actions |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (audio.canSkip(1)) actions |= PlaybackState.ACTION_SKIP_TO_NEXT;
        int state = audio.playing() ? PlaybackState.STATE_PLAYING
                : audio.busy() ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PAUSED;
        session.setPlaybackState(new PlaybackState.Builder().setActions(actions)
                .setState(state, audio.position(), audio.playing() ? 1f : 0f, SystemClock.elapsedRealtime()).build());
        if (!audio.title().equals(title) || audio.artwork() != artwork || audio.duration() != duration) {
            title = audio.title();
            artwork = audio.artwork();
            duration = audio.duration();
            android.media.MediaMetadata.Builder metadata = new android.media.MediaMetadata.Builder()
                    .putString(android.media.MediaMetadata.METADATA_KEY_TITLE, title)
                    .putLong(android.media.MediaMetadata.METADATA_KEY_DURATION, duration);
            if (artwork != null) metadata.putBitmap(android.media.MediaMetadata.METADATA_KEY_ART, artwork);
            session.setMetadata(metadata.build());
            status = null;
        }
        if (foreground && audio.status().equals(status) && audio.playing() == playing
                && audio.canSkip(-1) == previous && audio.canSkip(1) == next) return;
        status = audio.status();
        playing = audio.playing();
        previous = audio.canSkip(-1);
        next = audio.canSkip(1);
        session.setActive(true);
        Notification notification = notification();
        if (foreground) notifications.notify(NOTIFICATION, notification);
        else {
            startForeground(NOTIFICATION, notification);
            foreground = true;
        }
    }

    private Notification notification() {
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.myhub_audio)
                .setContentTitle(title)
                .setContentText(status)
                .setContentIntent(reopen)
                .setDeleteIntent(actionIntent(CLOSE))
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing(playing);
        if (artwork != null) builder.setLargeIcon(artwork);
        if (previous) addAction(builder, android.R.drawable.ic_media_previous, "上一首", PREVIOUS);
        addAction(builder, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? "暂停" : "播放", TOGGLE);
        if (next) addAction(builder, android.R.drawable.ic_media_next, "下一首", NEXT);
        addAction(builder, android.R.drawable.ic_menu_close_clear_cancel, "关闭", CLOSE);
        Notification.MediaStyle style = new Notification.MediaStyle().setMediaSession(session.getSessionToken());
        if (previous && next) style.setShowActionsInCompactView(0, 1, 2);
        else if (previous || next) style.setShowActionsInCompactView(0, 1);
        else style.setShowActionsInCompactView(0);
        return builder.setStyle(style).build();
    }

    private void addAction(Notification.Builder builder, int icon, String label, String action) {
        android.graphics.drawable.Icon image = android.graphics.drawable.Icon.createWithResource(this, icon);
        builder.addAction(new Notification.Action.Builder(image, label, actionIntent(action)).build());
    }

    private PendingIntent actionIntent(String action) {
        return PendingIntent.getService(this, 0, new Intent(this, MobileAudioService.class).setAction(action),
                PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        MobileAudioController audio = requested;
        if (running == this && !stopping && audio != null) audio.close();
        super.onTaskRemoved(rootIntent);
    }

    @Override public void onDestroy() {
        MobileAudioController unexpected = currentAudio();
        if (running == this) running = null;
        if (unexpected != null) {
            requested = null;
            unexpected.close();
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        session.release();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
