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
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

public final class VideoPlayerActivity extends Activity {
    private static final String RESOURCE_ID = "resource_id";
    private String resourceId;
    private LanClient.Session session;
    private MediaPlaybackView playerView;
    private MobileUi portraitUi;
    private LinearLayout watchLayout;
    private View portraitHeader;
    private ScrollView portraitInfo;
    private ImageButton favorite;
    private TextView favoriteStatus;
    private Boolean paintedFavorite;
    private boolean dark;
    private ResourceViews.RelatedContent relatedContent;
    private final Rect visibleCoverBounds = new Rect();
    private final Runnable onContentChanged = this::renderWatchContent;
    private final Runnable onCoversChanged = () -> portraitInfo.invalidate();
    private boolean playOnStart;
    private boolean landscape;

    static final class VideoResource {
        final LanClient.Session session;
        final LanClient.Resource resource;
        final LanClient.Detail detail;
        final String theme;

        VideoResource(LanClient.Session session, LanClient.Resource resource,
                      LanClient.Detail detail, String theme) {
            this.session = session;
            this.resource = resource;
            this.detail = detail;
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
        String title = resource.detail.name.isEmpty() ? "未命名视频" : resource.detail.name;
        MobileUi ui = new MobileUi(this, MobilePalette.of(resource.theme, true));
        playerView = new MediaPlaybackView(ui, MainActivity.MODEL, session, resource.resource,
                resource.detail, this::onSessionExpired, title, this::finish, this::toggleFullscreen);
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
        portraitUi = new MobileUi(this, MobilePalette.of(resource.theme, dark));
        watchLayout = portraitUi.column();
        watchLayout.setBackgroundColor(portraitUi.colors.background);
        LinearLayout header = portraitUi.row();
        header.setPaddingRelative(portraitUi.dp(8), 0, portraitUi.dp(8), 0);
        int target = portraitUi.dp(48);
        header.addView(portraitUi.iconButton(Icon.BACK, "返回资源详情", view -> onBackPressed()),
                new LinearLayout.LayoutParams(target, target));
        portraitHeader = header;
        watchLayout.addView(portraitHeader, new LinearLayout.LayoutParams(MATCH, target));
        watchLayout.addView(playerView, new LinearLayout.LayoutParams(MATCH, WRAP));
        portraitInfo = new ScrollView(this);
        portraitInfo.setFillViewport(true);
        portraitInfo.setBackgroundColor(portraitUi.colors.background);
        LinearLayout info = portraitUi.column();
        int gutter = portraitUi.dp(16);
        info.setPaddingRelative(gutter, portraitUi.dp(16), gutter, portraitUi.dp(20));
        LinearLayout summary = portraitUi.row();
        summary.setGravity(Gravity.TOP);
        summary.setBaselineAligned(false);
        LinearLayout summaryText = portraitUi.weightedColumn(summary, 1, 0);
        portraitUi.add(summaryText, portraitUi.heading(title, 22), 0);
        MobileModel model = MainActivity.MODEL;
        String category = MobileModel.typeLabel(model.detail.type);
        int seconds = model.detailResource.durationSeconds;
        String duration = seconds > 0 ? MediaPlaybackView.formatSeconds(seconds) : "";
        TextView metadata = portraitUi.text(duration.isEmpty() ? category : category + " · " + duration,
                13, portraitUi.colors.muted);
        if (!duration.isEmpty()) metadata.setContentDescription(category + "，时长 " + duration);
        portraitUi.add(summaryText, metadata, 4);
        favorite = portraitUi.iconButton(Icon.STAR_OUTLINE, "收藏", view -> {
            if (isCurrentResource(model)) model.toggleFavorite();
        });
        favorite.setBackground(portraitUi.toggleBackground(portraitUi.colors.primarySoft,
                Color.TRANSPARENT, portraitUi.colors.accentText, 12));
        favorite.setVisibility(View.GONE);
        LinearLayout.LayoutParams favoriteParams = new LinearLayout.LayoutParams(target, target);
        favoriteParams.setMarginStart(portraitUi.dp(12));
        summary.addView(favorite, favoriteParams);
        portraitUi.add(info, summary, 0);
        favoriteStatus = portraitUi.liveText();
        favoriteStatus.setTextColor(portraitUi.colors.error);
        portraitUi.setStatus(favoriteStatus, "");
        portraitUi.add(info, favoriteStatus, 6);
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
        MainActivity.MODEL.attach(onContentChanged);
        if (playOnStart) {
            playOnStart = false;
            playerView.autoplayVideo();
        } else playerView.resumeIfNeeded(resource.session, resourceId);
    }

    @Override
    protected void onStop() {
        MainActivity.MODEL.covers.detach(onCoversChanged);
        MainActivity.MODEL.detach(onContentChanged);
        if (playerView != null) {
            if (isFinishing()) playerView.release();
            else playerView.suspend();
        }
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
        int portraitVisibility = landscape ? View.GONE : View.VISIBLE;
        portraitHeader.setVisibility(portraitVisibility);
        portraitInfo.setVisibility(portraitVisibility);
        int playerHeight = landscape ? MATCH : WRAP;
        if (playerView.getLayoutParams().height != playerHeight) {
            playerView.setLayoutParams(new LinearLayout.LayoutParams(MATCH, playerHeight));
        }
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

    private boolean isCurrentResource(MobileModel model) {
        return model.session == session && model.detail != null && model.detailResource != null
                && resourceId.equals(model.detailResource.resourceId);
    }

    private void renderWatchContent() {
        MobileModel model = MainActivity.MODEL;
        if (model.session != session) {
            finish();
            return;
        }
        if (!isCurrentResource(model)) return;
        Boolean value = model.detailFavorite;
        favorite.setVisibility(value == null ? View.GONE : View.VISIBLE);
        favorite.setEnabled(value != null && !model.favoriteSaving);
        if (value != null && !value.equals(paintedFavorite)) {
            favorite.setSelected(value);
            String label = value ? "取消收藏" : "收藏";
            favorite.setContentDescription(label);
            favorite.setTooltipText(label);
            favorite.setImageDrawable((value ? Icon.STAR_FILLED : Icon.STAR_OUTLINE)
                    .drawable(this, portraitUi.dp(20)));
            paintedFavorite = value;
        }
        portraitUi.setStatus(favoriteStatus, model.favoriteError);
        relatedContent.render(model.detail.tags, model.tagFilterEnabled, model.detailSimilar,
                model.detailSimilarLoading, model.detailSimilarError);
    }

    private void applySystemBars() {
        Window window = getWindow();
        boolean immersive = landscape && !isInMultiWindowMode();
        boolean lightBars = !landscape && !dark;
        int barColor = landscape ? Color.BLACK : portraitUi.colors.background;
        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(!immersive);
            WindowInsetsController controller = window.getInsetsController();
            if (controller == null) return;
            int light = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            controller.setSystemBarsAppearance(lightBars ? light : 0, light);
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
                    : (lightBars ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : 0));
        }
    }
}
