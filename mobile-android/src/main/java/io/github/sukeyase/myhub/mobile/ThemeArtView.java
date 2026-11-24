package io.github.sukeyase.myhub.mobile;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.Drawable;
import android.view.View;

final class ThemeArtView extends View {
    private final Drawable art;
    private final boolean dark;
    private final int wash;
    private final float density;
    private final Path diagonal = new Path();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int titleRight;
    private int titleBottom;

    ThemeArtView(MobileUi ui, String theme, boolean dark) {
        super(ui.context);
        this.dark = dark;
        wash = ui.colors.background;
        density = getResources().getDisplayMetrics().density;
        art = ui.context.getDrawable(drawableFor(theme, dark));
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    static int drawableFor(String theme, boolean dark) {
        switch (theme) {
            case "a":
                return dark ? R.drawable.myhub_theme_a_night : R.drawable.myhub_theme_a_day;
            case "d":
                return dark ? R.drawable.myhub_theme_d_night : R.drawable.myhub_theme_d_day;
            default:
                return dark ? R.drawable.myhub_theme_b_night : R.drawable.myhub_theme_b_day;
        }
    }

    @Override
    protected void onSizeChanged(int width, int height, int previousWidth, int previousHeight) {
        updateDiagonal(width, height);

        int artWidth = art.getIntrinsicWidth();
        int artHeight = art.getIntrinsicHeight();
        float scale = Math.max((float) width / artWidth, (float) height / artHeight);
        int renderWidth = Math.round(artWidth * scale);
        int renderHeight = Math.round(artHeight * scale);
        int topCrop = Math.round((height - renderHeight) * .53f);
        art.setBounds(width - renderWidth, topCrop, width, topCrop + renderHeight);
    }

    void setTitleBounds(int right, int bottom) {
        titleRight = right;
        titleBottom = bottom;
        updateDiagonal(getWidth(), getHeight());
        invalidate();
    }

    private void updateDiagonal(int width, int height) {
        float top = 5 * density;
        float diagonalEnd = Math.min(height, Math.max(height * .78f, titleBottom + 16 * density));
        float clearance = Math.min(width, titleRight + 8 * density);
        float clearanceY = Math.min(diagonalEnd, titleBottom);
        float diagonalWidth = width * .43f;
        if (titleRight > 0) {
            float fraction = (diagonalEnd - clearanceY) / Math.max(1, diagonalEnd - top);
            diagonalWidth = Math.min(width, Math.max(diagonalWidth, clearance / Math.max(.01f, fraction)));
        }
        diagonal.reset();
        diagonal.moveTo(diagonalWidth, top);
        diagonal.lineTo(width, top);
        diagonal.lineTo(width, height);
        diagonal.lineTo(0, height);
        diagonal.lineTo(0, diagonalEnd);
        diagonal.close();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.save();
        canvas.clipPath(diagonal);
        art.draw(canvas);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor((wash & 0x00FFFFFF) | (dark ? 0x25000000 : 0x08000000));
        canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
        canvas.restore();
        paint.setStyle(Paint.Style.STROKE);
        paint.setColor(dark ? 0x605F7996 : Color.WHITE);
        paint.setStrokeWidth(density);
        canvas.drawPath(diagonal, paint);
    }
}
