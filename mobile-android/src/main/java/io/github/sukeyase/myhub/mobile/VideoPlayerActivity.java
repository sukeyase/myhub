package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

public final class VideoPlayerActivity extends Activity {
    private static final String RESOURCE_ID = "resource_id";
    private String resourceId;
    private LanClient.Session session;
    private MediaPlaybackView playerView;
    private LinearLayout watchLayout;
    private ScrollView portraitInfo;
    private boolean dark;
    private ResourceViews.RelatedContent relatedContent;
    private final Rect visibleCoverBounds = new Rect();
    private final Runnable onRelatedChanged = this::renderRelated;
    private final Runnable onCoversChanged = () -> portraitInfo.invalidate();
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
        dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        MobileUi portraitUi = new MobileUi(this, MobilePalette.of(resource.theme, dark));
        watchLayout = portraitUi.column();
        watchLayout.addView(playerView, new LinearLayout.LayoutParams(MATCH, MATCH));
        portraitInfo = new ScrollView(this);
        portraitInfo.setFillViewport(true);
        portraitInfo.setBackgroundColor(portraitUi.colors.background);
        LinearLayout info = portraitUi.column();
        int gutter = portraitUi.dp(16);
        info.setPaddingRelative(gutter, portraitUi.dp(16), gutter, portraitUi.dp(20));
        portraitUi.add(info, portraitUi.heading(title, 22), 0);
        relatedContent = new ResourceViews.RelatedContent(portraitUi, tag -> {
            MainActivity.MODEL.openTag(tag);
            finish();
        }, related -> {
            MainActivity.MODEL.openDetail(related);
            finish();
        }, MainActivity.MODEL::retrySimilar);
        portraitUi.add(info, relatedContent, 14);
        portraitInfo.addView(info, new ScrollView.LayoutParams(MATCH, WRAP));
        watchLayout.addView(portraitInfo, new LinearLayout.LayoutParams(MATCH, 0, 1));
        watchLayout.addOnLayoutChangeListener((view, left, top, right, bottom,
                oldLeft, oldTop, oldRight, oldBottom) -> {
            if (!landscape && right - left != oldRight - oldLeft) sizePlayer(right - left);
        });
        portraitInfo.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (!landscape && portraitInfo.isShown()) {
                ResourceViews.loadVisible(MainActivity.MODEL.covers, relatedContent.covers(),
                        visibleCoverBounds);
            }
            return true;
        });
        setContentView(watchLayout);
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
        MainActivity.MODEL.covers.attach(onCoversChanged);
        MainActivity.MODEL.attach(onRelatedChanged);
        if (playOnStart) {
            playOnStart = false;
            playerView.play();
        }
    }

    @Override
    protected void onStop() {
        MainActivity.MODEL.covers.detach(onCoversChanged);
        MainActivity.MODEL.detach(onRelatedChanged);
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
        portraitInfo.setVisibility(landscape ? View.GONE : View.VISIBLE);
        sizePlayer(getResources().getDisplayMetrics().widthPixels);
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

    private void sizePlayer(int width) {
        int height = landscape ? MATCH
                : Math.round(width * 9 / 16f) + playerView.portraitTransportHeight();
        if (playerView.getLayoutParams().height != height) {
            playerView.setLayoutParams(new LinearLayout.LayoutParams(MATCH, height));
        }
    }

    private void renderRelated() {
        MobileModel model = MainActivity.MODEL;
        if (model.session != session || model.detail == null || model.detailResource == null
                || !resourceId.equals(model.detailResource.resourceId)) return;
        relatedContent.render(model.detail.tags, model.tagFilterEnabled, model.detailSimilar,
                model.detailSimilarLoading, model.detailSimilarError);
    }

    private void applySystemBars() {
        Window window = getWindow();
        boolean immersive = landscape && !isInMultiWindowMode();
        boolean lightNavigation = !landscape && !dark;
        window.setNavigationBarColor(landscape ? Color.BLACK
                : MobilePalette.of(MainActivity.MODEL.themePack, dark).background);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(!immersive);
            WindowInsetsController controller = window.getInsetsController();
            if (controller == null) return;
            int light = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(lightNavigation ? light : 0, light);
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
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    : (lightNavigation ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0));
        }
    }
}
