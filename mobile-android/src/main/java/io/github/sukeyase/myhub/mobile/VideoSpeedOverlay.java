package io.github.sukeyase.myhub.mobile;

import android.graphics.Color;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityManager;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import java.util.function.Consumer;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class VideoSpeedOverlay extends FrameLayout {
    enum Rate {
        HALF(0.5f, "0.5×"),
        THREE_QUARTERS(0.75f, "0.75×"),
        NORMAL(1f, "1×"),
        ONE_AND_QUARTER(1.25f, "1.25×"),
        ONE_AND_HALF(1.5f, "1.5×"),
        DOUBLE(2f, "2×");

        final float value;
        final String label;

        Rate(float value, String label) {
            this.value = value;
            this.label = label;
        }
    }

    private static final String TITLE = "播放速度";
    private static final Rate[] RATES = Rate.values();
    private final MobileUi ui;
    private final ScrollView panel;
    private final GridLayout choices;
    private final Button[] buttons = new Button[RATES.length];
    private int columns;

    VideoSpeedOverlay(MobileUi ui, Consumer<Rate> onSelect, Runnable onDismiss) {
        super(ui.context);
        this.ui = ui;
        setBackgroundColor(0x44000000);
        setOnClickListener(view -> onDismiss.run());
        setFocusable(false);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);

        panel = new ScrollView(ui.context);
        panel.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 20));
        panel.setClipToOutline(true);
        panel.setClickable(true);
        panel.setElevation(ui.dp(8));
        if (Build.VERSION.SDK_INT >= 28) panel.setAccessibilityPaneTitle(TITLE);

        LinearLayout content = ui.column();
        content.setPadding(ui.dp(10), ui.dp(6), ui.dp(10), ui.dp(10));
        LinearLayout header = ui.row();
        header.setPaddingRelative(ui.dp(10), 0, ui.dp(4), 0);
        header.addView(ui.heading(TITLE, 16), new LinearLayout.LayoutParams(0, WRAP, 1));
        Button close = ui.button("关闭", false, view -> onDismiss.run());
        close.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, ui.colors.primary, 14));
        header.addView(close, new LinearLayout.LayoutParams(WRAP, WRAP));
        ui.add(content, header, 0);

        choices = new GridLayout(ui.context);
        for (Rate rate : RATES) {
            Button button = ui.button(rate.label, false, view -> onSelect.accept(rate));
            button.setPadding(ui.dp(4), ui.dp(7), ui.dp(4), ui.dp(7));
            button.setBackground(ui.toggleBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 14));
            buttons[rate.ordinal()] = button;
        }
        ui.add(content, choices, 0);
        panel.addView(content, new FrameLayout.LayoutParams(MATCH, WRAP));
        addView(panel, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.BOTTOM));
        setLandscape(false);
        setVisibility(GONE);
    }

    void setLandscape(boolean landscape) {
        int nextColumns = landscape ? 2 : 3;
        if (columns == nextColumns) return;
        columns = nextColumns;
        int gravity = landscape ? Gravity.END | Gravity.CENTER_VERTICAL : Gravity.BOTTOM;
        panel.setLayoutParams(new FrameLayout.LayoutParams(landscape ? ui.dp(224) : MATCH, WRAP, gravity));

        View focused = choices.findFocus();
        choices.removeAllViews();
        choices.setColumnCount(columns);
        int gap = ui.dp(3);
        for (int index = 0; index < buttons.length; index++) {
            GridLayout.LayoutParams params = new GridLayout.LayoutParams(GridLayout.spec(index / columns),
                    GridLayout.spec(index % columns, 1f));
            params.width = 0;
            params.height = WRAP;
            params.setMargins(gap, gap, gap, gap);
            choices.addView(buttons[index], params);
        }
        if (focused != null) focusControl(focused);
    }

    void setInsets(int left, int top, int right, int bottom) {
        int gutter = ui.dp(12);
        setPadding(gutter + left, gutter + top, gutter + right, gutter + bottom);
    }

    void show(Rate selection) {
        for (Rate rate : RATES) {
            Button button = buttons[rate.ordinal()];
            button.setSelected(rate == selection);
            button.setTextColor(rate == selection ? ui.colors.primary : ui.colors.ink);
        }
        setVisibility(VISIBLE);
        if (Build.VERSION.SDK_INT < 28) panel.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED);
        focusControl(buttons[selection.ordinal()]);
    }

    static void focusControl(View control) {
        control.requestFocus();
        AccessibilityManager accessibility = control.getContext().getSystemService(AccessibilityManager.class);
        if (accessibility != null && accessibility.isTouchExplorationEnabled()) {
            control.post(() -> {
                if (control.isShown() && control.isEnabled()) {
                    control.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null);
                }
            });
        }
    }
}
