package io.github.sukeyase.myhub.mobile;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.Bitmap;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.view.View;

final class ThemeArtView extends View {
    private static final float MAX_CROP_ASPECT = 2.15f;
    private static final int SCENERY_SOURCE_RIGHT = 1100;
    private static final float SCENERY_EXTENSION_TINT = 0.12f;
    private static final float SCENERY_EXTENSION_FADE_DP = 48f;
    private final Drawable art;
    private final Bitmap sceneryCrop;
    private final boolean dark;
    private final int wash;
    private final float density;
    private final Path diagonal = new Path();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint sceneryBitmapPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint sceneryExtensionMask = new Paint();
    private final Paint artRevealMask = new Paint();
    private int titleRight;
    private int titleBottom;
    private int artLeft;
    private Bitmap sceneryExtensionBitmap;
    private float artFadeEnd;
    private Shader sceneryExtension;

    ThemeArtView(MobileUi ui, String theme, boolean dark) {
        super(ui.context);
        this.dark = dark;
        wash = ui.colors.background;
        density = getResources().getDisplayMetrics().density;
        art = ui.context.getDrawable(drawableFor(theme, dark));
        sceneryCrop = createSceneryCrop(art);
        sceneryExtensionMask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
        artRevealMask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    private static Bitmap createSceneryCrop(Drawable artwork) {
        if (!(artwork instanceof BitmapDrawable)) return null;
        Bitmap source = ((BitmapDrawable) artwork).getBitmap();
        int cropRight = Math.min(SCENERY_SOURCE_RIGHT, source.getWidth());
        if (cropRight <= 0 || source.getHeight() <= 0) return null;
        return Bitmap.createBitmap(source, 0, 0, cropRight, source.getHeight());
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
        if (width <= height * MAX_CROP_ASPECT) scale = Math.max((float) width / artWidth, scale);
        int renderWidth = Math.round(artWidth * scale);
        int renderHeight = Math.round(artHeight * scale);
        int topCrop = Math.round((height - renderHeight) * .53f);
        artLeft = width - renderWidth;
        art.setBounds(artLeft, topCrop, width, topCrop + renderHeight);
        if (artLeft > 0 && renderWidth > 0) {
            float artFadeWidth = Math.min(48 * density, renderWidth);
            artFadeEnd = Math.min(width, artLeft + artFadeWidth);
            artRevealMask.setShader(new LinearGradient(artLeft, 0,
                    Math.max(artLeft + 1, artFadeEnd), 0,
                    Color.TRANSPARENT, Color.BLACK, Shader.TileMode.CLAMP));
            float extensionFadeStart = Math.max(0, artLeft - SCENERY_EXTENSION_FADE_DP * density);
            sceneryExtensionMask.setShader(new LinearGradient(extensionFadeStart, 0,
                    Math.max(extensionFadeStart + 1, artLeft), 0,
                    Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP));
            sceneryExtensionBitmap = sceneryCrop == null ? null
                    : createSoftExtension(sceneryCrop, artLeft, height, wash, density);
            int sky = blendWithWash(sampleArtwork(0.5f, 0.16f), wash, 0.72f);
            int horizon = blendWithWash(sampleArtwork(0.56f, 0.54f), wash, 0.78f);
            int foreground = blendWithWash(sampleArtwork(0.52f, 0.87f), wash, 0.66f);
            sceneryExtension = new LinearGradient(0, 0, 0, height,
                    new int[] { sky, horizon, foreground }, new float[] { 0f, 0.54f, 1f },
                    Shader.TileMode.CLAMP);
        } else {
            sceneryExtensionBitmap = null;
            artFadeEnd = 0;
            sceneryExtensionMask.setShader(null);
            artRevealMask.setShader(null);
            sceneryExtension = null;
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
        paint.setShader(sceneryExtension);
        canvas.drawRect(0, 0, getWidth(), height, paint);
        paint.setShader(null);

        if (sceneryExtensionBitmap != null) {
            int extension = canvas.saveLayer(0, 0, artLeft, height, null);
            canvas.drawBitmap(sceneryExtensionBitmap, 0, 0, sceneryBitmapPaint);
            canvas.drawRect(0, 0, artLeft, height, sceneryExtensionMask);
            canvas.restoreToCount(extension);
        }

        int reveal = canvas.saveLayer(artLeft, 0, artFadeEnd, height, null);
        canvas.clipRect(artLeft, 0, artFadeEnd, height);
        art.draw(canvas);
        canvas.drawRect(artLeft, 0, artFadeEnd, height, artRevealMask);
        canvas.restoreToCount(reveal);

        canvas.save();
        canvas.clipRect(artFadeEnd, 0, getWidth(), height);
        art.draw(canvas);
        canvas.restore();
    }

    private static Bitmap createSoftExtension(Bitmap scenery, int width, int height,
                                              int wash, float density) {
        if (width <= 0 || height <= 0) return null;
        Bitmap extension = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(extension);
        Paint sourcePaint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
        float destinationAspect = (float) width / height;
        float sourceAspect = (float) scenery.getWidth() / scenery.getHeight();
        int cropWidth = scenery.getWidth();
        int cropHeight = scenery.getHeight();
        int cropLeft = 0;
        int cropTop = 0;
        if (destinationAspect >= sourceAspect) {
            cropHeight = Math.max(1, Math.min(scenery.getHeight(),
                    Math.round(scenery.getWidth() / destinationAspect)));
            cropTop = bestSceneryBandTop(scenery, cropHeight);
        } else {
            cropWidth = Math.max(1, Math.min(scenery.getWidth(),
                    Math.round(scenery.getHeight() * destinationAspect)));
        }
        Rect source = new Rect(cropLeft, cropTop, cropLeft + cropWidth, cropTop + cropHeight);
        Rect destination = new Rect(0, 0, width, height);
        canvas.drawBitmap(scenery, source, destination, sourcePaint);
        Paint tintPaint = new Paint();
        tintPaint.setColor(Color.argb(Math.round(SCENERY_EXTENSION_TINT * 255f),
                Color.red(wash), Color.green(wash), Color.blue(wash)));
        canvas.drawRect(0, 0, width, height, tintPaint);
        return extension;
    }

    private static int bestSceneryBandTop(Bitmap scenery, int bandHeight) {
        int width = scenery.getWidth();
        int height = scenery.getHeight();
        int maximumTop = Math.max(0, height - bandHeight);
        if (maximumTop == 0) return 0;
        int sampleStepX = Math.max(1, width / 128);
        int sampleStepY = Math.max(1, bandHeight / 16);
        int candidateStep = Math.max(1, bandHeight / 6);
        double bestVariance = -1;
        int bestTop = maximumTop / 2;
        for (int top = 0; ; top = Math.min(maximumTop, top + candidateStep)) {
            double total = 0;
            double totalSquared = 0;
            int count = 0;
            for (int y = top; y < top + bandHeight; y += sampleStepY) {
                for (int x = 0; x < width; x += sampleStepX) {
                    int pixel = scenery.getPixel(x, y);
                    double luminance = Color.red(pixel) * .2126
                            + Color.green(pixel) * .7152 + Color.blue(pixel) * .0722;
                    total += luminance;
                    totalSquared += luminance * luminance;
                    count++;
                }
            }
            double mean = total / count;
            double variance = totalSquared / count - mean * mean;
            if (variance > bestVariance) {
                bestVariance = variance;
                bestTop = top;
            }
            if (top == maximumTop) break;
        }
        return bestTop;
    }

    private int sampleArtwork(float x, float y) {
        if (!(art instanceof BitmapDrawable)) return wash;
        Bitmap bitmap = ((BitmapDrawable) art).getBitmap();
        int pixelX = Math.max(0, Math.min(bitmap.getWidth() - 1, Math.round(bitmap.getWidth() * x)));
        int pixelY = Math.max(0, Math.min(bitmap.getHeight() - 1, Math.round(bitmap.getHeight() * y)));
        return bitmap.getPixel(pixelX, pixelY);
    }

    private static int blendWithWash(int color, int wash, float washAmount) {
        float sourceAmount = 1f - washAmount;
        return Color.rgb(
                Math.round(Color.red(color) * sourceAmount + Color.red(wash) * washAmount),
                Math.round(Color.green(color) * sourceAmount + Color.green(wash) * washAmount),
                Math.round(Color.blue(color) * sourceAmount + Color.blue(wash) * washAmount));
    }
}
