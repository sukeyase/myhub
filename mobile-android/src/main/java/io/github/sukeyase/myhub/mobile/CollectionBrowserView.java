package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Rect;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

/** Renders the desktop's logical folders and resource groups using opaque collection handles. */
final class CollectionBrowserView extends LinearLayout {
    interface Listener {
        void onBack();
        void onBreadcrumb(int index);
        void onOpenCollection(Entry entry);
        void onOpenResource(Entry entry);
        void onFilter(String value);
        void onPage(int page);
    }

    static final class Counts {
        final Integer folders;
        final Integer resources;
        final Integer members;
        final Map<String, Integer> roles;
        final Integer still;
        final Integer gif;
        final Integer video;

        Counts(Integer folders, Integer resources, Integer members) {
            this(folders, resources, members, null);
        }

        Counts(Integer folders, Integer resources, Integer members, Map<String, Integer> roles) {
            this(folders, resources, members, roles, null, null, null);
        }

        Counts(Integer folders, Integer resources, Integer members, Map<String, Integer> roles,
               Integer still, Integer gif, Integer video) {
            this.still = nonNegative(still);
            this.gif = nonNegative(gif);
            this.video = nonNegative(video);
            this.folders = nonNegative(folders);
            this.resources = nonNegative(resources);
            this.members = nonNegative(members);
            Map<String, Integer> safeRoles = new LinkedHashMap<>();
            if (roles != null) {
                for (Map.Entry<String, Integer> role : roles.entrySet()) {
                    String key = role.getKey() == null ? "" : role.getKey().trim();
                    Integer value = nonNegative(role.getValue());
                    if (!key.isEmpty() && value != null) safeRoles.put(key, value);
                }
            }
            this.roles = Collections.unmodifiableMap(safeRoles);
        }

        private static Integer nonNegative(Integer value) {
            return value == null || value < 0 ? null : value;
        }
    }

    static final class Entry {
        final String kind;
        final String title;
        final String pageId;
        final String collectionId;
        final String coverId;
        final Counts counts;
        final LanClient.Resource resource;
        final String role;
        final String status;
        final String type;
        final Integer sortOrder;
        final String creatorName;
        final String readerKind;

        Entry(String kind, String title, String pageId, String collectionId, String coverId,
              Counts counts, LanClient.Resource resource, String role, Integer sortOrder) {
            this(kind, title, pageId, collectionId, coverId, counts, resource, role,
                    resource == null ? "missing" : "ready",
                    resource == null ? "" : resource.type, sortOrder);
        }

        Entry(String kind, String title, String pageId, String collectionId, String coverId,
              Counts counts, LanClient.Resource resource, String role, String status, String type,
              Integer sortOrder) {
            this(kind, title, pageId, collectionId, coverId, counts, resource, role, status, type,
                    sortOrder, "", "");
        }

        Entry(String kind, String title, String pageId, String collectionId, String coverId,
              Counts counts, LanClient.Resource resource, String role, String status, String type,
              Integer sortOrder, String creatorName, String readerKind) {
            this.creatorName = safe(creatorName);
            this.readerKind = safe(readerKind);
            this.kind = safe(kind);
            this.title = safe(title);
            this.pageId = safe(pageId);
            this.collectionId = safe(collectionId);
            this.coverId = safe(coverId);
            this.counts = counts == null ? new Counts(null, null, null) : counts;
            this.resource = resource;
            this.role = safe(role).trim();
            this.status = safe(status);
            this.type = safe(type);
            this.sortOrder = sortOrder;
        }

        boolean isCollection() {
            return "folder".equals(kind) || "group".equals(kind);
        }
    }

    static final class PageData {
        final String title;
        final String kind;
        final String collectionId;
        final String parentId;
        final Counts counts;
        final int total;
        final int number;
        final int pageSize;
        final List<String> breadcrumbTitles;
        final List<Entry> items;

        PageData(String title, String kind, String collectionId, String parentId, Counts counts,
                 int total, int number, int pageSize, List<String> breadcrumbTitles, List<Entry> items) {
            this.title = safe(title);
            this.kind = safe(kind);
            this.collectionId = safe(collectionId);
            this.parentId = safe(parentId);
            this.counts = counts == null ? new Counts(null, null, null) : counts;
            this.total = Math.max(0, total);
            this.number = Math.max(1, number);
            this.pageSize = Math.max(1, pageSize);
            this.breadcrumbTitles = Collections.unmodifiableList(
                    new ArrayList<>(breadcrumbTitles == null ? Collections.emptyList() : breadcrumbTitles));
            this.items = Collections.unmodifiableList(
                    new ArrayList<>(items == null ? Collections.emptyList() : items));
        }

