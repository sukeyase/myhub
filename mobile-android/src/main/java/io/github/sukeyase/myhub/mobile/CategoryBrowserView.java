package io.github.sukeyase.myhub.mobile;

import android.content.res.Configuration;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.text.StaticLayout;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;

final class CategoryBrowserView extends LinearLayout {
    private static final int TILE_GAP_DP = 8;
    private static final int COLLECTION_ACTION_DP = 48;
    private static final int COLLECTION_ACTION_GAP_DP = 5;

    private final MobileUi ui;
    private final Button collections;
    private final LinearLayout custom;
    private final Consumer<LanClient.Category> onCategory;
    private final Consumer<LanClient.Category> onCategoryCollections;
    private final int columns;
    private List<LanClient.Category> painted = Collections.emptyList();
    private boolean folderBrowseEnabled;
    private boolean mediaGroupsEnabled;

    CategoryBrowserView(MobileUi ui, int columns, IntConsumer onType,
                        Consumer<LanClient.Category> onCategory, Runnable onCollections,
                        Consumer<LanClient.Category> onCategoryCollections) {
        super(ui.context);
        this.ui = ui;
        this.columns = Math.max(1, Math.min(columns, 3));
        this.onCategory = onCategory;
        this.onCategoryCollections = onCategoryCollections;
        setOrientation(VERTICAL);
        ui.add(this, button("全部资源", Icon.LIBRARY, () -> onType.accept(0)), 0);

        collections = button("文件夹与资源组", Icon.FOLDER, onCollections);
        collections.setVisibility(GONE);
        ui.add(this, collections, 9);

        custom = ui.column();
        custom.setVisibility(GONE);
        ui.add(this, custom, 18);

        ui.add(this, HomeView.sectionTitle(ui, "按类型浏览"), 18);
        LinearLayout types = ui.column();
        for (int index = 1; index < MobileModel.TYPES.length; index++) {
            int type = index;
            String resourceType = MobileModel.TYPES[index];
            Button tile = button(MobileModel.TYPE_LABELS[index],
                    Icon.forResourceType(resourceType), () -> onType.accept(type));
            Drawable art = RoleCategoryArt.drawable(ui, resourceType);
            if (art != null) {
                tile.setCompoundDrawableTintList(null);
                tile.setCompoundDrawablesRelative(art, null, null, null);
                tile.setCompoundDrawablePadding(ui.dp(6));
            }
            addTile(types, index - 1, this.columns, tile);
        }
        ui.add(this, types, 10);
    }

    void render(List<LanClient.Category> categories, boolean folderBrowseEnabled,
                boolean mediaGroupsEnabled) {
        boolean capabilityChanged = this.folderBrowseEnabled != folderBrowseEnabled
                || this.mediaGroupsEnabled != mediaGroupsEnabled;
        this.folderBrowseEnabled = folderBrowseEnabled;
        this.mediaGroupsEnabled = mediaGroupsEnabled;
        boolean showCollections = folderBrowseEnabled || mediaGroupsEnabled;
        collections.setVisibility(showCollections ? VISIBLE : GONE);
        String collectionLabel = collectionLabel(folderBrowseEnabled, mediaGroupsEnabled);
        collections.setText(collectionLabel);
        collections.setContentDescription("浏览" + collectionLabel);
        if (painted.equals(categories) && !capabilityChanged) return;
        painted = new ArrayList<>(categories);
        custom.removeAllViews();
        custom.setVisibility(categories.isEmpty() ? GONE : VISIBLE);
        if (categories.isEmpty()) return;
        ui.add(custom, HomeView.sectionTitle(ui, "电脑上的分类"), 0);
        LinearLayout tiles = ui.column();
        FolderTileGrid folderTiles = showCollections ? new FolderTileGrid() : null;
        for (int index = 0; index < categories.size(); index++) {
            LanClient.Category category = categories.get(index);
            Icon icon = "system".equals(category.kind) && !category.type.isEmpty()
                    ? Icon.forResourceType(category.type) : Icon.CATEGORIES;
            Button tile = button(category.title, icon, () -> onCategory.accept(category));
            tile.setContentDescription(category.title + "，" + category.count + " 项资源");
            if (showCollections) {
                LinearLayout categoryTile = ui.row();
                categoryTile.setGravity(Gravity.CENTER_VERTICAL);
                categoryTile.setBaselineAligned(false);
                categoryTile.addView(tile, new LayoutParams(0, MATCH, 1));
                String actionLabel = category.title + "内的" + collectionLabel;
                android.widget.ImageButton browse = ui.iconButton(Icon.FOLDER, actionLabel,
                        view -> onCategoryCollections.accept(category));
                int actionSize = ui.dp(COLLECTION_ACTION_DP);
                FrameLayout action = new FrameLayout(ui.context);
                action.addView(browse, new FrameLayout.LayoutParams(actionSize, actionSize,
                        Gravity.CENTER));
                LayoutParams actionParams = new LayoutParams(actionSize, MATCH);
                actionParams.setMarginStart(ui.dp(COLLECTION_ACTION_GAP_DP));
                categoryTile.addView(action, actionParams);
                folderTiles.addView(categoryTile);
            } else {
                addTile(tiles, index, columns, tile);
            }
        }
        ui.add(custom, showCollections ? folderTiles : tiles, 10);
    }

    private final class FolderTileGrid extends ViewGroup {
        private int measuredColumns;
        private int cellWidth;
        private int gap;

        FolderTileGrid() {
            super(ui.context);
        }

