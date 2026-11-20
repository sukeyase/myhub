package io.github.sukeyase.myhub.mobile;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.InsetDrawable;
import android.os.Build;
import android.widget.Button;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;

import java.util.function.IntConsumer;

import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class CategoryFilterView extends HorizontalScrollView {
    private final Button[] choices;
    private int selectedIndex;
    private boolean revealSelection = true;

    CategoryFilterView(MobileUi ui, IntConsumer onSelect) {
        super(ui.context);
        setHorizontalScrollBarEnabled(true);
        setScrollbarFadingEnabled(true);
        setScrollBarDefaultDelayBeforeFade(800);
        setScrollBarStyle(SCROLLBARS_INSIDE_OVERLAY);
        setScrollBarSize(ui.dp(2));
        if (Build.VERSION.SDK_INT >= 29) {
            setHorizontalScrollbarThumbDrawable(ui.shape(ui.colors.primary, Color.TRANSPARENT, 2));
            setHorizontalScrollbarTrackDrawable(ui.shape(ui.colors.border, Color.TRANSPARENT, 2));
        }

        choices = new Button[MobileModel.TYPES.length];
        LinearLayout strip = ui.row();
        ColorStateList labelColors = new ColorStateList(
                new int[][] { new int[] { android.R.attr.state_selected }, new int[0] },
                new int[] { ui.colors.accentText, ui.colors.muted });
        for (int index = 0; index < choices.length; index++) {
            int option = index;
            Button choice = ui.button(MobileModel.TYPE_LABELS[index], false, view -> {
                if (selectedIndex != option) onSelect.accept(option);
            });
            choice.setMinWidth(ui.dp(48));
            choice.setMinimumWidth(ui.dp(48));
            choice.setTextSize(14);
            choice.setTextColor(labelColors);
            choice.setBackground(new InsetDrawable(ui.toggleBackground(
                    Color.TRANSPARENT, Color.TRANSPARENT, ui.colors.primary, 14),
                    0, ui.dp(5), 0, ui.dp(5)));
            choice.setPaddingRelative(ui.dp(12), ui.dp(7), ui.dp(12), ui.dp(7));
            choice.setSingleLine(true);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(WRAP, WRAP);
            if (index > 0) params.setMarginStart(ui.dp(3));
            strip.addView(choice, params);
            choices[index] = choice;
        }
        addView(strip, new LayoutParams(WRAP, WRAP));
    }

    void render(int selected, boolean enabled) {
        if (selectedIndex != selected) {
            selectedIndex = selected;
            revealSelection = true;
            requestLayout();
        }
        for (int index = 0; index < choices.length; index++) {
            Button choice = choices[index];
            boolean active = index == selected;
            choice.setEnabled(enabled);
            if (choice.isSelected() != active) {
                choice.setSelected(active);
                choice.setTypeface(active ? MEDIUM : null);
            }
        }
    }

    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        super.onLayout(changed, left, top, right, bottom);
        if (!revealSelection || getWidth() == 0) return;
        revealSelection = false;
        Button selected = choices[selectedIndex];
        if (selected.getLeft() < getScrollX()) scrollTo(selected.getLeft(), 0);
        else if (selected.getRight() > getScrollX() + getWidth()) {
            scrollTo(selected.getRight() - getWidth(), 0);
        }
    }
}
