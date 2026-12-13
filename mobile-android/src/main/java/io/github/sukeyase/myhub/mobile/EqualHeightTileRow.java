package io.github.sukeyase.myhub.mobile;

import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;

final class EqualHeightTileRow extends LinearLayout {
    private final int columns;
    private final int gap;

    EqualHeightTileRow(MobileUi ui, int columns, int gapDp) {
        super(ui.context);
        this.columns = columns;
        gap = ui.dp(gapDp);
        setOrientation(HORIZONTAL);
        setGravity(Gravity.TOP);
        setBaselineAligned(false);
        setWeightSum(columns);
    }

    void addTile(View tile) {
        // A wrap-content row measures the tallest tile, then LinearLayout fills
        // MATCH_PARENT children to that height.
        LayoutParams params = new LayoutParams(0, MATCH, 1);
        if (getChildCount() > 0) params.setMarginStart(gap);
        addView(tile, params);
        // Keep partial rows on the same column widths by reserving trailing gaps.
        setPaddingRelative(0, 0, (columns - getChildCount()) * gap, 0);
    }
}
