package io.github.sukeyase.myhub.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.LinkedHashSet;
import java.util.List;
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
            setBackground(ui.shape(ui.colors.surface, Color.TRANSPARENT, 9));
            setForeground(ui.actionBackground(Color.TRANSPARENT, ui.colors.border, ui.colors.primary, 9));
            setClipToOutline(true);
            setOnClickListener(view -> onOpen.run());

            cover = new Cover(ui, resource, 27, maxCoverHeight);
            addView(cover, new LayoutParams(MATCH, WRAP));
            LinearLayout info = ui.column();
            info.setPaddingRelative(ui.dp(7), ui.dp(4), ui.dp(7), ui.dp(4));
            TextView name = ui.text(displayName(resource.name), 15, ui.colors.ink);
            name.setTypeface(MEDIUM);
            name.setIncludeFontPadding(false);
            name.setMaxLines(2);
            name.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, name, 0);
            String category = MobileModel.typeLabel(resource.type);
            String tags = resource.tags.isEmpty() ? "" : " · " + String.join(" · ", resource.tags);
            SpannableString metadata = new SpannableString(category + tags);
            metadata.setSpan(new ForegroundColorSpan(ui.colors.accentText), 0, category.length(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            TextView type = ui.text("", 12, ui.colors.muted);
            type.setText(metadata);
            type.setIncludeFontPadding(false);
            type.setMaxLines(1);
            type.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, type, 1);
            ui.add(this, info, 0);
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
        private final Consumer<LanClient.Session> onSessionExpired;
        private final Consumer<String> onPlayVideo;
        private final Button favorite;
        private final TextView favoriteStatus;
        private final LinearLayout extra;
        private final TextView status;
        private final Button retry;
        private LanClient.Detail paintedDetail;
        private MediaPlaybackView playback;
        private Boolean paintedFavorite;

        Detail(MobileUi ui, LanClient.Resource resource, Runnable onClose, Runnable onRetry,
               Runnable onFavorite, Consumer<LanClient.Session> onSessionExpired,
               Consumer<String> onPlayVideo) {
            super(ui.context);
            this.ui = ui;
            this.resourceId = resource.resourceId;
            this.onSessionExpired = onSessionExpired;
            this.onPlayVideo = onPlayVideo;
            setOrientation(VERTICAL);
            LinearLayout toolbar = ui.row();
            Button back = ui.button("返回", false, view -> onClose.run());
            ui.leadingIcon(back, Icon.BACK, 16, 5);
            toolbar.addView(back, new LayoutParams(WRAP, WRAP));
            LayoutParams headingParams = new LayoutParams(0, WRAP, 1);
            headingParams.setMarginStart(ui.dp(12));
            toolbar.addView(ui.heading("资源详情", 21), headingParams);
            ui.add(this, toolbar, 0);

            LinearLayout panel = ui.card(15);
            LinearLayout header = ui.row();
            cover = new Cover(ui, resource, 34);
            header.addView(cover, new LayoutParams(ui.dp(84), ui.dp(84)));
            LinearLayout title = ui.weightedColumn(header, 1, 14);
            name = ui.heading(displayName(resource.name), 21);
            ui.add(title, name, 0);
            type = ui.text(MobileModel.typeLabel(resource.type), 14, ui.colors.accentText);
            ui.add(title, type, 6);
            ui.add(panel, header, 0);
            mediaArea = ui.column();
            ui.add(panel, mediaArea, 12);
            mediaArea.setVisibility(GONE);
            favorite = ui.button("", false, view -> onFavorite.run());
            favorite.setVisibility(GONE);
            ui.add(panel, favorite, 8);
            favoriteStatus = ui.liveText();
            ui.setStatus(favoriteStatus, "");
            ui.add(panel, favoriteStatus, 6);
            extra = ui.column();
            ui.add(panel, extra, 0);
            status = ui.liveText();
            ui.add(panel, status, 10);
            retry = ui.button("重试", false, view -> onRetry.run());
            ui.add(panel, retry, 8);
            ui.add(this, panel, 12);
            applyExtra(resource.tags, "", "");
        }

        void render(MobileModel model) {
            LanClient.Detail detail = model.detail;
            if (detail != null && detail != paintedDetail) {
                name.setText(displayName(detail.name));
                type.setText(MobileModel.typeLabel(detail.type));
                applyExtra(detail.tags, detail.description, detail.websiteUrl);
                updatePlayback(model.session, detail.mediaKind);
                paintedDetail = detail;
            }
            Boolean value = model.detailFavorite;
            favorite.setVisibility(value == null ? GONE : VISIBLE);
            favorite.setEnabled(value != null && !model.favoriteSaving);
            if (value != null && !value.equals(paintedFavorite)) {
                boolean saved = value;
                favorite.setText(saved ? "取消收藏" : "收藏");
                ui.leadingIcon(favorite, saved ? Icon.STAR_FILLED : Icon.STAR_OUTLINE, 16, 6);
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
            if (session == null || kind.isEmpty() || resourceId.isEmpty()) {
                mediaArea.setVisibility(GONE);
                return;
            }
            if ("video".equals(kind)) {
                Button watch = ui.button("播放视频", true, view -> onPlayVideo.accept(resourceId));
                ui.leadingIcon(watch, Icon.PLAY, 16, 6);
                ui.add(mediaArea, watch, 0);
            } else {
                playback = new MediaPlaybackView(ui, session, resourceId,
                        () -> onSessionExpired.accept(session));
                ui.add(mediaArea, playback, 0);
            }
            mediaArea.setVisibility(VISIBLE);
        }

        void releasePlayback() {
            if (playback != null) playback.release();
        }

        private void applyExtra(List<String> tags, String description, String websiteUrl) {
            extra.removeAllViews();
            Uri website = websiteUrl.isEmpty() ? null : Uri.parse(websiteUrl).normalizeScheme();
            if (tags.isEmpty() && description.isEmpty() && website == null) {
                extra.setVisibility(GONE);
                return;
            }
            extra.setVisibility(VISIBLE);
            ui.add(extra, ui.divider(0), 14);
            if (!tags.isEmpty()) {
                ui.add(extra, ui.heading("标签", 14), 12);
                ui.add(extra, ui.text(String.join(" · ", tags), 14, ui.colors.muted), 4);
            }
            if (!description.isEmpty()) {
                ui.add(extra, ui.heading("说明", 14), 12);
                TextView body = ui.text(description, 15, ui.colors.ink);
                body.setTextIsSelectable(true);
                ui.add(extra, body, 4);
            }
            if (website != null) {
                Button open = ui.button("打开网站", true, view -> {
                    Intent intent = new Intent(Intent.ACTION_VIEW, website)
                            .addCategory(Intent.CATEGORY_BROWSABLE);
                    try {
                        ui.context.startActivity(intent);
                    } catch (ActivityNotFoundException exception) {
                        Toast.makeText(ui.context, "设备上没有可打开网站的应用。", Toast.LENGTH_SHORT).show();
                    }
                });
                ui.leadingIcon(open, Icon.LINK, 16, 6);
                ui.add(extra, open, 14);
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
        private boolean hasImage;

        Cover(MobileUi ui, LanClient.Resource resource, int glyphSize) {
            this(ui, resource, glyphSize, 0);
        }

        Cover(MobileUi ui, LanClient.Resource resource, int glyphSize, int maxHeight) {
            super(ui.context);
            coverId = resource.coverId;
            this.maxHeight = ui.dp(maxHeight);
            imageBackground = ui.colors.primarySoft;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            setWillNotDraw(false);
            Icon icon = Icon.forResourceType(resource.type);
            int tone = coverTone(ui.colors.primary, icon);
            backdrop = ui.shape(imageBackground, Color.TRANSPARENT, maxHeight == 0 ? 9 : 0);
            backdrop.setOrientation(GradientDrawable.Orientation.TL_BR);
            backdrop.setColors(new int[] {
                    MobilePalette.mix(ui.colors.surface, tone, 8),
                    MobilePalette.mix(ui.colors.surface, tone, 28)
            });
            setBackground(backdrop);
            setClipToOutline(maxHeight == 0);

            motif.setStyle(Paint.Style.STROKE);
            motif.setStrokeWidth(ui.dp(1));
            motif.setColor((tone & 0x00FFFFFF) | 0x35000000);
            glyph = new IconView(ui.context, icon, MobilePalette.mix(ui.colors.ink, tone, 45), glyphSize);
            glyph.setBackground(ui.shape(MobilePalette.mix(ui.colors.surface, tone, 9),
                    MobilePalette.mix(ui.colors.surface, tone, 32), 12));
            int badgeSize = ui.dp(glyphSize + 16);
            addView(glyph, new LayoutParams(badgeSize, badgeSize, Gravity.CENTER));

            image = new ImageView(ui.context);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setVisibility(INVISIBLE);
            addView(image, new LayoutParams(MATCH, MATCH));
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            if (maxHeight > 0 && MeasureSpec.getMode(widthMeasureSpec) != MeasureSpec.UNSPECIFIED) {
                int width = MeasureSpec.getSize(widthMeasureSpec);
                int height = Math.min(maxHeight, Math.round(width * 9f / 16));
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