        @Override protected ViewGroup.LayoutParams generateDefaultLayoutParams() {
            return new ViewGroup.LayoutParams(MATCH, LayoutParams.WRAP_CONTENT);
        }

        @Override protected void onConfigurationChanged(Configuration configuration) {
            super.onConfigurationChanged(configuration);
            for (int i = 0; i < getChildCount(); i++) titleButton(i).setTextSize(14);
            requestLayout();
        }

        private Button titleButton(int index) {
            return (Button) ((LinearLayout) getChildAt(index)).getChildAt(0);
        }

        private int fittingColumns(int width) {
            if (getChildCount() < 2) return 1;
            int available = (width - gap) / 2;
            for (int i = 0; i < getChildCount(); i++) {
                Button title = titleButton(i);
                LinearLayout tile = (LinearLayout) getChildAt(i);
                LinearLayout.LayoutParams action = (LinearLayout.LayoutParams) tile.getChildAt(1).getLayoutParams();
                int textWidth = available - action.width - action.getMarginStart()
                        - title.getCompoundPaddingLeft() - title.getCompoundPaddingRight();
                if (textWidth <= 0) return 1;
                CharSequence text = title.getText();
                StaticLayout lines = StaticLayout.Builder.obtain(text, 0, text.length(), title.getPaint(), textWidth)
                        .setBreakStrategy(title.getBreakStrategy())
                        .setHyphenationFrequency(title.getHyphenationFrequency())
                        .build();
                if (lines.getLineCount() > 3) return 1;
            }
            return 2;
        }

        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            int width = MeasureSpec.getSize(widthSpec);
            gap = ui.dp(TILE_GAP_DP);
            measuredColumns = fittingColumns(width);
            cellWidth = Math.max(0, (width - (measuredColumns - 1) * gap) / measuredColumns);
            int tileWidth = MeasureSpec.makeMeasureSpec(cellWidth, MeasureSpec.EXACTLY);
            int wrapHeight = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED);
            int height = 0;
            for (int start = 0; start < getChildCount(); start += measuredColumns) {
                int end = Math.min(start + measuredColumns, getChildCount());
                int rowHeight = 0;
                for (int i = start; i < end; i++) {
                    View tile = getChildAt(i);
                    tile.measure(tileWidth, wrapHeight);
                    rowHeight = Math.max(rowHeight, tile.getMeasuredHeight());
                }
                int exactHeight = MeasureSpec.makeMeasureSpec(rowHeight, MeasureSpec.EXACTLY);
                for (int i = start; i < end; i++) getChildAt(i).measure(tileWidth, exactHeight);
                height += rowHeight + (start == 0 ? 0 : gap);
            }
            setMeasuredDimension(width, resolveSize(height, heightSpec));
        }

        @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            ScrollView scroll = null;
            for (android.view.ViewParent parent = getParent(); parent != null; parent = parent.getParent()) {
                if (parent instanceof ScrollView) {
                    scroll = (ScrollView) parent;
                    break;
                }
            }
            View anchor = null;
            int oldTop = 0;
            if (scroll != null && getChildAt(0).getHeight() > 0) {
                Rect gridBounds = new Rect();
                scroll.offsetDescendantRectToMyCoords(this, gridBounds);
                int visibleTop = scroll.getScrollY() + scroll.getPaddingTop() - gridBounds.top;
                for (int i = 0; visibleTop > 0 && i < getChildCount(); i++) {
                    View tile = getChildAt(i);
                    if (tile.getBottom() > visibleTop) {
                        anchor = tile;
                        oldTop = tile.getTop();
                        break;
                    }
                }
            }
            int y = 0;
            boolean rtl = getLayoutDirection() == LAYOUT_DIRECTION_RTL;
            for (int i = 0; i < getChildCount(); i++) {
                View tile = getChildAt(i);
                int start = i % measuredColumns * (cellWidth + gap);
                int x = rtl ? getWidth() - start - cellWidth : start;
                int height = tile.getMeasuredHeight();
                tile.layout(x, y, x + cellWidth, y + height);
                if ((i + 1) % measuredColumns == 0) y += height + gap;
            }
            if (anchor != null && anchor.getTop() != oldTop) {
                ScrollView host = scroll;
                int previousY = host.getScrollY();
                int targetY = previousY + anchor.getTop() - oldTop;
                post(() -> {
                    if (isAttachedToWindow() && host.getScrollY() == previousY) {
                        host.scrollTo(host.getScrollX(), targetY);
                    }
                });
            }
        }
    }

    private void addTile(LinearLayout group, int index, int columns, android.view.View tile) {
        EqualHeightTileRow row;
        if (index % columns == 0) {
            row = new EqualHeightTileRow(ui, columns, 8);
            ui.add(group, row, index == 0 ? 0 : 8);
        } else {
            row = (EqualHeightTileRow) group.getChildAt(group.getChildCount() - 1);
        }
        row.addTile(tile);
    }

    private static String collectionLabel(boolean folders, boolean groups) {
        if (folders && groups) return "文件夹与资源组";
        return folders ? "文件夹" : "资源组";
    }

    private Button button(String title, Icon icon, Runnable onClick) {
        Button button = ui.button(title, false, view -> onClick.run());
        button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        button.setMinHeight(ui.dp(56));
        button.setMinimumHeight(ui.dp(56));
        button.setTypeface(MEDIUM);
        button.setBackground(ui.actionBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 14));
        ui.leadingIcon(button, icon, 18, 8);
        return button;
    }
}
