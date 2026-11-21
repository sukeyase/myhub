package io.github.sukeyase.myhub.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class ResourceViews {
    private ResourceViews() {
    }

    static final class Card extends LinearLayout {
        final Cover cover;

        Card(MobileUi ui, LanClient.Resource resource, int maxCoverHeight, Runnable onOpen) {
            super(ui.context);
            setOrientation(VERTICAL);
            setFocusable(true);
            if (Build.VERSION.SDK_INT >= 28) setScreenReaderFocusable(true);
            setBackground(ui.shape(ui.colors.surface, Color.TRANSPARENT, 12));
            setForeground(ui.actionBackground(Color.TRANSPARENT, ui.colors.border, ui.colors.primary, 12));
            setClipToOutline(true);
            setOnClickListener(view -> onOpen.run());

            cover = new Cover(ui, resource, 25, maxCoverHeight, false);
            addView(cover, new LayoutParams(MATCH, WRAP));
            LinearLayout info = ui.column();
            info.setPaddingRelative(ui.dp(9), ui.dp(4), ui.dp(9), ui.dp(4));
            TextView name = ui.text(displayName(resource.name), 15, ui.colors.ink);
            name.setTypeface(MEDIUM);
            name.setIncludeFontPadding(false);
            name.setMaxLines(2);
            name.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, name, 0);
            String category = MobileModel.typeLabel(resource.type);
            TextView type = ui.text(category, 12, ui.colors.muted);
            ui.leadingIcon(type, Icon.forResourceType(resource.type), 12, 4);
            type.setIncludeFontPadding(false);
            type.setMaxLines(1);
            type.setEllipsize(TextUtils.TruncateAt.END);
            if (resource.durationSeconds > 0 && ("video".equals(resource.type) || "audio".equals(resource.type))) {
                String duration = formatDuration(resource.durationSeconds);
                addDurationBadge(ui, duration);
                type.setContentDescription(category + "，时长 " + duration);
            }
            ui.add(info, type, 2);
            ui.add(this, info, 0);
        }

        private void addDurationBadge(MobileUi ui, String duration) {
            TextView badge = ui.text(duration, 11, Color.WHITE);
            badge.setTypeface(MEDIUM);
            badge.setIncludeFontPadding(false);
            badge.setSingleLine(true);
            badge.setEllipsize(TextUtils.TruncateAt.END);
            badge.setPaddingRelative(ui.dp(5), ui.dp(2), ui.dp(5), ui.dp(2));
            badge.setBackground(ui.shape(0xDD000000, Color.TRANSPARENT, 5));
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM | Gravity.END);
            params.setMarginEnd(ui.dp(5));
            params.bottomMargin = ui.dp(5);
            cover.addView(badge, params);
        }

        private static String formatDuration(int seconds) {
            int hours = seconds / 3600;
            if (hours > 0) {
                return String.format(Locale.getDefault(), "%d:%02d:%02d", hours, seconds / 60 % 60, seconds % 60);
            }
            return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60);
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(Button.class.getName());
        }
    }

    static final class Detail extends LinearLayout {
        final Cover cover;
        private final MobileUi ui;
        private final TextView name;
        private final TextView type;
        private final String resourceId;
        private final LinearLayout mediaArea;
        private final LinearLayout actions;
        private final Button website;
        private final Button watch;
        private final Consumer<LanClient.Session> onSessionExpired;
        private final ImageButton favorite;
        private final TextView favoriteStatus;
        private final LinearLayout extra;
        private final TextView status;
        private final Button retry;
        private Uri websiteAddress;
        private LanClient.Detail paintedDetail;
        private MediaPlaybackView playback;
        private Boolean paintedFavorite;

        Detail(MobileUi ui, LanClient.Resource resource, Runnable onRetry,
               Runnable onFavorite, Consumer<LanClient.Session> onSessionExpired,
               Consumer<String> onPlayVideo) {
            super(ui.context);
            this.ui = ui;
            this.resourceId = resource.resourceId;
            this.onSessionExpired = onSessionExpired;
            setOrientation(VERTICAL);

            Configuration configuration = getResources().getConfiguration();
            boolean split = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
                    && configuration.screenWidthDp >= 640 && configuration.fontScale <= 1.3f;
            int heroHeight = split ? Math.min(320, Math.max(120, configuration.screenHeightDp - 96)) : 328;
            cover = new Cover(ui, resource, 36, heroHeight, true);
            LinearLayout panel = ui.column();
            panel.setPaddingRelative(ui.dp(2), 0, ui.dp(2), ui.dp(2));
            if (split) {
                LinearLayout columns = ui.row();
                columns.setGravity(Gravity.TOP);
                columns.addView(cover, new LayoutParams(0, WRAP, 5));
                LayoutParams panelParams = new LayoutParams(0, WRAP, 6);
                panelParams.setMarginStart(ui.dp(20));
                columns.addView(panel, panelParams);
                ui.add(this, columns, 0);
            } else {
                ui.add(this, cover, 0);
                ui.add(this, panel, 16);
            }

            name = ui.heading(displayName(resource.name), 24);
            ui.add(panel, name, 0);
            type = ui.text(MobileModel.typeLabel(resource.type), 13, ui.colors.accentText);
            type.setTypeface(MEDIUM);
            ui.add(panel, type, 4);

            mediaArea = ui.column();
            ui.add(panel, mediaArea, 14);
            mediaArea.setVisibility(GONE);

            actions = ui.row();
            actions.setBaselineAligned(false);
            watch = action("播放视频", Icon.PLAY, () -> onPlayVideo.accept(resourceId));
            website = action("打开网站", Icon.LINK, this::openWebsite);
            actions.addView(watch, new LayoutParams(0, WRAP, 1));
            actions.addView(website, new LayoutParams(0, WRAP, 1));
            watch.setVisibility(GONE);
            website.setVisibility(GONE);
            favorite = ui.iconButton(Icon.STAR_OUTLINE, "收藏", view -> onFavorite.run());
            favorite.setBackground(ui.toggleBackground(ui.colors.surface, ui.colors.border,
                    ui.colors.accentText, 12));
            favorite.setVisibility(GONE);
            actions.addView(favorite, new LayoutParams(ui.dp(48), ui.dp(48)));
            actions.setVisibility(GONE);
            ui.add(panel, actions, 14);
            favoriteStatus = ui.liveText();
            ui.setStatus(favoriteStatus, "");
            ui.add(panel, favoriteStatus, 6);
            extra = ui.column();
            ui.add(panel, extra, 0);
            status = ui.liveText();
            ui.add(panel, status, 10);
            retry = ui.button("重试", false, view -> onRetry.run());
            retry.setVisibility(GONE);
            ui.add(panel, retry, 8);
            applyExtra(resource.tags, "");
        }

        void render(MobileModel model) {
            LanClient.Detail detail = model.detail;
            if (detail != null && detail != paintedDetail) {
                name.setText(displayName(detail.name));
                type.setText(MobileModel.typeLabel(detail.type));
                applyExtra(detail.tags, detail.description);
                websiteAddress = detail.websiteUrl.isEmpty() ? null : Uri.parse(detail.websiteUrl).normalizeScheme();
                website.setVisibility(websiteAddress == null ? GONE : VISIBLE);
                updatePlayback(model.session, detail.mediaKind);
                paintedDetail = detail;
            }
            Boolean value = model.detailFavorite;
            boolean hasPrimary = watch.getVisibility() == VISIBLE || website.getVisibility() == VISIBLE;
            actions.setVisibility(hasPrimary || value != null ? VISIBLE : GONE);
            favorite.setVisibility(value == null ? GONE : VISIBLE);
            favorite.setEnabled(value != null && !model.favoriteSaving);
            LayoutParams favoriteParams = (LayoutParams) favorite.getLayoutParams();
            int favoriteMargin = hasPrimary ? ui.dp(8) : 0;
            if (favoriteParams.getMarginStart() != favoriteMargin) {
                favoriteParams.setMarginStart(favoriteMargin);
                favorite.setLayoutParams(favoriteParams);
            }
            if (value != null && !value.equals(paintedFavorite)) {
                boolean saved = value;
                favorite.setSelected(saved);
                favorite.setContentDescription(saved ? "取消收藏" : "收藏");
                favorite.setTooltipText(saved ? "取消收藏" : "收藏");
                Icon star = saved ? Icon.STAR_FILLED : Icon.STAR_OUTLINE;
                favorite.setImageDrawable(star.drawable(ui.context, ui.dp(20)));
                paintedFavorite = value;
            }
            favoriteStatus.setTextColor(model.favoriteError.isEmpty() ? ui.colors.muted : ui.colors.error);
            ui.setStatus(favoriteStatus, model.favoriteSaving ? "正在保存收藏…" : model.favoriteError);
            boolean failed = !model.detailError.isEmpty();
            status.setTextColor(failed ? ui.colors.error : ui.colors.muted);
            ui.setStatus(status, model.detailLoading ? "正在读取详情…" : model.detailError);
            retry.setVisibility(failed && !model.detailLoading ? VISIBLE : GONE);
        }

        private void updatePlayback(LanClient.Session session, String kind) {
            releasePlayback();
            mediaArea.removeAllViews();
            playback = null;
            boolean available = session != null && !resourceId.isEmpty();
            watch.setVisibility(available && "video".equals(kind) ? VISIBLE : GONE);
            boolean audio = available && "audio".equals(kind);
            if (audio) {
                playback = new MediaPlaybackView(ui, session, resourceId,
                        () -> onSessionExpired.accept(session));
                ui.add(mediaArea, playback, 0);
            }
            mediaArea.setVisibility(audio ? VISIBLE : GONE);
        }

        void releasePlayback() {
            if (playback != null) playback.release();
        }

        private Button action(String label, Icon icon, Runnable onClick) {
            Button button = ui.button(label, true, view -> onClick.run());
            button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            ui.leadingIcon(button, icon, 20, 8);
            return button;
        }

        private void applyExtra(List<String> tags, String description) {
            extra.removeAllViews();
            if (tags.isEmpty() && description.isEmpty()) {
                extra.setVisibility(GONE);
                return;
            }
            extra.setVisibility(VISIBLE);
            ui.add(extra, ui.divider(0), 16);
            if (!tags.isEmpty()) {
                TextView labels = ui.text("#" + String.join("   #", tags), 14, ui.colors.accentText);
                labels.setLineSpacing(ui.dp(3), 1);
                ui.add(extra, labels, 10);
            }
            if (!description.isEmpty()) {
                TextView body = ui.text(description, 15, ui.colors.ink);
                body.setLineSpacing(ui.dp(4), 1);
                body.setTextIsSelectable(true);
                ui.add(extra, body, 12);
            }
        }

        private void openWebsite() {
            if (websiteAddress == null) return;
            Intent intent = new Intent(Intent.ACTION_VIEW, websiteAddress)
                    .addCategory(Intent.CATEGORY_BROWSABLE);
            try {
                ui.context.startActivity(intent);
            } catch (ActivityNotFoundException exception) {
                Toast.makeText(ui.context, "设备上没有可打开网站的应用。", Toast.LENGTH_SHORT).show();
            }
        }
    }

    static final class Cover extends FrameLayout {
        final String coverId;
        private final IconView glyph;
        private final ImageView image;
        private final GradientDrawable backdrop;
        private final Paint motif = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int imageBackground;
        private final int maxHeight;
        private final int compactHeight;
        private final boolean detailHero;
        private boolean hasImage;
        private float imageAspectHeight = 9f / 16;

        private Cover(MobileUi ui, LanClient.Resource resource, int glyphSize, int maxHeight,
                      boolean detailHero) {
            super(ui.context);
            coverId = resource.coverId;
            this.maxHeight = ui.dp(maxHeight);
            this.detailHero = detailHero;
            compactHeight = ui.dp(104);
            imageBackground = detailHero ? ui.colors.surface : ui.colors.primarySoft;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            setWillNotDraw(false);
            Icon icon = Icon.forResourceType(resource.type);
            int tone = coverTone(ui.colors.primary, icon);
            backdrop = ui.shape(imageBackground, Color.TRANSPARENT, detailHero ? 14 : 0);
            backdrop.setOrientation(GradientDrawable.Orientation.TL_BR);
            backdrop.setColors(new int[] {
                    MobilePalette.mix(ui.colors.surface, tone, 8),
                    MobilePalette.mix(ui.colors.surface, tone, 28)
            });
            setBackground(backdrop);
            setClipToOutline(detailHero);

            motif.setStyle(Paint.Style.STROKE);
            motif.setStrokeWidth(ui.dp(1));
            motif.setColor((tone & 0x00FFFFFF) | 0x35000000);
            glyph = new IconView(ui.context, icon, MobilePalette.mix(ui.colors.ink, tone, 45), glyphSize);
            glyph.setBackground(ui.shape(MobilePalette.mix(ui.colors.surface, tone, 9),
                    MobilePalette.mix(ui.colors.surface, tone, 32), 12));
            int badgeSize = ui.dp(glyphSize + 16);
            addView(glyph, new LayoutParams(badgeSize, badgeSize, Gravity.CENTER));

            image = new ImageView(ui.context);
            image.setScaleType(detailHero ? ImageView.ScaleType.FIT_CENTER : ImageView.ScaleType.CENTER_CROP);
            image.setVisibility(INVISIBLE);
            addView(image, new LayoutParams(MATCH, MATCH));
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            if (maxHeight > 0 && MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.EXACTLY) {
                int width = MeasureSpec.getSize(widthMeasureSpec);
                int height = Math.round(width * imageAspectHeight);
                if (detailHero) height = coverId == null ? compactHeight : Math.max(compactHeight, height);
                height = Math.min(maxHeight, height);
                heightMeasureSpec = MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY);
            }
            super.onMeasure(widthMeasureSpec, heightMeasureSpec);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (hasImage) return;
            float height = getHeight();
            float centerX = getLayoutDirection() == LAYOUT_DIRECTION_RTL
                    ? getWidth() * .16f : getWidth() * .84f;
            canvas.save();
            canvas.rotate(getLayoutDirection() == LAYOUT_DIRECTION_RTL ? -28f : 28f, centerX, height * .37f);
            canvas.drawRoundRect(centerX - height * .26f, -height * .21f,
                    centerX + height * .28f, height * .68f, height * .09f, height * .09f, motif);
            canvas.drawRoundRect(centerX - height * .12f, -height * .10f,
                    centerX + height * .42f, height * .79f, height * .09f, height * .09f, motif);
            canvas.restore();
        }

        private void show(Bitmap bitmap) {
            image.setImageBitmap(bitmap);
            image.setVisibility(VISIBLE);
            glyph.setVisibility(INVISIBLE);
            backdrop.setColor(imageBackground);
            hasImage = true;
            if (detailHero) {
                imageAspectHeight = (float) bitmap.getHeight() / bitmap.getWidth();
                requestLayout();
            }
        }
    }

    static void loadVisible(CoverLoader loader, List<Cover> covers, Rect bounds) {
        Set<String> pending = new LinkedHashSet<>();
        for (Cover cover : covers) {
            if (cover.coverId == null || cover.hasImage || !cover.getGlobalVisibleRect(bounds)) continue;
            Bitmap bitmap = loader.cached(cover.coverId);
            if (bitmap == null) pending.add(cover.coverId);
            else cover.show(bitmap);
        }
        loader.show(pending);
    }

    private static String displayName(String name) {
        return name.isEmpty() ? "未命名资源" : name;
    }

    private static int coverTone(int primary, Icon icon) {
        switch (icon) {
            case GAME:
            case VIDEO:
            case AUDIO: return MobilePalette.mix(primary, 0xFF9083A2, 52);
            case MANGA:
            case NOVEL:
            case IMAGE: return MobilePalette.mix(primary, 0xFFB69072, 52);
            case SOFTWARE:
            case WEBSITE: return MobilePalette.mix(primary, 0xFF6E98A5, 52);
            default: return primary;
        }
    }
}