        int pageCount() {
            return Math.max(1, total / pageSize + (total % pageSize == 0 ? 0 : 1));
        }
    }

    private final MobileUi ui;
    private final Listener listener;
    private final int columns;
    private final LinearLayout breadcrumbStrip;
    private final LinearLayout breadcrumbItems;
    private final Button back;
    private final TextView heading;
    private final TextView summary;
    private final HorizontalScrollView filterScroll;
    private final LinearLayout filterButtons;
    private Map<String, String> paintedFilters;
    private String paintedFilter;
    private final LinearLayout feedback;
    private final ProgressBar progress;
    private final TextView status;
    private final Button retry;
    private final LinearLayout entries;
    private final LinearLayout pager;
    private final Button previous;
    private final TextView pageIndicator;
    private final Button next;
    private final List<ResourceViews.Cover> covers = new ArrayList<>();
    private final Rect visibleBounds = new Rect();
    private PageData paintedPage;
    private int paintedColumns;

    CollectionBrowserView(MobileUi ui, int columns, Listener listener) {
        super(ui.context);
        this.ui = ui;
        this.listener = listener;
        int configuredColumns = Math.max(1, Math.min(columns, 4));
        float fontScale = getResources().getConfiguration().fontScale;
        if (fontScale >= 1.6f) configuredColumns = 1;
        else if (fontScale >= 1.3f) configuredColumns = Math.min(configuredColumns, 2);
        this.columns = configuredColumns;
        setOrientation(VERTICAL);

        breadcrumbStrip = ui.row();
        back = ui.button("返回", false, view -> listener.onBack());
        ui.leadingIcon(back, Icon.BACK, 17, 5);
        back.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        back.setVisibility(GONE);
        breadcrumbStrip.addView(back, new LayoutParams(WRAP, WRAP));
        HorizontalScrollView breadcrumbScroll = new HorizontalScrollView(ui.context);
        breadcrumbScroll.setHorizontalScrollBarEnabled(false);
        breadcrumbItems = ui.row();
        breadcrumbScroll.addView(breadcrumbItems, new HorizontalScrollView.LayoutParams(WRAP, WRAP));
        LayoutParams breadcrumbParams = new LayoutParams(0, WRAP, 1);
        breadcrumbParams.setMarginStart(ui.dp(5));
        breadcrumbStrip.addView(breadcrumbScroll, breadcrumbParams);
        ui.add(this, breadcrumbStrip, 0);

        heading = ui.heading("文件夹与资源组", 21);
        heading.setMaxLines(2);
        heading.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(this, heading, 12);
        summary = ui.text("", 13, ui.colors.muted);
        summary.setPaddingRelative(ui.dp(2), 0, ui.dp(2), 0);
        ui.add(this, summary, 3);

        filterScroll = new HorizontalScrollView(ui.context);
        filterScroll.setHorizontalScrollBarEnabled(false);
        filterButtons = ui.row();
        filterScroll.addView(filterButtons, new HorizontalScrollView.LayoutParams(WRAP, WRAP));
        filterScroll.setVisibility(GONE);
        ui.add(this, filterScroll, 8);

        feedback = ui.card(14);
        LinearLayout feedbackRow = ui.row();
        progress = new ProgressBar(ui.context, null, android.R.attr.progressBarStyleSmall);
        progress.setIndeterminateTintList(ColorStateList.valueOf(ui.colors.accentText));
        progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LayoutParams progressParams = new LayoutParams(ui.dp(20), ui.dp(20));
        progressParams.setMarginEnd(ui.dp(9));
        feedbackRow.addView(progress, progressParams);
        status = ui.liveText();
        feedbackRow.addView(status, new LayoutParams(0, WRAP, 1));
        ui.add(feedback, feedbackRow, 0);
        retry = ui.button("重试", false, view -> retryListener.run());
        LayoutParams retryParams = new LayoutParams(WRAP, WRAP);
        retryParams.topMargin = ui.dp(10);
        feedback.addView(retry, retryParams);
        ui.add(this, feedback, 12);

        entries = ui.column();
        ui.add(this, entries, 10);

        pager = ui.row();
        pager.setGravity(Gravity.CENTER);
        previous = ui.button("上一页", false, view -> listener.onPage(activePage - 1));
        pageIndicator = ui.text("", 13, ui.colors.muted);
        pageIndicator.setGravity(Gravity.CENTER);
        next = ui.button("下一页", false, view -> listener.onPage(activePage + 1));
        pager.addView(previous, new LayoutParams(WRAP, WRAP));
        LayoutParams indicatorParams = new LayoutParams(WRAP, WRAP);
        indicatorParams.setMarginStart(ui.dp(12));
        indicatorParams.setMarginEnd(ui.dp(12));
        pager.addView(pageIndicator, indicatorParams);
        pager.addView(next, new LayoutParams(WRAP, WRAP));
        ui.add(this, pager, 14);
        activePage = 1;
    }

