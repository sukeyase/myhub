package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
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
        setBackgroundColor(0x18000000);
        setOnClickListener(view -> onDismiss.run());
        setFocusable(false);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);

        panel = new ScrollView(ui.context);
        panel.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 16));
        panel.setClipToOutline(true);
        panel.setClickable(true);
        panel.setElevation(ui.dp(4));
        if (Build.VERSION.SDK_INT >= 28) panel.setAccessibilityPaneTitle(TITLE);

        LinearLayout content = ui.column();
        content.setPadding(ui.dp(10), 0, ui.dp(10), ui.dp(6));
        LinearLayout header = ui.row();
        header.setPaddingRelative(ui.dp(4), 0, 0, 0);
        header.addView(ui.heading(TITLE, 16), new LinearLayout.LayoutParams(0, WRAP, 1));
        Button close = ui.button("×", false, view -> onDismiss.run());
        close.setContentDescription("关闭倍速选择");
        close.setTextSize(24);
        close.setPadding(0, 0, 0, 0);
        close.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, ui.colors.primary, 12));
        header.addView(close, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
        ui.add(content, header, 0);

        choices = new GridLayout(ui.context);
        for (Rate rate : RATES) {
            Button button = ui.button(rate.label, false, view -> onSelect.accept(rate));
            button.setPadding(ui.dp(4), 0, ui.dp(4), 0);
            button.setBackground(choiceBackground());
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
        for (int index = 0; index < buttons.length; index++) {
            GridLayout.LayoutParams params = new GridLayout.LayoutParams(GridLayout.spec(index / columns),
                    GridLayout.spec(index % columns, 1f));
            params.width = 0;
            params.height = ui.dp(48);
            choices.addView(buttons[index], params);
        }
        if (focused != null) focusControl(focused);
    }

    private Drawable choiceBackground() {
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[] { android.R.attr.state_selected, android.R.attr.state_focused },
                ui.shape(ui.colors.primary, Color.WHITE, 10));
        states.addState(new int[] { android.R.attr.state_selected },
                ui.shape(ui.colors.primary, Color.TRANSPARENT, 10));
        states.addState(new int[] { android.R.attr.state_focused },
                ui.shape(ui.colors.surface, ui.colors.primary, 10));
        states.addState(new int[0], ui.shape(ui.colors.surface, ui.colors.inputBorder, 10));
        // Keep the layout compact while leaving the full 48 dp height available for touch input.
        RippleDrawable ripple = new RippleDrawable(ColorStateList.valueOf(0x24FFFFFF), states,
                ui.shape(Color.WHITE, Color.TRANSPARENT, 10));
        return new InsetDrawable(ripple, ui.dp(3), ui.dp(4), ui.dp(3), ui.dp(4));
    }

    void setInsets(int left, int top, int right, int bottom) {
        int gutter = ui.dp(8);
        setPadding(gutter + left, gutter + top, gutter + right, gutter + bottom);
    }

    void show(Rate selection) {
        for (Rate rate : RATES) {
            Button button = buttons[rate.ordinal()];
            button.setSelected(rate == selection);
            button.setTextColor(rate == selection ? ui.colors.onPrimary : ui.colors.ink);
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
