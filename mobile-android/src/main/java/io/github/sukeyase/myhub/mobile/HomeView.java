package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.content.res.Configuration;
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
import java.util.Comparator;
import java.util.List;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class HomeView extends LinearLayout {
    private final MobileUi ui;
    private final Consumer<LanClient.Resource> onOpen;
    private final Consumer<LocalPlaybackHistory.Record> onOpenLocalPlayback;
    private final Consumer<LanClient.Resource> onOpenSharedPlayback;
    private final LinearLayout playbackRecent;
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
    private final View playbackHeading;
    private final View recommendationHeading;
    private final List<ResourceViews.Cover> covers = new ArrayList<>();
    private final Rect visibleBounds = new Rect();
    private ResourceViews.Cover recentCover;
    private final List<ResourceViews.Cover> playbackCovers = new ArrayList<>();
    private List<LanClient.Resource> paintedRecent = Collections.emptyList();
    private List<LanClient.Resource> paintedResources = Collections.emptyList();
    private List<String> paintedPlayback = Collections.emptyList();

    HomeView(MobileUi ui, String pack, boolean dark, boolean shortFeed, int columns,
            Consumer<LanClient.Resource> onOpen,
            Consumer<LocalPlaybackHistory.Record> onOpenLocalPlayback,
            Consumer<LanClient.Resource> onOpenSharedPlayback,
            Runnable onConnect, Runnable onRetry, Runnable onBrowse) {
        super(ui.context);
        this.ui = ui;
        this.onOpen = onOpen;
        this.onOpenLocalPlayback = onOpenLocalPlayback;
        this.onOpenSharedPlayback = onOpenSharedPlayback;
        this.columns = Math.max(2, columns);
        this.shortFeed = shortFeed;
        setOrientation(VERTICAL);
        addView(hero(pack, dark), new LayoutParams(MATCH, ui.dp(shortFeed ? 58 : 184)));

        playbackHeading = sectionTitle(ui, "最近播放");
        ui.add(this, playbackHeading, shortFeed ? 7 : 14);
        playbackRecent = ui.column();
        ui.add(this, playbackRecent, 4);

        recent = ui.column();
        recent.setVisibility(GONE);
        ui.add(this, recent, 10);

        recommendationHeading = sectionTitle(ui, "为你推荐");
        ui.add(this, recommendationHeading, shortFeed ? 8 : 20);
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
        boolean landscape = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        ThemeArtView artwork = new ThemeArtView(ui, pack, dark,
                landscape ? RoleSceneCrop.Frame.LANDSCAPE : RoleSceneCrop.Frame.PORTRAIT);
        hero.addView(artwork, new FrameLayout.LayoutParams(MATCH, MATCH));

        LinearLayout title = ui.column();
        TextView heading = ui.heading("推荐", shortFeed ? 25 : 38);
        heading.setTypeface(Typeface.create("serif", Typeface.BOLD));
        heading.setSingleLine(true);
        title.addView(heading, new LayoutParams(WRAP, WRAP));
        if (!shortFeed) {
            LayoutParams mark = new LayoutParams(ui.dp(24), ui.dp(24));
            mark.topMargin = ui.dp(8);
            title.addView(ui.roleMark(22), mark);
        }
        FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER_VERTICAL | Gravity.LEFT);
        position.leftMargin = ui.dp(14);
        hero.addView(title, position);
        title.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
                artwork.setTitleRight(right));
        return hero;
    }

    static View sectionTitle(MobileUi ui, String title) {
        LinearLayout row = ui.row();
        row.addView(ui.roleMark(15), new LayoutParams(ui.dp(16), ui.dp(16)));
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
        List<PlaybackItem> playbackItems = playbackItems(model);
        boolean showPlayback = connected && (!shortFeed || !playbackItems.isEmpty()
                || !model.playbackSyncError.isEmpty());
        playbackHeading.setVisibility(showPlayback ? VISIBLE : GONE);
        playbackRecent.setVisibility(showPlayback ? VISIBLE : GONE);
        recommendationHeading.setVisibility(connected && (!shortFeed || !items.isEmpty()) ? VISIBLE : GONE);
        resources.setVisibility(connected && !items.isEmpty() ? VISIBLE : GONE);
        List<String> playbackKey = playbackKey(playbackItems);
        playbackKey.add("state:" + connected + ":" + model.playbackHistoryLoading + ":"
                + model.playbackSyncError);
        if (!paintedPlayback.equals(playbackKey)) {
            model.covers.clearVisible();
            covers.removeAll(playbackCovers);
            playbackCovers.clear();
            playbackRecent.removeAllViews();
            if (!playbackItems.isEmpty()) {
                for (PlaybackItem item : playbackItems) {
                    View row = playbackRow(item);
                    playbackRecent.addView(row);
                    if (item.shared != null && row.getTag() instanceof ResourceViews.Cover) {
                        playbackCovers.add((ResourceViews.Cover) row.getTag());
                    }
                }
                if (!model.playbackSyncError.isEmpty()) {
                    ui.add(playbackRecent, ui.text(model.playbackSyncError, 12, ui.colors.error), 3);
                }
            } else {
                String empty = !connected ? "连接电脑后，最近播放记录会显示在这里。"
                        : !model.playbackSyncError.isEmpty() ? model.playbackSyncError
                        : model.playbackHistoryLoading ? "正在读取电脑播放记录…"
                        : "播放音频或视频后，记录会显示在这里。";
                ui.add(playbackRecent, ui.text(empty, 13, ui.colors.muted), 0);
            }
            paintedPlayback = playbackKey;
        }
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
            covers.addAll(playbackCovers);
            paintedResources = new ArrayList<>(items);
        }
        boolean error = connected && !model.homeError.isEmpty();
        String status = "";
        boolean loading = model.homeLoading || (!model.homeEnabled && model.library.loading);
        if (!connected) status = "连接电脑以浏览资源。";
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

    private View playbackRow(PlaybackItem item) {
        LinearLayout row = new LinearLayout(ui.context) {
            @Override
            public CharSequence getAccessibilityClassName() {
                return Button.class.getName();
            }
        };
        row.setFocusable(true);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(ui.dp(56));
        row.setPaddingRelative(ui.dp(9), ui.dp(4), ui.dp(7), ui.dp(4));
        row.setBackground(ui.actionBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 12));
        if (item.local != null) {
            IconView tile = new IconView(ui.context, Icon.forResourceType(item.local.type),
                    ui.colors.editorialAccent, 20);
            tile.setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 8));
            row.addView(tile, new LayoutParams(ui.dp(44), ui.dp(42)));
        } else {
            ResourceViews.Cover cover = cover(item.shared.resource, 19, 8);
            row.addView(cover, new LayoutParams(ui.dp(44), ui.dp(42)));
            row.setTag(cover);
        }
        LinearLayout labels = ui.weightedColumn(row, 1, 9);
        labels.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        TextView title = ui.text(item.title, 15, ui.colors.ink);
        title.setTypeface(MEDIUM);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(labels, title, 0);
        TextView metadata = ui.text(item.scope + " · " + item.progressLabel, 12, ui.colors.muted);
        metadata.setSingleLine(true);
        metadata.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(labels, metadata, 0);
        row.addView(new IconView(ui.context, Icon.NEXT, ui.colors.muted, 16),
                new LayoutParams(ui.dp(24), ui.dp(24)));
        row.setContentDescription(item.title + "，" + item.scope + "，" + item.progressLabel);
        row.setOnClickListener(view -> {
            if (item.local != null) onOpenLocalPlayback.accept(item.local);
            else onOpenSharedPlayback.accept(item.shared.resource);
        });
        LayoutParams params = new LayoutParams(MATCH, WRAP);
        params.bottomMargin = ui.dp(5);
        row.setLayoutParams(params);
        return row;
    }

    private List<PlaybackItem> playbackItems(MobileModel model) {
        List<PlaybackItem> items = new ArrayList<>();
        if (model.isPlaybackSyncMode()) {
            if (model.session != null) {
                for (LanClient.PlaybackRecent recent : model.sharedPlaybackItems) {
                    items.add(new PlaybackItem(recent));
                }
            }
        } else {
            for (LocalPlaybackHistory.Record record : model.localPlaybackItems()) {
                items.add(new PlaybackItem(record));
            }
        }
        items.sort(Comparator.comparingLong((PlaybackItem item) -> item.updatedAtMs).reversed());
        if (items.size() > 6) items = new ArrayList<>(items.subList(0, 6));
        return items;
    }

    private static List<String> playbackKey(List<PlaybackItem> items) {
        List<String> key = new ArrayList<>(items.size());
        for (PlaybackItem item : items) {
            String identity = item.local != null
                    ? "local:" + item.local.libraryId + ":" + item.local.playbackId
                    : "sync:" + item.shared.resource.resourceId;
            key.add(identity + ":" + item.title + ":" + item.positionMs + ":" + item.durationMs
                    + ":" + item.completed + ":" + item.updatedAtMs);
        }
        return key;
    }

    private static final class PlaybackItem {
        final LocalPlaybackHistory.Record local;
        final LanClient.PlaybackRecent shared;
        final String title;
        final String scope;
        final long positionMs;
        final long durationMs;
        final long updatedAtMs;
        final boolean completed;
        final String progressLabel;

        PlaybackItem(LocalPlaybackHistory.Record local) {
            this.local = local;
            shared = null;
            title = local.title;
            scope = "仅本机";
            positionMs = local.positionMs;
            durationMs = local.durationMs;
            updatedAtMs = local.updatedAtMs;
            completed = local.completed;
            progressLabel = progressLabel(local.type, positionMs, durationMs, completed);
        }

        PlaybackItem(LanClient.PlaybackRecent shared) {
            local = null;
            this.shared = shared;
            title = shared.resource.name;
            scope = "与电脑同步";
            positionMs = shared.progress.positionMs;
            durationMs = shared.progress.durationMs;
            updatedAtMs = shared.progress.updatedAtMs;
            completed = shared.progress.completed;
            progressLabel = progressLabel(shared.resource.type, positionMs, durationMs, completed);
        }

        private static String progressLabel(String type, long positionMs, long durationMs, boolean completed) {
            if (completed) return "已看完";
            String action = "audio".equals(type) ? "已听 " : "已看 ";
            String position = MediaPlaybackView.formatTime((int) Math.min(Integer.MAX_VALUE, positionMs));
            if (durationMs <= 0) return action + position;
            String duration = MediaPlaybackView.formatTime((int) Math.min(Integer.MAX_VALUE, durationMs));
            return action + position + " / " + duration;
        }
    }

    private void addResources(List<LanClient.Resource> items) {
        if (shortFeed) {
            for (LanClient.Resource item : items) {
                ResourceViews.Card row = new ResourceViews.Card(ui, item, 48, true, () -> onOpen.accept(item));
                if (row.cover.coverId != null) covers.add(row.cover);
                ui.add(resources, row, resources.getChildCount() == 0 ? 0 : 6);
            }
            return;
        }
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
        TextView headline = ui.text(item.name, 15, ui.colors.ink);
        headline.setTypeface(MEDIUM);
        headline.setMaxLines(shortFeed ? 2 : 3);
        headline.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(titles, headline, 0);
        View accent = new View(ui.context);
        accent.setBackground(ui.shape(ui.colors.editorialAccent, Color.TRANSPARENT, 2));
        LayoutParams accentParams = new LayoutParams(ui.dp(19), ui.dp(2));
        accentParams.topMargin = ui.dp(shortFeed ? 3 : 5);
        titles.addView(accent, accentParams);
        ui.add(titles, ui.text(type + duration, 12, ui.colors.muted), 6);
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
