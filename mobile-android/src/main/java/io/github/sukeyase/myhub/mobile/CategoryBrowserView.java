package io.github.sukeyase.myhub.mobile;

import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class CategoryBrowserView extends LinearLayout {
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
            addTile(types, index - 1, button(MobileModel.TYPE_LABELS[index],
                    Icon.forResourceType(MobileModel.TYPES[index]), () -> onType.accept(type)));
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
        for (int index = 0; index < categories.size(); index++) {
            LanClient.Category category = categories.get(index);
            Icon icon = "system".equals(category.kind) && !category.type.isEmpty()
                    ? Icon.forResourceType(category.type) : Icon.CATEGORIES;
            Button tile = button(category.title, icon, () -> onCategory.accept(category));
            tile.setContentDescription(category.title + "，" + category.count + " 项资源");
            if (showCollections) {
                LinearLayout categoryTile = ui.row();
                categoryTile.setGravity(Gravity.CENTER_VERTICAL);
                categoryTile.addView(tile, new LayoutParams(0, WRAP, 1));
                String actionLabel = category.title + "内的" + collectionLabel;
                android.widget.ImageButton browse = ui.iconButton(Icon.FOLDER, actionLabel,
                        view -> onCategoryCollections.accept(category));
                LayoutParams browseParams = new LayoutParams(ui.dp(48), ui.dp(48));
                browseParams.setMarginStart(ui.dp(5));
                categoryTile.addView(browse, browseParams);
                addTile(tiles, index, categoryTile);
            } else {
                addTile(tiles, index, tile);
            }
        }
        ui.add(custom, tiles, 10);
    }

    private void addTile(LinearLayout group, int index, android.view.View tile) {
        LinearLayout row;
        if (index % columns == 0) {
            row = ui.row();
            row.setGravity(Gravity.TOP);
            row.setWeightSum(columns);
            ui.add(group, row, index == 0 ? 0 : 8);
        } else {
            row = (LinearLayout) group.getChildAt(group.getChildCount() - 1);
        }
        LayoutParams params = new LayoutParams(0, WRAP, 1);
        if (index % columns != 0) params.setMarginStart(ui.dp(8));
        row.addView(tile, params);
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
