package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.text.TextUtils;
import android.text.format.DateUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class HomeView extends LinearLayout {
    private final MobileUi ui;
    private final Consumer<LanClient.Resource> onOpen;
    private final LinearLayout recent;
    private final LinearLayout resources;
    private final LinearLayout feedback;
    private final TextView message;
    private final ProgressBar progress;
    private final Button connect;
    private final Button retry;
    private final Button browse;
    private final int columns;
    private final boolean shortFeed;
    private final List<ResourceViews.Cover> covers = new ArrayList<>();
    private final Rect visibleBounds = new Rect();
    private ResourceViews.Cover recentCover;
    private List<LanClient.Resource> paintedRecent = Collections.emptyList();
    private List<LanClient.Resource> paintedResources = Collections.emptyList();

    HomeView(MobileUi ui, String pack, boolean dark, boolean shortFeed, int columns,
            Consumer<LanClient.Resource> onOpen, Runnable onConnect, Runnable onRetry, Runnable onBrowse) {
        super(ui.context);
        this.ui = ui;
        this.onOpen = onOpen;
        this.columns = Math.max(2, columns);
        this.shortFeed = shortFeed;
        setOrientation(VERTICAL);
        addView(hero(pack, dark), new LayoutParams(MATCH, ui.dp(shortFeed ? 96 : 194)));

        recent = ui.column();
        recent.setVisibility(GONE);
        ui.add(this, recent, 10);

        ui.add(this, sectionTitle(ui, "为你推荐"), shortFeed ? 8 : 20);
        resources = ui.column();
        ui.add(this, resources, shortFeed ? 6 : 10);

        feedback = ui.card(14);
        LinearLayout status = ui.row();
        progress = new ProgressBar(ui.context, null, android.R.attr.progressBarStyleSmall);
        progress.setIndeterminateTintList(ColorStateList.valueOf(ui.colors.editorialAccent));
        progress.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        LayoutParams progressParams = new LayoutParams(ui.dp(20), ui.dp(20));
        progressParams.setMarginEnd(ui.dp(10));
        status.addView(progress, progressParams);
        message = ui.liveText();
        status.addView(message, new LayoutParams(0, WRAP, 1));
        ui.add(feedback, status, 0);
        connect = ui.button("连接电脑", true, view -> onConnect.run());
        retry = ui.button("重试", false, view -> onRetry.run());
        browse = ui.button("浏览分类", false, view -> onBrowse.run());
        for (Button action : new Button[] { connect, retry, browse }) {
            LayoutParams params = new LayoutParams(WRAP, WRAP);
            params.topMargin = ui.dp(10);
            feedback.addView(action, params);
        }
        ui.add(this, feedback, 10);
    }

    private FrameLayout hero(String pack, boolean dark) {
        FrameLayout hero = new FrameLayout(ui.context);
        hero.setBackground(ui.shape(ui.colors.background, Color.TRANSPARENT, 14));
        hero.setClipToOutline(true);
        ThemeArtView artwork = new ThemeArtView(ui, pack, dark);
        hero.addView(artwork, new FrameLayout.LayoutParams(MATCH, MATCH));

        LinearLayout title = ui.column();
        TextView heading = ui.heading("推荐", shortFeed ? 25 : 38);
        heading.setTypeface(Typeface.create("serif", Typeface.BOLD));
        heading.setSingleLine(true);
        title.addView(heading, new LayoutParams(WRAP, WRAP));
        View accent = new View(ui.context);
        accent.setBackground(ui.shape(ui.colors.editorialAccent, Color.TRANSPARENT, 2));
        LayoutParams line = new LayoutParams(ui.dp(26), ui.dp(3));
        line.topMargin = ui.dp(4);
        title.addView(accent, line);
        FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.TOP | Gravity.LEFT);
        position.leftMargin = ui.dp(8);
        position.topMargin = ui.dp(shortFeed ? 2 : 10);
        hero.addView(title, position);
        title.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
                artwork.setTitleBounds(right, bottom));
        return hero;
    }

    static View sectionTitle(MobileUi ui, String title) {
        LinearLayout row = ui.row();
        View accent = new View(ui.context);
        accent.setBackground(ui.shape(ui.colors.editorialAccent, Color.TRANSPARENT, 2));
        row.addView(accent, new LayoutParams(ui.dp(3), ui.dp(16)));
        TextView text = ui.heading(title, 20);
        LayoutParams titleParams = new LayoutParams(WRAP, WRAP);
        titleParams.setMarginStart(ui.dp(9));
        row.addView(text, titleParams);
        View line = new View(ui.context);
        line.setBackgroundColor(ui.colors.border);
        LayoutParams lineParams = new LayoutParams(0, ui.dp(1), 1);
        lineParams.setMarginStart(ui.dp(11));
        row.addView(line, lineParams);
        return row;
    }

    void render(MobileModel model) {
        boolean connected = model.session != null;
        List<LanClient.Resource> recentItems = connected ? model.recentItems : Collections.emptyList();
        List<LanClient.Resource> items = connected ? model.homeRecommendations : Collections.emptyList();
        if (!paintedRecent.equals(recentItems)) {
            model.covers.clearVisible();
            covers.remove(recentCover);
            recentCover = null;
            recent.removeAllViews();
            if (!recentItems.isEmpty()) ui.add(recent, recentRow(recentItems.get(0)), 0);
            recent.setVisibility(recentItems.isEmpty() ? GONE : VISIBLE);
            paintedRecent = new ArrayList<>(recentItems);
        }
        if (!paintedResources.equals(items)) {
            model.covers.clearVisible();
            resources.removeAllViews();
            covers.clear();
            if (recentCover != null && recentCover.coverId != null) covers.add(recentCover);
            if (!items.isEmpty()) addResources(items);
            paintedResources = new ArrayList<>(items);
        }
        boolean error = connected && !model.homeError.isEmpty();
        String status = "";
        boolean loading = model.homeLoading || (!model.homeEnabled && model.library.loading);
        if (!connected) status = "连接电脑后即可查看推荐。";
        else if (loading && items.isEmpty()) status = "正在读取推荐…";
        else if (error) status = model.homeError;
        else if (!model.homeEnabled && !model.library.error.isEmpty()) status = model.library.error;
        else if (!model.homeEnabled) status = "当前电脑端未提供首页推荐。";
        else if ("disabled".equals(model.homeRecommendationsStatus)) status = "电脑端已关闭推荐。";
        else if ("unavailable".equals(model.homeRecommendationsStatus)) status = "电脑端暂时无法生成推荐。";
        else if (items.isEmpty()) status = "暂无推荐资源。";
        boolean retryable = error || (connected && !model.library.error.isEmpty() && !model.homeEnabled)
                || (connected && "unavailable".equals(model.homeRecommendationsStatus));
        ui.setStatus(message, status);
        message.setTextColor(retryable ? ui.colors.error : ui.colors.muted);
        feedback.setVisibility(status.isEmpty() ? GONE : VISIBLE);
        progress.setVisibility(connected && loading ? VISIBLE : GONE);
        connect.setVisibility(connected ? GONE : VISIBLE);
        retry.setVisibility(retryable && !loading ? VISIBLE : GONE);
        browse.setVisibility(connected && !loading && !retryable && items.isEmpty() ? VISIBLE : GONE);
    }

    private View recentRow(LanClient.Resource item) {
        LinearLayout row = actionRow("最近浏览，" + item.name + "，" + MobileModel.typeLabel(item.type), item);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(ui.dp(52));
        row.setPaddingRelative(ui.dp(10), ui.dp(4), ui.dp(9), ui.dp(4));
        row.setBackground(ui.actionBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 14));

        TextView label = ui.text("最近浏览", 13, ui.colors.editorialAccent);
        label.setTypeface(MEDIUM);
        label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(label, new LayoutParams(WRAP, WRAP));

        recentCover = cover(item, 14, 6);
        LayoutParams thumbnail = new LayoutParams(ui.dp(54), ui.dp(34));
        thumbnail.setMarginStart(ui.dp(10));
        row.addView(recentCover, thumbnail);

        LinearLayout title = ui.weightedColumn(row, 1, 12);
        title.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        TextView name = ui.text(item.name, 15, ui.colors.ink);
        name.setTypeface(MEDIUM);
        name.setSingleLine(true);
        name.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(title, name, 0);
        ui.add(title, ui.text(MobileModel.typeLabel(item.type), 12, ui.colors.muted), 0);
        row.addView(new IconView(ui.context, Icon.NEXT, ui.colors.muted, 17),
                new LayoutParams(ui.dp(25), ui.dp(24)));
        return row;
    }

    private void addResources(List<LanClient.Resource> items) {
        ui.add(resources, featured(items.get(0)), 0);
        for (int index = 1; index < items.size(); index += columns) {
            LinearLayout row = ui.row();
            row.setGravity(Gravity.TOP);
            for (int column = 0; column < columns; column++) {
                int position = index + column;
                View card = position < items.size() ? card(items.get(position), 112) : new View(ui.context);
                LayoutParams params = new LayoutParams(0, WRAP, 1);
                if (column > 0) params.setMarginStart(ui.dp(8));
                row.addView(card, params);
            }
            ui.add(resources, row, 8);
        }
    }

    private LinearLayout actionRow(String label, LanClient.Resource item) {
        LinearLayout row = new LinearLayout(ui.context) {
            @Override
            public CharSequence getAccessibilityClassName() {
                return Button.class.getName();
            }
        };
        row.setContentDescription(label);
        row.setFocusable(true);
        row.setOnClickListener(view -> onOpen.accept(item));
        return row;
    }

    private View featured(LanClient.Resource item) {
        String type = MobileModel.typeLabel(item.type);
        String duration = item.durationSeconds > 0
                && ("video".equals(item.type) || "audio".equals(item.type))
                ? " · " + DateUtils.formatElapsedTime(item.durationSeconds) : "";
        LinearLayout row = actionRow(item.name + "，" + type + duration, item);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(ui.shape(ui.colors.surface, Color.TRANSPARENT, 14));
        row.setForeground(ui.actionBackground(Color.TRANSPARENT, ui.colors.border, ui.colors.primary, 14));
        row.setClipToOutline(true);

        FrameLayout image = new AngledCover(ui);
        image.addView(cover(item, 30, 0), new FrameLayout.LayoutParams(MATCH, MATCH));
        row.addView(image, new LayoutParams(0, ui.dp(shortFeed ? 82 : 144), 3));

        LinearLayout titles = ui.column();
        titles.setPaddingRelative(ui.dp(5), ui.dp(8), ui.dp(10), ui.dp(8));
        titles.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        TextView headline = ui.heading(item.name, shortFeed ? 16 : 19);
        headline.setMaxLines(shortFeed ? 2 : 3);
        headline.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(titles, headline, 0);
        View accent = new View(ui.context);
        accent.setBackground(ui.shape(ui.colors.editorialAccent, Color.TRANSPARENT, 2));
        LayoutParams accentParams = new LayoutParams(ui.dp(19), ui.dp(2));
        accentParams.topMargin = ui.dp(shortFeed ? 3 : 5);
        titles.addView(accent, accentParams);
        ui.add(titles, ui.text(type + duration, 13, ui.colors.muted), 6);
        row.addView(titles, new LayoutParams(0, WRAP, 2));
        return row;
    }

    private ResourceViews.Cover cover(LanClient.Resource item, int glyph, int radius) {
        ResourceViews.Cover cover = new ResourceViews.Cover(ui, item, glyph, 0, false, radius);
        if (cover.coverId != null) covers.add(cover);
        return cover;
    }

    private ResourceViews.Card card(LanClient.Resource item, int maxCoverHeight) {
        ResourceViews.Card card = new ResourceViews.Card(ui, item, maxCoverHeight, () -> onOpen.accept(item));
        if (card.cover.coverId != null) covers.add(card.cover);
        return card;
    }

    void renderPreviews(CoverLoader loader) {
        if (!covers.isEmpty()) ResourceViews.loadVisible(loader, covers, visibleBounds);
    }

    private static final class AngledCover extends FrameLayout {
        private final Path crop = new Path();
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int depth;

        AngledCover(MobileUi ui) {
            super(ui.context);
            depth = ui.dp(25);
            edge.setColor(ui.colors.editorialAccent);
            edge.setStrokeWidth(ui.dp(2));
        }

        @Override
        protected void dispatchDraw(Canvas canvas) {
            int width = getWidth();
            int height = getHeight();
            int slope = Math.min(depth, width / 4);
            boolean rtl = getLayoutDirection() == LAYOUT_DIRECTION_RTL;
            int outer = rtl ? width : 0;
            int top = rtl ? 0 : width;
            int bottom = rtl ? slope : width - slope;
            crop.reset();
            crop.moveTo(outer, 0);
            crop.lineTo(top, 0);
            crop.lineTo(bottom, height);
            crop.lineTo(outer, height);
            crop.close();
            canvas.save();
            canvas.clipPath(crop);
            super.dispatchDraw(canvas);
            canvas.restore();
            canvas.drawLine(top, 0, bottom, height, edge);
        }
    }
}