    private int activePage = 1;
    private Runnable retryListener = () -> { };

    void render(PageData page, boolean loading, String error, Runnable onRetry) {
        retryListener = onRetry == null ? () -> { } : onRetry;
        boolean pageChanged = page != paintedPage || columns != paintedColumns;
        paintedPage = page;
        paintedColumns = columns;

        renderBreadcrumbs(page);
        String title = page == null || page.title.isEmpty() ? defaultTitle(page) : page.title;
        if (!title.contentEquals(heading.getText())) heading.setText(title);
        activePage = page == null ? 1 : page.number;
        int pages = page == null ? 1 : page.pageCount();
        boolean canPage = page != null && page.total > page.pageSize;
        pager.setVisibility(canPage ? VISIBLE : GONE);
        previous.setEnabled(!loading && activePage > 1);
        next.setEnabled(!loading && activePage < pages);
        pageIndicator.setText(activePage + " / " + pages);

        String countSummary = page == null ? "" : countSummary(page);
        String totalSummary = page == null ? "" : "共 " + page.total + " 项";
        String combinedSummary = CollectionDisplayText.combineSummary(totalSummary, countSummary);
        if (!combinedSummary.contentEquals(summary.getText())) summary.setText(combinedSummary);
        summary.setVisibility(combinedSummary.isEmpty() ? GONE : VISIBLE);

        boolean hasItems = page != null && !page.items.isEmpty();
        String message = "";
        if (loading) message = isRoot(page) ? "正在读取文件夹和资源组…" : "正在读取内容…";
        else if (error != null && !error.isEmpty()) message = error;
        else if (!loading && !hasItems) message = emptyMessage(page);
        ui.setStatus(status, message);
        status.setTextColor(error != null && !error.isEmpty() ? ui.colors.error : ui.colors.muted);
        feedback.setVisibility(message.isEmpty() ? GONE : VISIBLE);
        progress.setVisibility(loading ? VISIBLE : GONE);
        retry.setVisibility(error != null && !error.isEmpty() && !loading ? VISIBLE : GONE);
        retry.setEnabled(!loading);

        if (pageChanged) renderItems(page);
    }

    void renderFilters(Map<String, String> filters, String selected, boolean busy) {
        if (!filters.equals(paintedFilters) || !selected.equals(paintedFilter)) {
            paintedFilters = new LinkedHashMap<>(filters);
            paintedFilter = selected;
            filterButtons.removeAllViews();
            for (Map.Entry<String, String> filter : filters.entrySet()) {
                String value = filter.getKey();
                boolean active = value.equals(selected);
                Button chip = ui.button(filter.getValue(), active, view -> listener.onFilter(value));
                chip.setSelected(active);
                chip.setSingleLine(true);
                chip.setMaxWidth(ui.dp(240));
                chip.setEllipsize(TextUtils.TruncateAt.END);
                LayoutParams params = new LayoutParams(WRAP, WRAP);
                params.setMarginEnd(ui.dp(6));
                filterButtons.addView(chip, params);
            }
        }
        filterScroll.setVisibility(filters.isEmpty() ? GONE : VISIBLE);
        for (int index = 0; index < filterButtons.getChildCount(); index++) {
            filterButtons.getChildAt(index).setEnabled(!busy);
        }
    }

