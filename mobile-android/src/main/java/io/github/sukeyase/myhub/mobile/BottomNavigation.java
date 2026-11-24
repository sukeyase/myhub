package io.github.sukeyase.myhub.mobile;

import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class BottomNavigation extends LinearLayout {
    enum Tab {
        HOME("推荐", Icon.HOME),
        SEARCH("搜索", Icon.SEARCH),
        CATEGORIES("分类", Icon.CATEGORIES),
        FAVORITES("收藏", Icon.FAVORITES),
        CONNECTION("连接", Icon.LINK);

        final String title;
        final Icon icon;

        Tab(String title, Icon icon) {
            this.title = title;
            this.icon = icon;
        }
    }

    private final Item[] items = new Item[Tab.values().length];

    BottomNavigation(MobileUi ui, int gutter, Consumer<Tab> onSelect) {
        super(ui.context);
        setGravity(Gravity.CENTER_VERTICAL);
        setBackgroundColor(ui.colors.surface);
        setPaddingRelative(ui.dp(gutter), 0, ui.dp(gutter), 0);
        for (Tab tab : Tab.values()) {
            Item item = new Item(ui, tab);
            item.setOnClickListener(view -> onSelect.accept(tab));
            items[tab.ordinal()] = item;
            LayoutParams params = new LayoutParams(0, WRAP, 1);
            params.setMarginStart(ui.dp(1));
            params.setMarginEnd(ui.dp(1));
            addView(item, params);
        }
    }

    void render(Tab active) {
        for (Tab tab : Tab.values()) items[tab.ordinal()].setActive(tab == active);
    }

    private static final class Item extends LinearLayout {
        private final MobileUi ui;
        private final View keyline;
        private final IconView icon;
        private final TextView label;

        Item(MobileUi ui, Tab tab) {
            super(ui.context);
            this.ui = ui;
            setOrientation(VERTICAL);
            setGravity(Gravity.CENTER);
            setPadding(ui.dp(2), ui.dp(5), ui.dp(2), ui.dp(4));
            setMinimumHeight(ui.dp(56));
            setFocusable(true);
            setContentDescription(tab.title);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, ui.colors.primary, 10));

            icon = new IconView(ui.context, tab.icon, ui.colors.muted, 20);
            addView(icon, new LayoutParams(ui.dp(28), ui.dp(22)));
            label = ui.text(tab.title, 12, ui.colors.muted);
            label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            label.setGravity(Gravity.CENTER);
            addView(label, new LayoutParams(MATCH, WRAP));

            keyline = new View(ui.context);
            keyline.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            keyline.setBackground(ui.shape(ui.colors.editorialAccent, Color.TRANSPARENT, 2));
            keyline.setVisibility(INVISIBLE);
            LayoutParams marker = new LayoutParams(ui.dp(18), ui.dp(2));
            marker.topMargin = ui.dp(2);
            addView(keyline, marker);
        }

        void setActive(boolean active) {
            setSelected(active);
            int foreground = active ? ui.colors.editorialAccent : ui.colors.muted;
            icon.setColor(foreground);
            keyline.setVisibility(active ? VISIBLE : INVISIBLE);
            label.setTextColor(foreground);
            label.setTypeface(active ? MEDIUM : Typeface.DEFAULT);
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(Button.class.getName());
        }
    }
}
