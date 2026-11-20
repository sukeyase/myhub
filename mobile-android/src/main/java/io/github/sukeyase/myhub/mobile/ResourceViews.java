package io.github.sukeyase.myhub.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.text.TextUtils;
import android.os.Build;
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
            setBackground(ui.actionBackground(ui.colors.surface, Color.TRANSPARENT, ui.colors.primary, 8));
            setOnClickListener(view -> onOpen.run());

            cover = new Cover(ui, resource, 30, maxCoverHeight);
            addView(cover, new LayoutParams(MATCH, WRAP));
            LinearLayout info = ui.column();
            info.setPaddingRelative(ui.dp(5), ui.dp(4), ui.dp(5), ui.dp(4));
            TextView name = ui.text(displayName(resource.name), 15, ui.colors.ink);
            name.setTypeface(MEDIUM);
            name.setIncludeFontPadding(false);
            name.setMaxLines(2);
            name.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, name, 0);
            String metadata = MobileModel.typeLabel(resource.type);
            if (!resource.tags.isEmpty()) metadata += " · " + String.join(" · ", resource.tags);
            TextView type = ui.text(metadata, 12, ui.colors.muted);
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
        private final LinearLayout extra;
        private final TextView status;
        private final Button retry;
        private LanClient.Detail paintedDetail;

        Detail(MobileUi ui, LanClient.Resource resource, Runnable onClose, Runnable onRetry) {
            super(ui.context);
            this.ui = ui;
            setOrientation(VERTICAL);
            LinearLayout toolbar = ui.row();
            Button back = ui.button("返回", false, view -> onClose.run());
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
            type = ui.text(MobileModel.typeLabel(resource.type), 14, ui.colors.muted);
            ui.add(title, type, 6);
            ui.add(panel, header, 0);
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
                paintedDetail = detail;
            }
            boolean failed = !model.detailError.isEmpty();
            status.setTextColor(failed ? ui.colors.error : ui.colors.muted);
            ui.setStatus(status, model.detailLoading ? "正在读取详情…" : model.detailError);
            retry.setVisibility(failed && !model.detailLoading ? VISIBLE : GONE);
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
                ui.add(extra, open, 14);
            }
        }
    }

    static final class Cover extends FrameLayout {
        final String coverId;
        private final IconView glyph;
        private final ImageView image;
        private final int maxHeight;
        private boolean hasImage;

        Cover(MobileUi ui, LanClient.Resource resource, int glyphSize) {
            this(ui, resource, glyphSize, 0);
        }

        Cover(MobileUi ui, LanClient.Resource resource, int glyphSize, int maxHeight) {
            super(ui.context);
            coverId = resource.coverId;
            this.maxHeight = ui.dp(maxHeight);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 8));
            setClipToOutline(true);

            glyph = new IconView(ui.context, typeIcon(resource.type), ui.colors.primary, glyphSize);
            addView(glyph, new LayoutParams(MATCH, MATCH));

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

        private void show(Bitmap bitmap) {
            image.setImageBitmap(bitmap);
            image.setVisibility(VISIBLE);
            glyph.setVisibility(INVISIBLE);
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

    private static Icon typeIcon(String type) {
        switch (type) {
            case "games": return Icon.GAME;
            case "software": return Icon.DEVICE;
            case "manga":
            case "novel": return Icon.BOOK;
            case "singleImage": return Icon.IMAGE;
            case "video":
            case "videoFolder": return Icon.VIDEO;
            case "audio":
            case "audioFolder": return Icon.AUDIO;
            case "website": return Icon.WEB;
            default: return Icon.BOX;
        }
    }
}
