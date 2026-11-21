package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;

public final class VideoPlayerActivity extends Activity {
    private static final String RESOURCE_ID = "resource_id";
    private String resourceId;
    private LanClient.Session session;
    private MediaPlaybackView playerView;
    private boolean playOnStart;
    private boolean landscape;

    static final class VideoResource {
        final LanClient.Session session;
        final String title;
        final String theme;

        VideoResource(LanClient.Session session, String title, String theme) {
            this.session = session;
            this.title = title;
            this.theme = theme;
        }
    }

    static Intent intent(Context context, String resourceId) {
        return new Intent(context, VideoPlayerActivity.class).putExtra(RESOURCE_ID, resourceId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        resourceId = getIntent().getStringExtra(RESOURCE_ID);
        VideoResource resource = MainActivity.resolveVideo(resourceId);
        if (resource == null) {
            finish();
            return;
        }
        session = resource.session;
        playOnStart = savedInstanceState == null;
        String title = resource.title.isEmpty() ? "未命名视频" : resource.title;
        MobileUi ui = new MobileUi(this, MobilePalette.of(resource.theme, true));
        playerView = new MediaPlaybackView(ui, session, resourceId, this::onSessionExpired,
                title, this::finish, this::toggleFullscreen);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        playerView.setOnApplyWindowInsetsListener((view, insets) -> {
            DisplayCutout cutout = Build.VERSION.SDK_INT >= 28 ? insets.getDisplayCutout() : null;
            if (cutout == null) playerView.setOverlayInsets(0, 0, 0, 0);
            else playerView.setOverlayInsets(cutout.getSafeInsetLeft(), cutout.getSafeInsetTop(),
                    cutout.getSafeInsetRight(), cutout.getSafeInsetBottom());
            return insets;
        });
        setContentView(playerView);
        configureWindow(getResources().getConfiguration());
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (playerView == null) return;
        VideoResource resource = MainActivity.resolveVideo(resourceId);
        if (resource == null || resource.session != session) {
            finish();
            return;
        }
        if (playOnStart) {
            playOnStart = false;
            playerView.play();
        }
    }

    @Override
    protected void onStop() {
        if (playerView != null) playerView.release();
        super.onStop();
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        if (playerView != null) configureWindow(configuration);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && playerView != null) applySystemBars();
    }

    @Override
    public void onBackPressed() {
        if (playerView != null && playerView.dismissSpeedOverlay()) return;
        if (landscape && !isInMultiWindowMode()
                && getRequestedOrientation() != ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) {
            toggleFullscreen();
        } else {
            finish();
        }
    }

    private void onSessionExpired() {
        MainActivity.videoSessionExpired(session);
        finish();
    }

    private void toggleFullscreen() {
        if (isInMultiWindowMode()) return;
        setRequestedOrientation(landscape ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
    }

    private void configureWindow(Configuration configuration) {
        landscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE;
        playerView.setVideoFullscreen(landscape, !isInMultiWindowMode());
        if (Build.VERSION.SDK_INT >= 28) {
            Window window = getWindow();
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode = landscape
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            window.setAttributes(attributes);
        }
        applySystemBars();
        playerView.requestApplyInsets();
    }

    private void applySystemBars() {
        Window window = getWindow();
        boolean immersive = landscape && !isInMultiWindowMode();
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(!immersive);
            WindowInsetsController controller = window.getInsetsController();
            if (controller == null) return;
            int bars = WindowInsets.Type.systemBars();
            if (immersive) {
                controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(bars);
            } else {
                controller.show(bars);
            }
        } else {
            window.getDecorView().setSystemUiVisibility(immersive ? View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION : 0);
        }
    }
}
