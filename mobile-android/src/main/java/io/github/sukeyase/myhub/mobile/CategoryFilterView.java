package io.github.sukeyase.myhub.mobile;

import android.graphics.Color;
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

    CategoryFilterView(MobileUi ui, String[] labels, IntConsumer onSelect) {
        super(ui.context);
        setHorizontalScrollBarEnabled(true);
        setScrollbarFadingEnabled(false);
        setScrollBarStyle(SCROLLBARS_INSIDE_INSET);
        setScrollBarSize(ui.dp(3));
        setPadding(0, 0, 0, ui.dp(2));
        if (Build.VERSION.SDK_INT >= 29) {
            setHorizontalScrollbarThumbDrawable(ui.shape(ui.colors.primary, Color.TRANSPARENT, 2));
            setHorizontalScrollbarTrackDrawable(ui.shape(ui.colors.popover, Color.TRANSPARENT, 2));
        }

        choices = new Button[labels.length];
        LinearLayout strip = ui.row();
        for (int index = 0; index < labels.length; index++) {
            int option = index;
            Button choice = ui.button(labels[index], false, view -> {
                if (selectedIndex != option) onSelect.accept(option);
            });
            choice.setMinWidth(ui.dp(48));
            choice.setMinimumWidth(ui.dp(48));
            choice.setBackground(ui.toggleBackground(
                    ui.colors.surface, ui.colors.border, ui.colors.primary, 8));
            choice.setPaddingRelative(ui.dp(9), ui.dp(7), ui.dp(9), ui.dp(7));
            LinearLayout.LayoutParams chipParams = new LinearLayout.LayoutParams(WRAP, WRAP);
            if (index + 1 < labels.length) chipParams.setMarginEnd(ui.dp(6));
            strip.addView(choice, chipParams);
            choices[index] = choice;
        }
        addView(strip, new LayoutParams(WRAP, WRAP));
    }

    void render(int selected, boolean enabled) {
        selectedIndex = selected;
        for (int index = 0; index < choices.length; index++) {
            Button choice = choices[index];
            boolean active = index == selected;
            choice.setEnabled(enabled);
            choice.setSelected(active);
            choice.setTypeface(active ? MEDIUM : null);
        }
    }

    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        super.onLayout(changed, left, top, right, bottom);
        if (!revealSelection) return;
        revealSelection = false;
        Button selected = choices[selectedIndex];
        if (selected.getLeft() < getScrollX()) scrollTo(selected.getLeft(), 0);
        else if (selected.getRight() > getScrollX() + getWidth()) {
            scrollTo(selected.getRight() - getWidth(), 0);
        }
    }
}
