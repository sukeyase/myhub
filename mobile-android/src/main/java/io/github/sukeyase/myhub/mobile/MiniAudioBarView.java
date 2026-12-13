package io.github.sukeyase.myhub.mobile;

import android.view.Gravity;
import android.text.TextUtils;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.PopupWindow;
import android.widget.TextView;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

final class MiniAudioBarView extends LinearLayout {
    private final MobileUi ui;
    private final MobileAudioController audio;
    private final ImageView cover;
    private final TextView title;
    private final TextView subtitle;
    private final ImageButton previous;
    private final ImageButton play;
    private final ImageButton next;
    private final SeekBar seek;
    private final PopupWindow progressPopup;
    private boolean dragging;

    MiniAudioBarView(MobileUi ui, MobileAudioController audio, boolean compact) {
        super(ui.context);
        this.ui = ui;
        this.audio = audio;
        setOrientation(VERTICAL);
        setBackgroundColor(ui.colors.surface);
        ui.add(this, ui.divider(0), 0);
        LinearLayout row = ui.row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPaddingRelative(ui.dp(10), 0, ui.dp(4), 0);
        cover = new ImageView(ui.context);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setBackground(ui.shape(ui.colors.background, ui.colors.border, 6));
        cover.setClipToOutline(true);
        cover.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(cover, new LayoutParams(ui.dp(40), ui.dp(40)));
        LinearLayout labels = ui.column();
        labels.setPaddingRelative(ui.dp(8), 0, ui.dp(2), 0);
        title = ui.heading("", 14);
        title.setSingleLine();
        title.setEllipsize(TextUtils.TruncateAt.END);
        if (compact) title.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        subtitle = ui.text("", 12, ui.colors.muted);
        subtitle.setSingleLine();
        subtitle.setEllipsize(TextUtils.TruncateAt.END);
        ui.add(labels, title, 0);
        if (!compact) ui.add(labels, subtitle, 0);
        row.addView(labels, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
        previous = button(row, Icon.BACK, "上一首", () -> audio.skip(-1));
        play = button(row, Icon.PLAY, "播放", audio::toggle);
        next = button(row, Icon.NEXT, "下一首", () -> audio.skip(1));
        if (compact) button(row, Icon.DOWN, "音频进度", this::toggleProgress);
        ImageButton close = button(row, Icon.OTHER, "关闭音频", audio::close);
        close.setImageResource(android.R.drawable.ic_menu_close_clear_cancel);
        ui.add(this, row, 0);
        seek = new SeekBar(ui.context);
        seek.setContentDescription("音频进度");
        seek.setProgressTintList(android.content.res.ColorStateList.valueOf(ui.colors.primary));
        seek.setThumbTintList(android.content.res.ColorStateList.valueOf(ui.colors.primary));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar view, int position, boolean fromUser) {
                if (!fromUser) return;
                if (dragging) showTime(position);
                else audio.seek(position);
            }

            @Override public void onStartTrackingTouch(SeekBar view) { dragging = true; }

            @Override public void onStopTrackingTouch(SeekBar view) {
                dragging = false;
                audio.seek(view.getProgress());
            }
        });
        if (compact) {
            seek.setPaddingRelative(ui.dp(16), 0, ui.dp(16), 0);
            LinearLayout progressRow = ui.row();
            progressRow.setGravity(Gravity.CENTER_VERTICAL);
            progressRow.addView(seek, new LayoutParams(0, ui.dp(48), 1));
            subtitle.setPaddingRelative(0, 0, ui.dp(12), 0);
            progressRow.addView(subtitle, new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT));
            progressPopup = new PopupWindow(progressRow, LayoutParams.MATCH_PARENT, ui.dp(48), true);
            progressPopup.setOnDismissListener(() -> dragging = false);
            progressPopup.setBackgroundDrawable(ui.shape(ui.colors.surface, ui.colors.border, 12));
            progressPopup.setOutsideTouchable(true);
            progressPopup.setElevation(ui.dp(4));
        } else {
            progressPopup = null;
            addView(seek, new LayoutParams(LayoutParams.MATCH_PARENT, ui.dp(48)));
        }
        setVisibility(GONE);
    }

    private void toggleProgress() {
        if (progressPopup.isShowing()) {
            progressPopup.dismiss();
        } else {
            progressPopup.setWidth(getWidth());
            progressPopup.showAsDropDown(this, 0, -getHeight() - ui.dp(48), Gravity.START);
        }
    }

    @Override
    protected void onDetachedFromWindow() {
        if (progressPopup != null) progressPopup.dismiss();
        super.onDetachedFromWindow();
    }

    private ImageButton button(LinearLayout row, Icon icon, String label, Runnable action) {
        ImageButton button = ui.iconButton(icon, label, view -> action.run());
        row.addView(button, new LayoutParams(ui.dp(48), ui.dp(48)));
        return button;
    }

    void render() {
        setVisibility(audio.active() ? VISIBLE : GONE);
        if (!audio.active()) {
            if (progressPopup != null) progressPopup.dismiss();
            return;
        }
        String status = audio.status();
        String trackTitle = audio.title();
        String barTitle = progressPopup != null && !status.isEmpty() ? status + " · " + trackTitle : trackTitle;
        if (!TextUtils.equals(title.getText(), barTitle)) title.setText(barTitle);
        if (audio.artwork() != null) {
            cover.clearColorFilter();
            cover.setImageBitmap(audio.artwork());
        } else {
            cover.setImageDrawable(Icon.AUDIO.drawable(ui.context, ui.dp(22)));
            cover.setColorFilter(ui.colors.muted);
        }
        play.setEnabled(audio.ready());
        play.setContentDescription(audio.playing() ? "暂停" : "播放");
        play.setTooltipText(play.getContentDescription());
        play.setImageDrawable((audio.playing() ? Icon.PAUSE : Icon.PLAY).drawable(ui.context, ui.dp(20)));
        previous.setVisibility(audio.canSkip(-1) ? VISIBLE : GONE);
        next.setVisibility(audio.canSkip(1) ? VISIBLE : GONE);
        seek.setEnabled(audio.ready() && audio.duration() > 0);
        seek.setMax(Math.max(1, audio.duration()));
        if (!dragging) {
            seek.setProgress(audio.position());
            if (status.isEmpty() || progressPopup != null) showTime(audio.position());
            else subtitle.setText(status);
        }
    }

    private void showTime(int position) {
        subtitle.setText(MediaPlaybackView.formatTime(position) + " / " + MediaPlaybackView.formatTime(audio.duration()));
    }
}
