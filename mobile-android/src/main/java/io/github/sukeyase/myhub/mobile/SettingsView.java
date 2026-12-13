package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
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

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class SettingsView extends LinearLayout {
    private final MobileUi ui;
    private final SettingsRow appearanceRow;
    private final TextView appearanceSummary;
    private final TextView connectionSummary;
    private final TextView playbackStatus;
    private final View themeOptions;
    private final IconView appearanceArrow;
    private final Choice[] choices = new Choice[4];
    private final Choice[] playbackChoices = new Choice[2];
    private boolean expanded;

    SettingsView(MobileUi ui, boolean dark, boolean expanded, String version,
            Consumer<Boolean> onExpand, Consumer<String> onTheme,
            Consumer<String> onPlaybackMode, Runnable onConnection) {
        super(ui.context);
        this.ui = ui;
        this.expanded = expanded;
        setOrientation(VERTICAL);
        Configuration configuration = getResources().getConfiguration();
        boolean stackedLabels = configuration.screenWidthDp <= 360 || configuration.fontScale >= 1.3f;

        LinearLayout appearance = ui.card(4);
        appearanceRow = new SettingsRow(ui, "个性化", Icon.PALETTE, stackedLabels);
        appearanceSummary = appearanceRow.summary;
        appearanceArrow = new IconView(ui.context, Icon.DOWN, ui.colors.muted, 17);
        appearanceRow.addView(appearanceArrow, new LayoutParams(ui.dp(23), ui.dp(26)));
        makeAction(appearanceRow, () -> onExpand.accept(!this.expanded));
        ui.add(appearance, appearanceRow, 0);

        LinearLayout panel = ui.column();
        panel.setPaddingRelative(ui.dp(10), 0, ui.dp(10), ui.dp(8));
        ui.add(panel, ui.divider(0), 0);
        ui.add(panel, ui.heading("主题", 17), 9);
        ui.add(panel, ui.text("浅色和深色跟随手机系统。", 13, ui.colors.muted), 5);
        choices[0] = new Choice(ui, "follow", "跟随电脑", "", dark, onTheme);
        choices[1] = new Choice(ui, "a", "绯雪", "冰蓝与银白", dark, onTheme);
        choices[2] = new Choice(ui, "b", "日代千鹤", "奶油纸感与鼠尾草", dark, onTheme);
        choices[3] = new Choice(ui, "d", "马剃天爱星", "湖光与雾紫", dark, onTheme);
        for (Choice choice : choices) ui.add(panel, choice, 5);
        themeOptions = panel;
        ui.add(appearance, panel, 0);
        ui.add(this, appearance, 0);
        setExpanded(expanded);

        LinearLayout playback = ui.card(10);
        ui.add(playback, ui.heading("播放记录", 17), 0);
        ui.add(playback, ui.text("选择进度保存在手机，还是与当前电脑同步。", 13, ui.colors.muted), 5);
        playbackChoices[0] = new Choice(ui, MobileModel.PLAYBACK_MODE_LOCAL, "仅本机",
                "记录只保存在这台手机。", dark, onPlaybackMode, Icon.DEVICE);
        playbackChoices[1] = new Choice(ui, MobileModel.PLAYBACK_MODE_SYNC, "与电脑同步",
                "在配对的电脑和其他设备间继续播放。", dark, onPlaybackMode, Icon.LINK);
        for (Choice choice : playbackChoices) ui.add(playback, choice, 5);
        playbackStatus = ui.liveText();
        ui.add(playback, playbackStatus, 6);
        ui.add(this, playback, 10);

        SettingsRow connection = new SettingsRow(ui, "手机连接", Icon.LINK, stackedLabels);
        connectionSummary = connection.summary;
        connection.addView(new IconView(ui.context, Icon.NEXT, ui.colors.muted, 17),
                new LayoutParams(ui.dp(23), ui.dp(26)));
        makeAction(connection, onConnection);
        ui.add(this, connection, 10);

        SettingsRow about = new SettingsRow(ui, "版本信息", Icon.OTHER, stackedLabels);
        about.summary.setText(version);
        about.setBackground(ui.shape(ui.colors.surface, ui.colors.border, 14));
        ui.add(this, about, 10);
    }

    private static final class SettingsRow extends LinearLayout {
        final TextView summary;

        SettingsRow(MobileUi ui, String title, Icon icon, boolean stackedLabels) {
            super(ui.context);
            setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(ui.dp(56));
            setPaddingRelative(ui.dp(10), ui.dp(6), ui.dp(8), ui.dp(6));
            IconView tile = new IconView(ui.context, icon, ui.colors.editorialAccent, 21);
            tile.setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 10));
            addView(tile, new LayoutParams(ui.dp(36), ui.dp(36)));

            LinearLayout labels = new LinearLayout(ui.context);
            labels.setOrientation(stackedLabels ? VERTICAL : HORIZONTAL);
            labels.setGravity(Gravity.CENTER_VERTICAL);
            LayoutParams group = new LayoutParams(0, WRAP, 1);
            group.setMarginStart(ui.dp(10));
            group.setMarginEnd(ui.dp(4));
            addView(labels, group);

            TextView text = ui.text(title, 17, ui.colors.ink);
            text.setTypeface(MEDIUM);
            labels.addView(text, stackedLabels ? new LayoutParams(MATCH, WRAP) : new LayoutParams(0, WRAP, 1));

            summary = ui.text("", 13, ui.colors.muted);
            summary.setGravity(stackedLabels ? Gravity.START : Gravity.END);
            if (!stackedLabels) summary.setMaxLines(2);
            LayoutParams summaryParams = new LayoutParams(stackedLabels ? MATCH : WRAP, WRAP);
            if (!stackedLabels) summaryParams.setMarginStart(ui.dp(4));
            labels.addView(summary, summaryParams);
        }

        @Override
        public CharSequence getAccessibilityClassName() {
            return isClickable() ? Button.class.getName() : super.getAccessibilityClassName();
        }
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
        String effective = themeLabel(model.themePack);
        String appearance = "本机使用" + effective;
        if (!appearance.contentEquals(appearanceSummary.getText())) appearanceSummary.setText(appearance);
        String connected = model.session == null ? "未连接" : model.connectionUnavailable ? "暂不可用" : "已连接";
        if (!connected.contentEquals(connectionSummary.getText())) connectionSummary.setText(connected);
        String supplied = model.suppliedDesktopTheme();
        String followStatus = model.session == null ? "连接电脑后获取主题。"
                : model.connectionUnavailable ? "暂时无法获取电脑主题。"
                : supplied.isEmpty() ? "尚未收到电脑主题。"
                : "电脑提供" + themeLabel(supplied);
        choices[0].setSubtitle(followStatus);
        for (Choice choice : choices) choice.setChecked(choice.mode.equals(model.appearanceMode));
        for (Choice choice : playbackChoices) choice.setChecked(choice.mode.equals(model.playbackMode));
        String playbackMessage = model.playbackSyncError;
        if (playbackMessage.isEmpty() && MobileModel.PLAYBACK_MODE_SYNC.equals(model.playbackMode)
                && model.session == null) {
            playbackMessage = "配对支持跨设备播放的电脑后即可同步。";
        } else if (playbackMessage.isEmpty() && model.playbackHistoryLoading) {
            playbackMessage = "正在读取电脑播放记录…";
        } else if (playbackMessage.isEmpty()) {
            playbackMessage = "切换到同步模式后，新播放进度才会写入电脑；本机记录不会上传。";
        }
        ui.setStatus(playbackStatus, playbackMessage);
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
            this(ui, mode, title, description, dark, onSelect, null);
        }

        Choice(MobileUi ui, String mode, String title, String description, boolean dark,
                Consumer<String> onSelect, Icon tileIcon) {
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

            boolean character = tileIcon == null && !"follow".equals(mode);
            LinearLayout header = this;
            if (character) {
                setOrientation(VERTICAL);
                header = ui.row();
                addView(header, new LayoutParams(MATCH, WRAP));
            }
            View swatch = character ? ui.roleMark(24, MobilePalette.of(mode, dark))
                    : new IconView(ui.context, tileIcon == null ? Icon.DEVICE : tileIcon,
                            ui.colors.accentText, 18);
            if (!character) swatch.setBackground(ui.shape(ui.colors.primarySoft, ui.colors.border, 8));
            header.addView(swatch, new LayoutParams(ui.dp(36), ui.dp(32)));
            LinearLayout labels = ui.weightedColumn(header, 1, 10);
            labels.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            TextView headline = ui.text(title, 16, ui.colors.ink);
            headline.setTypeface(MEDIUM);
            ui.add(labels, headline, 0);
            subtitle = ui.text(description, 13, ui.colors.muted);
            ui.add(labels, subtitle, 0);
            if (character) {
                setContentDescription(themeLabel(mode) + " · " + title + "，浅色与深色预览");
            } else {
                setSubtitle(description);
            }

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
            header.addView(indicator, new LayoutParams(ui.dp(30), WRAP));

            if (character) {
                LinearLayout scenes = ui.row();
                scenes.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                scenes.setBackground(ui.shape(ui.colors.border, Color.TRANSPARENT, 8));
                scenes.setClipToOutline(true);
                scenes.addView(new ThemeArtView(ui, mode, false, RoleSceneCrop.Frame.PREVIEW), new LayoutParams(0, MATCH, 1));
                LayoutParams night = new LayoutParams(0, MATCH, 1);
                night.setMarginStart(ui.dp(2));
                scenes.addView(new ThemeArtView(ui, mode, true, RoleSceneCrop.Frame.PREVIEW), night);
                LayoutParams preview = new LayoutParams(MATCH, ui.dp(108));
                preview.topMargin = ui.dp(4);
                addView(scenes, preview);
            }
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
