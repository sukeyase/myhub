package io.github.sukeyase.myhub.mobile;

import android.graphics.Canvas;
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

    BottomNavigation(MobileUi ui, int gutter, boolean compact, Consumer<Tab> onSelect) {
        super(ui.context);
        setGravity(Gravity.CENTER_VERTICAL);
        setBackgroundColor(ui.colors.surface);
        setPaddingRelative(ui.dp(gutter), 0, ui.dp(gutter), 0);
        for (Tab tab : Tab.values()) {
            Item item = new Item(ui, tab, compact);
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
        private final IconView icon;
        private final TextView label;
        private final boolean compact;
        private final RoleThemeDecoration mark;

        Item(MobileUi ui, Tab tab, boolean compact) {
            super(ui.context);
            this.ui = ui;
            this.compact = compact;
            mark = new RoleThemeDecoration(ui.colors);
            setOrientation(compact ? HORIZONTAL : VERTICAL);
            setGravity(Gravity.CENTER);
            setPadding(ui.dp(2), ui.dp(5), ui.dp(2), ui.dp(4));
            setMinimumHeight(ui.dp(compact ? 48 : 56));
            setMinimumWidth(ui.dp(48));
            setFocusable(true);
            setContentDescription(tab.title);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, ui.colors.primary, 10));

            icon = new IconView(ui.context, tab.icon, ui.colors.muted, 20);
            icon.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            addView(icon, new LayoutParams(ui.dp(compact ? 32 : 56), ui.dp(30)));
            label = ui.text(tab.title, 12, ui.colors.muted);
            label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            label.setGravity(Gravity.CENTER);
            addView(label, new LayoutParams(compact ? WRAP : MATCH, WRAP));

        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            if (compact) {
                super.onMeasure(widthMeasureSpec, heightMeasureSpec);
                return;
            }
            int iconWidth = ui.dp(56);
            if (MeasureSpec.getMode(widthMeasureSpec) != MeasureSpec.UNSPECIFIED) {
                int available = MeasureSpec.getSize(widthMeasureSpec) - getPaddingLeft() - getPaddingRight();
                iconWidth = Math.max(0, Math.min(iconWidth, available));
            }
            icon.getLayoutParams().width = iconWidth;
            super.onMeasure(widthMeasureSpec, heightMeasureSpec);
        }

        void setActive(boolean active) {
            setSelected(active);
            invalidate();
            int foreground = active ? ui.colors.editorialAccent : ui.colors.muted;
            icon.setColor(foreground);
            icon.setBackground(active ? ui.shape(ui.colors.activeSurface, Color.TRANSPARENT, 999) : null);
            label.setTextColor(foreground);
            label.setTypeface(active ? MEDIUM : Typeface.DEFAULT);
        }

        @Override
        protected void dispatchDraw(Canvas canvas) {
            super.dispatchDraw(canvas);
            if (isSelected()) {
                int size = ui.dp(9);
                int x = (icon.getLeft() + icon.getRight()) / 2 + ui.dp(8);
                int y = icon.getTop();
                mark.setBounds(x, y, x + size, y + size);
                mark.draw(canvas);
            }
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(Button.class.getName());
        }
    }
}
