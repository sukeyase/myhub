package io.github.sukeyase.myhub.mobile;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;

final class ThemeArtView extends View {
    private static final float MAX_CROP_ASPECT = 2.15f;
    private final Drawable art;
    private final Drawable scenery;
    private final boolean dark;
    private final int wash;
    private final float density;
    private final Path diagonal = new Path();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint artworkMask = new Paint();
    private int titleRight;
    private int titleBottom;
    private int artLeft;
    private float fadeEnd;

    ThemeArtView(MobileUi ui, String theme, boolean dark) {
        super(ui.context);
        this.dark = dark;
        wash = ui.colors.background;
        density = getResources().getDisplayMetrics().density;
        art = ui.context.getDrawable(drawableFor(theme, dark));
        scenery = art.getConstantState().newDrawable(getResources()).mutate();
        artworkMask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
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
        float scale = (float) height / artHeight;
        // Wide headers keep the full height of the figure beside the diagonal panel.
        if (width <= height * MAX_CROP_ASPECT) scale = Math.max((float) width / artWidth, scale);
        int renderWidth = Math.round(artWidth * scale);
        int renderHeight = Math.round(artHeight * scale);
        int topCrop = Math.round((height - renderHeight) * .53f);
        artLeft = width - renderWidth;
        art.setBounds(artLeft, topCrop, width, topCrop + renderHeight);
        if (artLeft > 0 && renderWidth > 0) {
            fadeEnd = artLeft + Math.min(72 * density, renderWidth * .26f);
            artworkMask.setShader(new LinearGradient(artLeft, 0, fadeEnd, 0,
                    Color.TRANSPARENT, Color.BLACK, Shader.TileMode.CLAMP));
            // The left two-thirds of each bundled illustration contain scenery only.
            float sceneryScale = Math.max(fadeEnd / (artWidth * (2f / 3)), (float) height / artHeight);
            int sceneryHeight = Math.round(artHeight * sceneryScale);
            int sceneryTop = Math.round((height - sceneryHeight) * .66f);
            scenery.setBounds(0, sceneryTop, Math.round(artWidth * sceneryScale), sceneryTop + sceneryHeight);
        }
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
        paint.setStyle(Paint.Style.FILL);
        if (artLeft > 0) drawWideArtwork(canvas);
        else art.draw(canvas);
        paint.setColor((wash & 0x00FFFFFF) | (dark ? 0x25000000 : 0x08000000));
        canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
        canvas.restore();
        paint.setStyle(Paint.Style.STROKE);
        paint.setColor(dark ? 0x605F7996 : Color.WHITE);
        paint.setStrokeWidth(density);
        canvas.drawPath(diagonal, paint);
    }

    private void drawWideArtwork(Canvas canvas) {
        int height = getHeight();
        int backdrop = canvas.save();
        canvas.clipRect(0, 0, fadeEnd, height);
        scenery.draw(canvas);
        paint.setColor((wash & 0x00FFFFFF) | (dark ? 0x35000000 : 0x22000000));
        canvas.drawRect(0, 0, fadeEnd, height, paint);
        canvas.restoreToCount(backdrop);

        int foreground = canvas.saveLayer(artLeft, 0, getWidth(), height, null);
        art.draw(canvas);
        canvas.drawRect(artLeft, 0, fadeEnd, height, artworkMask);
        canvas.restoreToCount(foreground);
    }
}