    private void renderBreadcrumbs(PageData page) {
        List<String> titles = page == null ? Collections.emptyList() : page.breadcrumbTitles;
        boolean canBack = page != null && !titles.isEmpty();
        back.setVisibility(canBack ? VISIBLE : GONE);
        breadcrumbItems.removeAllViews();
        for (int index = 0; index < titles.size(); index++) {
            if (index > 0) {
                TextView separator = ui.text("›", 15, ui.colors.muted);
                separator.setGravity(Gravity.CENTER);
                breadcrumbItems.addView(separator, new LayoutParams(ui.dp(18), WRAP));
            }
            final int crumbIndex = index;
            Button crumb = ui.button(titles.get(index), false,
                    view -> listener.onBreadcrumb(crumbIndex));
            crumb.setTextSize(13);
            crumb.setSingleLine(true);
            crumb.setEllipsize(TextUtils.TruncateAt.END);
            crumb.setMinHeight(ui.dp(40));
            crumb.setMinimumHeight(ui.dp(40));
            crumb.setPaddingRelative(ui.dp(7), ui.dp(4), ui.dp(7), ui.dp(4));
            crumb.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT,
                    ui.colors.primary, 10));
            crumb.setEnabled(index < titles.size() - 1);
            if (index == titles.size() - 1) crumb.setTextColor(ui.colors.ink);
            breadcrumbItems.addView(crumb, new LayoutParams(WRAP, WRAP));
        }
        breadcrumbStrip.setVisibility(titles.isEmpty() ? GONE : VISIBLE);
    }

    private void renderItems(PageData page) {
        entries.removeAllViews();
        covers.clear();
        if (page == null || page.items.isEmpty()) return;
        List<Entry> items = new ArrayList<>(page.items);
        if ("group".equals(page.kind)) {
            Collections.sort(items, Comparator.comparing(
                    (Entry item) -> item.sortOrder == null ? Integer.MAX_VALUE : item.sortOrder));
        }
        for (int start = 0; start < items.size(); start += columns) {
            LinearLayout row = ui.row();
            row.setGravity(Gravity.TOP);
            for (int column = 0; column < columns; column++) {
                int index = start + column;
                LayoutParams params = new LayoutParams(0, WRAP, 1);
                if (column > 0) params.setMarginStart(ui.dp(8));
                if (index >= items.size()) {
                    row.addView(new View(ui.context), params);
                    continue;
                }
                Entry item = items.get(index);
                LinearLayout cell = ui.column();
                View card = item.isCollection() ? collectionCard(item) : resourceCard(item);
                if (card == null) {
                    row.addView(new View(ui.context), params);
                    continue;
                }
                ui.add(cell, card, 0);
                String roleLabel = "resource".equals(item.kind)
                        ? CollectionDisplayText.roleLabel(item.role) : "";
                if (!roleLabel.isEmpty()) {
                    TextView role = ui.text(roleLabel, 12, ui.colors.muted);
                    role.setMaxLines(2);
                    role.setEllipsize(TextUtils.TruncateAt.END);
                    role.setPaddingRelative(ui.dp(3), ui.dp(5), ui.dp(3), 0);
                    ui.add(cell, role, 0);
                }
                row.addView(cell, params);
            }
            ui.add(entries, row, start == 0 ? 0 : 8);
        }
    }

    private View collectionCard(Entry item) {
        if (item.collectionId.isEmpty()) return null;
        boolean folder = "folder".equals(item.kind);
        String title = item.title.trim();
        if (title.isEmpty()) title = folder ? "未命名文件夹" : "未命名资源组";
        String typeLabel = folder ? "文件夹" : "资源组";
        String accessible = title + "，" + typeLabel;
        String counts = countDescription(item.counts);
        LinearLayout card = new LinearLayout(ui.context);
        boolean inline = columns == 1;
        card.setOrientation(inline ? HORIZONTAL : VERTICAL);
        if (inline) card.setGravity(Gravity.CENTER_VERTICAL);
        card.setFocusable(true);
        card.setContentDescription(accessible + (counts.isEmpty() ? "" : " · " + counts));
        card.setBackground(ui.shape(ui.colors.surface, Color.TRANSPARENT, 12));
        card.setForeground(ui.actionBackground(Color.TRANSPARENT, ui.colors.border, ui.colors.primary, 12));
        card.setClipToOutline(true);
        card.setOnClickListener(view -> listener.onOpenCollection(item));

        Icon glyph = folder ? Icon.FOLDER : Icon.LIBRARY;
        ResourceViews.Cover cover = new ResourceViews.Cover(ui, item.coverId, glyph,
                25, inline ? 80 : 110, false, 0);
        covers.add(cover);
        if (inline) {
            card.addView(cover, new LayoutParams(ui.dp(120), WRAP));
        } else {
            card.addView(cover, new LayoutParams(MATCH, WRAP));
        }

        LinearLayout info = ui.column();
        info.setPaddingRelative(ui.dp(9), ui.dp(7), ui.dp(9), ui.dp(8));
        TextView name = ui.text(title, 15, ui.colors.ink);
        name.setTypeface(MEDIUM);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(info, name, 0);
        TextView label = ui.text(typeLabel, 12, ui.colors.muted);
        ui.add(info, label, 3);
        if (!item.creatorName.isEmpty()) {
            TextView creator = ui.text(item.creatorName, 12, ui.colors.muted);
            creator.setSingleLine(true);
            creator.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, creator, 3);
        }
        if (!counts.isEmpty()) {
            TextView count = ui.text(counts, 12, ui.colors.muted);
            count.setMaxLines(2);
            count.setEllipsize(TextUtils.TruncateAt.END);
            ui.add(info, count, 3);
        }
        if (inline) card.addView(info, new LayoutParams(0, WRAP, 1));
        else ui.add(card, info, 0);
        return card;
    }

    private View resourceCard(Entry item) {
        if (!"resource".equals(item.kind)) return null;
        if (item.resource != null && (item.status.isEmpty() || "ready".equals(item.status))) {
            ResourceViews.Card card = new ResourceViews.Card(ui, item.resource, columns == 1 ? 82 : 110,
                    columns == 1, () -> listener.onOpenResource(item));
            if (card.cover.coverId != null) covers.add(card.cover);
            return card;
        }
        return missingResourceCard(item);
    }

    private View missingResourceCard(Entry item) {
        LinearLayout card = new LinearLayout(ui.context);
        boolean inline = columns == 1;
        card.setOrientation(inline ? HORIZONTAL : VERTICAL);
        if (inline) card.setGravity(Gravity.CENTER_VERTICAL);
        card.setFocusable(false);
        card.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 12));
        String title = item.title.trim();
        if (title.isEmpty()) title = "资源暂不可用";

        ResourceViews.Cover cover = new ResourceViews.Cover(ui, item.coverId,
                Icon.forResourceType(item.type), 25, inline ? 80 : 110, false, 0);
        covers.add(cover);
        if (inline) card.addView(cover, new LayoutParams(ui.dp(120), WRAP));
        else card.addView(cover, new LayoutParams(MATCH, WRAP));

        LinearLayout info = ui.column();
        info.setPaddingRelative(ui.dp(9), ui.dp(7), ui.dp(9), ui.dp(8));
        TextView name = ui.text(title, 15, ui.colors.ink);
        name.setTypeface(MEDIUM);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(info, name, 0);
        TextView unavailable = ui.text("资源暂不可用", 12, ui.colors.error);
        ui.add(info, unavailable, 3);
        if (inline) card.addView(info, new LayoutParams(0, WRAP, 1));
        else ui.add(card, info, 0);
        card.setContentDescription(title + "，资源暂不可用");
        return card;
    }

    void renderPreviews(CoverLoader loader) {
        if (!covers.isEmpty()) ResourceViews.loadVisible(loader, covers, visibleBounds);
    }

    private static boolean isRoot(PageData page) {
        return page == null || page.kind.isEmpty();
    }

    private static String defaultTitle(PageData page) {
        if (page == null || page.kind.isEmpty()) return "文件夹与资源组";
        if ("group".equals(page.kind)) return "未命名资源组";
        if ("folder".equals(page.kind)) return "未命名文件夹";
        return "文件夹与资源组";
    }

    private String emptyMessage(PageData page) {
        if (page == null || page.kind.isEmpty()) return "暂无文件夹或资源组。";
        if ("group".equals(page.kind)) return "这个资源组暂无成员。";
        return "这个文件夹为空。";
    }

    private static String countSummary(PageData page) {
        return countDescription(page.counts);
    }

    private static String countDescription(Counts counts) {
        if (counts == null) return "";
        List<String> parts = new ArrayList<>(3);
        addCount(parts, counts.folders, "个文件夹");
        addCount(parts, counts.resources, "项资源");
        addCount(parts, counts.members, "位成员");
        addCount(parts, counts.still, "项静态图");
        addCount(parts, counts.gif, "个 GIF");
        addCount(parts, counts.video, "个视频");
        return TextUtils.join(" · ", parts);
    }

    private static void addCount(List<String> parts, Integer value, String label) {
        if (value != null) parts.add(value + " " + label);
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }
}
