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
    private final LinearLayout custom;
    private final Consumer<LanClient.Category> onCategory;
    private final int columns;
    private List<LanClient.Category> painted = Collections.emptyList();

    CategoryBrowserView(MobileUi ui, int columns, IntConsumer onType, Consumer<LanClient.Category> onCategory) {
        super(ui.context);
        this.ui = ui;
        this.columns = Math.max(1, Math.min(columns, 3));
        this.onCategory = onCategory;
        setOrientation(VERTICAL);
        ui.add(this, button("全部资源", Icon.LIBRARY, () -> onType.accept(0)), 0);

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

    void render(List<LanClient.Category> categories) {
        if (painted.equals(categories)) return;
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
            addTile(tiles, index, tile);
        }
        ui.add(custom, tiles, 10);
    }

    private void addTile(LinearLayout group, int index, Button button) {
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
        row.addView(button, params);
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
