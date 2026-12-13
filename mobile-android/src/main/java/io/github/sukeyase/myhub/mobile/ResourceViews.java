package io.github.sukeyase.myhub.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Collections;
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
            this(ui, resource, maxCoverHeight, false, onOpen);
        }

        Card(MobileUi ui, LanClient.Resource resource, int maxCoverHeight, boolean inline,
             Runnable onOpen) {
            super(ui.context);
            setOrientation(inline ? HORIZONTAL : VERTICAL);
            if (inline) setGravity(Gravity.CENTER_VERTICAL);
            setFocusable(true);
            if (Build.VERSION.SDK_INT >= 28) setScreenReaderFocusable(true);
            setBackground(ui.shape(ui.colors.surface, Color.TRANSPARENT, 12));
            setForeground(ui.actionBackground(Color.TRANSPARENT, ui.colors.border, ui.colors.primary, 12));
            setClipToOutline(true);
            setOnClickListener(view -> onOpen.run());

            cover = new Cover(ui, resource, 25, maxCoverHeight, false, 0);
            addView(cover, new LayoutParams(inline ? ui.dp(maxCoverHeight <= 56 ? 72 : 112) : MATCH, WRAP));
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
            String duration = durationLabel(resource.type, resource.durationSeconds);
            if (!duration.isEmpty()) {
                addDurationBadge(ui, duration);
                type.setContentDescription(category + "，时长 " + duration);
            }
            ui.add(info, type, 2);
            if (inline) addView(info, new LayoutParams(0, WRAP, 1));
            else ui.add(this, info, 0);
            if (inline && maxCoverHeight <= 56) {
                addView(new IconView(ui.context, Icon.NEXT, ui.colors.muted, 18),
                        new LayoutParams(ui.dp(32), ui.dp(32)));
            }
        }

        private void addDurationBadge(MobileUi ui, String duration) {
            TextView badge = ui.text(duration, 12, ui.colors.muted);
            badge.setTypeface(MEDIUM);
            badge.setIncludeFontPadding(false);
            badge.setSingleLine(true);
            badge.setEllipsize(TextUtils.TruncateAt.END);
            badge.setPaddingRelative(ui.dp(5), ui.dp(2), ui.dp(5), ui.dp(2));
            badge.setBackground(ui.shape(ui.colors.popover, Color.TRANSPARENT, 5));
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM | Gravity.END);
            params.setMarginEnd(ui.dp(5));
            params.bottomMargin = ui.dp(5);
            cover.addView(badge, params);
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(Button.class.getName());
        }
    }

    static final class Detail extends LinearLayout {
        private final Cover cover;
        private final MobileUi ui;
        private final TextView name;
        private final TextView type;
        private final LanClient.Resource resource;
        private final Button playAudio;
        private final LinearLayout actions;
        private final Button website;
        private final Button watch;
        private final Button read;
        private final ImageButton favorite;
        private final TextView favoriteStatus;
        private final RelatedContent related;
        private final List<Cover> covers = new ArrayList<>();
        private List<Cover> lastRelatedCovers = Collections.emptyList();
        private final TextView status;
        private final Button retry;
        private Uri websiteAddress;
        private LanClient.Detail paintedDetail;
        private Boolean paintedFavorite;

        Detail(MobileUi ui, LanClient.Resource resource, Runnable onRetry,
               Runnable onFavorite, Runnable onPlayAudio,
               Consumer<String> onPlayVideo, Runnable onRead, Consumer<String> onTag,
               Consumer<LanClient.Resource> onOpenSimilar, Runnable onRetrySimilar) {
            super(ui.context);
            this.ui = ui;
            this.resource = resource;
            setOrientation(VERTICAL);

            Configuration configuration = getResources().getConfiguration();
            boolean split = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
                    && configuration.screenWidthDp >= 640 && configuration.fontScale <= 1.3f;
            boolean portrait = configuration.orientation == Configuration.ORIENTATION_PORTRAIT;
            int heroHeight = split ? Math.min(320, Math.max(120, configuration.screenHeightDp - 96))
                    : portrait ? 280 : 328;
            cover = new Cover(ui, resource, 36, heroHeight, true, portrait ? 0 : 14);
            covers.add(cover);
            LinearLayout panel = ui.column();
            LinearLayout sections;
            if (portrait) {
                LinearLayout overview = ui.card(0);
                overview.setClipToOutline(true);
                ui.add(overview, cover, 0);
                panel.setPaddingRelative(ui.dp(16), ui.dp(14), ui.dp(16), ui.dp(16));
                ui.add(overview, panel, 0);
                ui.add(this, overview, 0);
                sections = this;
            } else if (split) {
                panel.setPaddingRelative(ui.dp(2), 0, ui.dp(2), ui.dp(2));
                LinearLayout columns = ui.row();
                columns.setGravity(Gravity.TOP);
                columns.addView(cover, new LayoutParams(0, WRAP, 5));
                LayoutParams panelParams = new LayoutParams(0, WRAP, 6);
                panelParams.setMarginStart(ui.dp(20));
                columns.addView(panel, panelParams);
                ui.add(this, columns, 0);
                sections = panel;
            } else {
                panel.setPaddingRelative(ui.dp(2), 0, ui.dp(2), ui.dp(2));
                ui.add(this, cover, 0);
                ui.add(this, panel, 16);
                sections = panel;
            }

            name = ui.heading(displayName(resource.name), 24);
            ui.add(panel, name, 0);
            type = ui.text("", 13, ui.colors.accentText);
            type.setTypeface(MEDIUM);
            showType(resource.type);
            ui.add(panel, type, 4);

            actions = ui.row();
            actions.setBaselineAligned(false);
            actions.setGravity(Gravity.CENTER_VERTICAL);
            playAudio = action("播放音频", Icon.PLAY, onPlayAudio);
            actions.addView(playAudio, new LayoutParams(0, WRAP, 1));
            playAudio.setVisibility(GONE);
            watch = action("播放视频", Icon.PLAY, () -> onPlayVideo.accept(resource.resourceId));
            read = action("打开阅读器", Icon.LIBRARY, onRead);
            actions.addView(read, new LayoutParams(0, WRAP, 1));
            read.setVisibility(GONE);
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
            status = ui.liveText();
            ui.add(panel, status, 10);
            retry = ui.button("重试", false, view -> onRetry.run());
            retry.setVisibility(GONE);
            ui.add(panel, retry, 8);

            related = new RelatedContent(ui, onTag, onOpenSimilar, onRetrySimilar);
            ui.add(sections, related, 18);
        }

        List<Cover> covers() {
            List<Cover> recommendations = related.covers();
            if (recommendations != lastRelatedCovers) {
                lastRelatedCovers = recommendations;
                covers.clear();
                covers.add(cover);
                covers.addAll(recommendations);
            }
            return covers;
        }

        void render(MobileModel model) {
            LanClient.Detail detail = model.detail;
            boolean unavailable = detail == null;
            cover.setVisibility(unavailable ? GONE : VISIBLE);
            if (unavailable) {
                name.setText("资源详情不可用");
                showType("");
                related.showDescription("");
                websiteAddress = null;
                website.setVisibility(GONE);
                watch.setVisibility(GONE);
                read.setVisibility(GONE);
                playAudio.setVisibility(GONE);
                paintedDetail = null;
            } else if (detail != paintedDetail) {
                name.setText(displayName(detail.name));
                showType(detail.type);
                related.showDescription(detail.description);
                websiteAddress = detail.websiteUrl.isEmpty() ? null : Uri.parse(detail.websiteUrl).normalizeScheme();
                website.setVisibility(websiteAddress == null ? GONE : VISIBLE);
                updatePlayback(model, detail);
                paintedDetail = detail;
            }
            related.render(unavailable ? Collections.emptyList() : detail.tags, model.tagFilterEnabled,
                    model.detailSimilar, model.detailSimilarLoading, model.detailSimilarError);
            Boolean value = model.detailFavorite;
            boolean hasPrimary = watch.getVisibility() == VISIBLE || read.getVisibility() == VISIBLE
                    || website.getVisibility() == VISIBLE || playAudio.getVisibility() == VISIBLE;
            actions.setVisibility(hasPrimary || value != null ? VISIBLE : GONE);
            favorite.setVisibility(value == null ? GONE : VISIBLE);
            favorite.setEnabled(value != null && !model.favoriteSaving && !model.detailLoading);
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
            retry.setEnabled(model.canRefreshDetail());
        }

        private void updatePlayback(MobileModel model, LanClient.Detail detail) {
            LanClient.Session session = model.session;
            boolean available = session != null && !resource.resourceId.isEmpty();
            watch.setVisibility(available && "video".equals(detail.mediaKind) ? VISIBLE : GONE);
            boolean readable = available && session.visualReaderEnabled
                    && (LanReaderSource.isVisual(detail.readerKind) || "text".equals(detail.readerKind));
            read.setText("text".equals(detail.readerKind) ? "阅读文本" : "查看原图");
            read.setVisibility(readable ? VISIBLE : GONE);
            playAudio.setVisibility(available && "audio".equals(detail.mediaKind) ? VISIBLE : GONE);
        }

        private Button action(String label, Icon icon, Runnable onClick) {
            Button button = ui.button(label, true, view -> onClick.run());
            button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            ui.leadingIcon(button, icon, 20, 8);
            return button;
        }

        private void showType(String value) {
            String category = MobileModel.typeLabel(value);
            String duration = durationLabel(value, resource.durationSeconds);
            type.setText(duration.isEmpty() ? category : category + "  ·  " + duration);
            type.setContentDescription(duration.isEmpty() ? null : category + "，时长 " + duration);
            ui.leadingIcon(type, Icon.forResourceType(value), 14, 5);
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

    static final class RelatedContent extends LinearLayout {
        private final MobileUi ui;
        private final Consumer<String> onTag;
        private final Consumer<LanClient.Resource> onOpenSimilar;
        private final LinearLayout labels;
        private final TagFlow chips;
        private final LinearLayout introduction;
        private final TextView description;
        private final LinearLayout similar;
        private final LinearLayout similarCards;
        private final TextView similarStatus;
        private final Button similarRetry;
        private int columns;
        private List<Cover> covers = Collections.emptyList();
        private List<String> paintedTags = Collections.emptyList();
        private List<LanClient.Resource> paintedSimilar = Collections.emptyList();
        private boolean paintedTagFilterEnabled;

        RelatedContent(MobileUi ui, Consumer<String> onTag, Consumer<LanClient.Resource> onOpenSimilar,
                       Runnable onRetrySimilar) {
            super(ui.context);
            this.ui = ui;
            this.onTag = onTag;
            this.onOpenSimilar = onOpenSimilar;
            setOrientation(VERTICAL);
            setVisibility(GONE);

            labels = ui.column();
            ui.add(labels, ui.heading("标签", 16), 0);
            chips = new TagFlow(ui);
            ui.add(labels, chips, 8);
            labels.setVisibility(GONE);
            ui.add(this, labels, 0);

            introduction = ui.column();
            ui.add(introduction, ui.heading("简介", 16), 0);
            description = ui.text("", 15, ui.colors.ink);
            description.setLineSpacing(ui.dp(4), 1);
            description.setTextIsSelectable(true);
            ui.add(introduction, description, 5);
            introduction.setVisibility(GONE);
            ui.add(this, introduction, 0);

            similar = ui.column();
            ui.add(similar, ui.heading("相似推荐", 18), 0);
            similarStatus = ui.liveText();
            similarStatus.setTextColor(ui.colors.error);
            ui.add(similar, similarStatus, 6);
            similarRetry = ui.button("重试推荐", false, view -> onRetrySimilar.run());
            similarRetry.setVisibility(GONE);
            ui.add(similar, similarRetry, 8);
            similarCards = ui.column();
            ui.add(similar, similarCards, 8);
            similar.setVisibility(GONE);
            ui.add(this, similar, 0);
            columns = columnsFor(getResources().getConfiguration());
        }

        @Override
        protected void onConfigurationChanged(Configuration configuration) {
            super.onConfigurationChanged(configuration);
            int updatedColumns = columnsFor(configuration);
            if (columns == updatedColumns) return;
            columns = updatedColumns;
            rebuildSimilarCards(paintedSimilar);
        }

        private static int columnsFor(Configuration configuration) {
            return configuration.screenWidthDp >= 356 && configuration.fontScale <= 1.3f ? 2 : 1;
        }

        List<Cover> covers() {
            return covers;
        }

        private void showDescription(String text) {
            description.setText(text);
            introduction.setVisibility(text.isEmpty() ? GONE : VISIBLE);
        }

        void render(List<String> tags, boolean tagFilterEnabled, List<LanClient.Resource> items,
                    boolean loading, String error) {
            renderTags(tags, tagFilterEnabled);
            if (items != paintedSimilar) {
                paintedSimilar = items;
                rebuildSimilarCards(items);
            }
            boolean failed = !loading && !error.isEmpty();
            similar.setVisibility(items.isEmpty() && !failed ? GONE : VISIBLE);
            similarCards.setVisibility(items.isEmpty() ? GONE : VISIBLE);
            ui.setStatus(similarStatus, failed ? error : "");
            similarRetry.setVisibility(failed ? VISIBLE : GONE);

            boolean hasTags = labels.getVisibility() == VISIBLE;
            boolean hasIntro = introduction.getVisibility() == VISIBLE;
            setTopMargin(introduction, hasTags ? ui.dp(16) : 0);
            setTopMargin(similar, hasTags || hasIntro ? ui.dp(20) : 0);
            setVisibility(hasTags || hasIntro || similar.getVisibility() == VISIBLE ? VISIBLE : GONE);
        }

        private void setTopMargin(View section, int margin) {
            LayoutParams params = (LayoutParams) section.getLayoutParams();
            if (params.topMargin == margin) return;
            params.topMargin = margin;
            section.setLayoutParams(params);
        }

        private void renderTags(List<String> tags, boolean interactive) {
            if (tags.equals(paintedTags) && interactive == paintedTagFilterEnabled) return;
            paintedTags = tags;
            paintedTagFilterEnabled = interactive;
            chips.removeAllViews();
            for (String tag : new LinkedHashSet<>(tags)) {
                if (tag.trim().isEmpty()) continue;
                String label = "#" + tag;
                TextView chip;
                if (interactive) {
                    chip = ui.button(label, false, view -> onTag.accept(tag));
                    chip.setTextSize(13);
                    chip.setTextColor(ui.colors.accentText);
                    chip.setBackground(ui.actionBackground(ui.colors.primarySoft, ui.colors.border,
                            ui.colors.accentText, 12));
                    chip.setContentDescription("浏览标签 " + tag);
                } else {
                    chip = ui.text(label, 13, ui.colors.muted);
                    chip.setMinimumHeight(ui.dp(48));
                    chip.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 12));
                }
                chip.setTypeface(MEDIUM);
                chip.setGravity(Gravity.CENTER);
                chip.setPaddingRelative(ui.dp(12), ui.dp(5), ui.dp(12), ui.dp(5));
                chips.addView(chip, new ViewGroup.LayoutParams(WRAP, WRAP));
            }
            labels.setVisibility(chips.getChildCount() == 0 ? GONE : VISIBLE);
        }

        private void rebuildSimilarCards(List<LanClient.Resource> items) {
            similarCards.removeAllViews();
            List<Cover> updatedCovers = new ArrayList<>(items.size());
            for (int index = 0; index < items.size(); index += columns) {
                LinearLayout row = ui.row();
                row.setGravity(Gravity.TOP);
                for (int column = 0; column < columns; column++) {
                    int itemIndex = index + column;
                    LayoutParams params = new LayoutParams(0, WRAP, 1);
                    if (column > 0) params.setMarginStart(ui.dp(8));
                    if (itemIndex == items.size()) {
                        row.addView(new View(ui.context), params);
                        break;
                    }
                    LanClient.Resource item = items.get(itemIndex);
                    boolean inline = columns == 1;
                    Card card = new Card(ui, item, inline ? 80 : 112, inline, () -> onOpenSimilar.accept(item));
                    row.addView(card, params);
                    updatedCovers.add(card.cover);
                }
                ui.add(similarCards, row, index == 0 ? 0 : 8);
            }
            covers = updatedCovers;
        }
    }

    private static final class TagFlow extends ViewGroup {
        private final int gap;
        private final List<Rect> positions = new ArrayList<>();

        TagFlow(MobileUi ui) {
            super(ui.context);
            gap = ui.dp(7);
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            positions.clear();
            boolean bounded = MeasureSpec.getMode(widthSpec) != MeasureSpec.UNSPECIFIED;
            int maxWidth = bounded ? MeasureSpec.getSize(widthSpec) : Integer.MAX_VALUE;
            int chipWidth = bounded ? MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.AT_MOST) : widthSpec;
            int x = 0;
            int y = 0;
            int rowHeight = 0;
            int widest = 0;
            for (int index = 0; index < getChildCount(); index++) {
                View chip = getChildAt(index);
                chip.measure(chipWidth, MeasureSpec.UNSPECIFIED);
                int width = chip.getMeasuredWidth();
                int height = chip.getMeasuredHeight();
                if (x > 0 && width > maxWidth - x) {
                    x = 0;
                    y += rowHeight + gap;
                    rowHeight = 0;
                }
                positions.add(new Rect(x, y, x + width, y + height));
                widest = Math.max(widest, x + width);
                x += width + gap;
                rowHeight = Math.max(rowHeight, height);
            }
            setMeasuredDimension(resolveSize(widest, widthSpec), resolveSize(y + rowHeight, heightSpec));
        }

        @Override
        protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            boolean rtl = getLayoutDirection() == LAYOUT_DIRECTION_RTL;
            int width = right - left;
            for (int index = 0; index < getChildCount(); index++) {
                Rect position = positions.get(index);
                int start = rtl ? width - position.right : position.left;
                getChildAt(index).layout(start, position.top, start + position.width(), position.bottom);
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
        private PortraitHero portrait;
        private boolean hasImage;
        private float imageAspectHeight = 9f / 16;

        Cover(MobileUi ui, LanClient.Resource resource, int glyphSize, int maxHeight,
                      boolean detailHero, int radius) {
            this(ui, resource.coverId, Icon.forResourceType(resource.type), glyphSize,
                    maxHeight, detailHero, radius);
        }

        Cover(MobileUi ui, String coverId, Icon icon, int glyphSize, int maxHeight,
              boolean detailHero, int radius) {
            super(ui.context);
            this.coverId = coverId;
            this.maxHeight = ui.dp(maxHeight);
            this.detailHero = detailHero;
            compactHeight = ui.dp(104);
            imageBackground = detailHero ? ui.colors.surface : ui.colors.primarySoft;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            setWillNotDraw(false);
            int tone = coverTone(ui.colors.primary, icon);
            backdrop = ui.shape(imageBackground, Color.TRANSPARENT, radius);
            backdrop.setOrientation(GradientDrawable.Orientation.TL_BR);
            backdrop.setColors(new int[] {
                    MobilePalette.mix(ui.colors.surface, tone, 8),
                    MobilePalette.mix(ui.colors.surface, tone, 28)
            });
            setBackground(backdrop);
            setClipToOutline(radius > 0);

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
            if (portrait != null) portrait.draw(canvas);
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

        @Override
        protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            super.onSizeChanged(width, height, oldWidth, oldHeight);
            if (portrait != null) portrait.layout(width, height);
        }

        private void show(Bitmap bitmap) {
            if (detailHero && bitmap.getHeight() > bitmap.getWidth()) {
                portrait = new PortraitHero(bitmap, imageBackground, getResources().getDisplayMetrics().density);
                portrait.layout(getWidth(), getHeight());
                invalidate();
            } else {
                image.setImageBitmap(bitmap);
                image.setVisibility(VISIBLE);
            }
            glyph.setVisibility(INVISIBLE);
            backdrop.setColor(imageBackground);
            hasImage = true;
            if (detailHero) {
                imageAspectHeight = (float) bitmap.getHeight() / bitmap.getWidth();
                requestLayout();
            }
        }
    }

    private static final class PortraitHero {
        private final Bitmap source;
        private final Bitmap softened;
        private final BitmapShader foregroundShader;
        private final Paint artwork = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final Paint backdrop = new Paint(Paint.FILTER_BITMAP_FLAG);
        private final Paint tone = new Paint();
        private final Paint shadow = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Matrix transform = new Matrix();
        private final RectF backdropBounds = new RectF();
        private final RectF poster = new RectF();
        private final float density;

        PortraitHero(Bitmap source, int surface, float density) {
            this.source = source;
            this.density = density;
            softened = soften(source);
            foregroundShader = new BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            artwork.setShader(foregroundShader);
            tone.setColor(surface);
            tone.setAlpha(105);
            shadow.setColor(Color.BLACK);
        }

        void layout(int width, int height) {
            if (width <= 0 || height <= 0) return;
            float cropScale = Math.max((float) width / softened.getWidth(),
                    (float) height / softened.getHeight());
            float cropWidth = softened.getWidth() * cropScale;
            float cropHeight = softened.getHeight() * cropScale;
            float cropLeft = (width - cropWidth) / 2;
            float cropTop = (height - cropHeight) / 2;
            backdropBounds.set(cropLeft, cropTop, cropLeft + cropWidth, cropTop + cropHeight);

            float margin = Math.min(12 * density, Math.min(width, height) / 8f);
            float containScale = Math.min((width - 2 * margin) / source.getWidth(),
                    (height - 2 * margin) / source.getHeight());
            float posterWidth = source.getWidth() * containScale;
            float posterHeight = source.getHeight() * containScale;
            float left = (width - posterWidth) / 2;
            float top = (height - posterHeight) / 2;
            poster.set(left, top, left + posterWidth, top + posterHeight);
            transform.setScale(containScale, containScale);
            transform.postTranslate(left, top);
            foregroundShader.setLocalMatrix(transform);
        }

        void draw(Canvas canvas) {
            canvas.drawBitmap(softened, null, backdropBounds, backdrop);
            canvas.drawPaint(tone);
            float radius = 10 * density;
            for (int ring = 4; ring >= 1; ring--) {
                float spread = ring * density;
                shadow.setAlpha(15 - ring * 2);
                canvas.drawRoundRect(poster.left - spread, poster.top - spread + 2 * density,
                        poster.right + spread, poster.bottom + spread + 2 * density,
                        radius + spread, radius + spread, shadow);
            }
            canvas.drawRoundRect(poster, radius, radius, artwork);
        }

        private static Bitmap soften(Bitmap source) {
            int height = 16;
            int width = Math.max(2, Math.round(height * (float) source.getWidth() / source.getHeight()));
            Bitmap sample = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(sample);
            canvas.drawBitmap(source, null, new Rect(0, 0, width, height),
                    new Paint(Paint.FILTER_BITMAP_FLAG));
            int[] pixels = new int[width * height];
            int[] pass = new int[pixels.length];
            sample.getPixels(pixels, 0, width, 0, 0, width, height);
            for (int y = 0; y < height; y++) {
                int row = y * width;
                for (int x = 0; x < width; x++) {
                    pass[row + x] = blend(pixels[row + Math.max(0, x - 1)], pixels[row + x],
                            pixels[row + Math.min(width - 1, x + 1)]);
                }
            }
            for (int y = 0; y < height; y++) {
                for (int x = 0; x < width; x++) {
                    pixels[y * width + x] = blend(pass[Math.max(0, y - 1) * width + x],
                            pass[y * width + x], pass[Math.min(height - 1, y + 1) * width + x]);
                }
            }
            sample.setPixels(pixels, 0, width, 0, 0, width, height);
            return sample;
        }

        private static int blend(int before, int center, int after) {
            return Color.argb(
                    (Color.alpha(before) + 2 * Color.alpha(center) + Color.alpha(after)) / 4,
                    (Color.red(before) + 2 * Color.red(center) + Color.red(after)) / 4,
                    (Color.green(before) + 2 * Color.green(center) + Color.green(after)) / 4,
                    (Color.blue(before) + 2 * Color.blue(center) + Color.blue(after)) / 4);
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

    private static String durationLabel(String type, int seconds) {
        if (seconds <= 0 || (!"video".equals(type) && !"audio".equals(type))) return "";
        int hours = seconds / 3600;
        if (hours > 0) {
            return String.format(Locale.getDefault(), "%d:%02d:%02d", hours, seconds / 60 % 60, seconds % 60);
        }
        return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60);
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
