package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.TextView;

import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class SettingsView extends LinearLayout {
    private final MobileUi ui;
    private final LinearLayout appearanceRow;
    private final TextView appearanceSummary;
    private final TextView connectionSummary;
    private final View themeOptions;
    private final IconView appearanceArrow;
    private final Choice[] choices = new Choice[4];
    private boolean expanded;

    SettingsView(MobileUi ui, boolean dark, boolean expanded, String version,
            Consumer<Boolean> onExpand, Consumer<String> onTheme, Runnable onConnection) {
        super(ui.context);
        this.ui = ui;
        this.expanded = expanded;
        setOrientation(VERTICAL);

        LinearLayout appearance = ui.card(4);
        appearanceRow = row("个性化", Icon.PALETTE);
        appearanceSummary = summary(appearanceRow);
        appearanceArrow = new IconView(ui.context, Icon.DOWN, ui.colors.muted, 17);
        appearanceRow.addView(appearanceArrow, new LayoutParams(ui.dp(23), ui.dp(26)));
        makeAction(appearanceRow, () -> onExpand.accept(!this.expanded));
        ui.add(appearance, appearanceRow, 0);

        LinearLayout panel = ui.column();
        panel.setPaddingRelative(ui.dp(10), 0, ui.dp(10), ui.dp(8));
        ui.add(panel, ui.divider(0), 0);
        ui.add(panel, ui.heading("主题", 17), 9);
        choices[0] = new Choice(ui, "follow", "跟随电脑", "", dark, onTheme);
        choices[1] = new Choice(ui, "a", "主题 A", "雪景蓝", dark, onTheme);
        choices[2] = new Choice(ui, "b", "主题 B", "浅暖绿", dark, onTheme);
        choices[3] = new Choice(ui, "d", "主题 D", "雾蓝紫", dark, onTheme);
        for (Choice choice : choices) ui.add(panel, choice, 5);
        ui.add(panel, ui.text("浅色和深色跟随手机系统。", 13, ui.colors.muted), 8);
        themeOptions = panel;
        ui.add(appearance, panel, 0);
        ui.add(this, appearance, 0);
        setExpanded(expanded);

        LinearLayout connection = row("手机连接", Icon.LINK);
        connectionSummary = summary(connection);
        connection.addView(new IconView(ui.context, Icon.NEXT, ui.colors.muted, 17),
                new LayoutParams(ui.dp(23), ui.dp(26)));
        makeAction(connection, onConnection);
        ui.add(this, connection, 10);

        LinearLayout about = row("版本信息", Icon.OTHER);
        summary(about).setText(version);
        about.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 14));
        ui.add(this, about, 10);
    }

    private LinearLayout row(String title, Icon icon) {
        LinearLayout row = new LinearLayout(ui.context) {
            @Override
            public CharSequence getAccessibilityClassName() {
                return isClickable() ? Button.class.getName() : super.getAccessibilityClassName();
            }
        };
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(ui.dp(56));
        row.setPaddingRelative(ui.dp(10), ui.dp(6), ui.dp(8), ui.dp(6));
        IconView tile = new IconView(ui.context, icon, ui.colors.editorialAccent, 21);
        tile.setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 10));
        row.addView(tile, new LayoutParams(ui.dp(36), ui.dp(36)));
        TextView text = ui.text(title, 17, ui.colors.ink);
        text.setTypeface(MEDIUM);
        LayoutParams label = new LayoutParams(0, WRAP, 1);
        label.setMarginStart(ui.dp(10));
        row.addView(text, label);
        return row;
    }

    private TextView summary(LinearLayout row) {
        TextView label = ui.text("", 13, ui.colors.muted);
        label.setGravity(Gravity.END);
        label.setMaxLines(2);
        LayoutParams params = new LayoutParams(WRAP, WRAP);
        params.setMarginEnd(ui.dp(4));
        row.addView(label, params);
        return label;
    }

    private void makeAction(LinearLayout row, Runnable action) {
        row.setBackground(ui.actionBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 14));
        if (Build.VERSION.SDK_INT >= 28) row.setScreenReaderFocusable(true);
        row.setFocusable(true);
        row.setOnClickListener(view -> action.run());
    }

    private void setExpanded(boolean expanded) {
        this.expanded = expanded;
        themeOptions.setVisibility(expanded ? VISIBLE : GONE);
        appearanceArrow.setRotation(expanded ? 180 : 0);
        if (Build.VERSION.SDK_INT >= 30) appearanceRow.setStateDescription(expanded ? "已展开" : "已折叠");
    }

    void render(MobileModel model, boolean appearanceExpanded) {
        setExpanded(appearanceExpanded);
        boolean follows = "follow".equals(model.appearanceMode);
        String effective = themeLabel(model.themePack);
        String appearance = follows ? "跟随电脑" : effective;
        if (!appearance.contentEquals(appearanceSummary.getText())) appearanceSummary.setText(appearance);
        String connected = model.session == null ? "未连接" : model.connectionUnavailable ? "暂不可用" : "已连接";
        if (!connected.contentEquals(connectionSummary.getText())) connectionSummary.setText(connected);
        choices[0].setSubtitle("当前使用" + effective);
        for (Choice choice : choices) choice.setChecked(choice.mode.equals(model.appearanceMode));
    }

    private static String themeLabel(String pack) {
        switch (pack) {
            case "a": return "主题 A";
            case "d": return "主题 D";
            default: return "主题 B";
        }
    }

    private static final class Choice extends LinearLayout {
        final String mode;
        private final String title;
        private final RadioButton indicator;
        private final TextView subtitle;

        Choice(MobileUi ui, String mode, String title, String description, boolean dark,
                Consumer<String> onSelect) {
            super(ui.context);
            this.mode = mode;
            this.title = title;
            setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(ui.dp(56));
            setPaddingRelative(ui.dp(8), ui.dp(5), ui.dp(6), ui.dp(5));
            setFocusable(true);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            setBackground(ui.toggleBackground(ui.colors.surface, ui.colors.border, ui.colors.primary, 12));
            setOnClickListener(view -> onSelect.accept(mode));

            View swatch;
            if ("follow".equals(mode)) {
                swatch = new IconView(ui.context, Icon.DEVICE, ui.colors.accentText, 18);
                swatch.setBackground(ui.shape(ui.colors.primarySoft, ui.colors.border, 8));
            } else {
                MobilePalette sample = MobilePalette.of(mode, dark);
                GradientDrawable thumbnail = ui.shape(sample.surface, ui.colors.border, 8);
                thumbnail.setOrientation(GradientDrawable.Orientation.TL_BR);
                thumbnail.setColors(new int[] { sample.surface, sample.primarySoft, sample.primary, sample.editorialAccent });
                swatch = new View(ui.context);
                swatch.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
                swatch.setBackground(thumbnail);
            }
            addView(swatch, new LayoutParams(ui.dp(36), ui.dp(32)));
            LinearLayout labels = ui.weightedColumn(this, 1, 10);
            labels.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            TextView headline = ui.text(title, 16, ui.colors.ink);
            headline.setTypeface(MEDIUM);
            ui.add(labels, headline, 0);
            subtitle = ui.text(description, 13, ui.colors.muted);
            ui.add(labels, subtitle, 0);
            setSubtitle(description);

            indicator = new RadioButton(ui.context);
            indicator.setButtonTintList(new ColorStateList(
                    new int[][] { new int[] { android.R.attr.state_checked }, new int[0] },
                    new int[] { ui.colors.editorialAccent, ui.colors.muted }));
            indicator.setClickable(false);
            indicator.setFocusable(false);
            indicator.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            indicator.setBackground(null);
            indicator.setMinWidth(0);
            indicator.setMinimumWidth(0);
            addView(indicator, new LayoutParams(ui.dp(30), WRAP));
        }

        void setChecked(boolean checked) {
            if (indicator.isChecked() == checked) return;
            indicator.setChecked(checked);
            setSelected(checked);
        }

        void setSubtitle(String description) {
            if (!description.contentEquals(subtitle.getText())) subtitle.setText(description);
            setContentDescription(description.isEmpty() ? title : title + "，" + description);
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(RadioButton.class.getName());
            info.setCheckable(true);
            info.setChecked(indicator.isChecked());
        }
    }
}
