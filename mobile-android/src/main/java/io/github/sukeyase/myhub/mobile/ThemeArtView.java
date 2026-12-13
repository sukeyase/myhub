package io.github.sukeyase.myhub.mobile;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapRegionDecoder;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.util.LruCache;
import android.view.View;

import java.io.IOException;
import java.io.InputStream;

import io.github.sukeyase.myhub.mobile.RoleSceneCrop.Frame;

final class ThemeArtView extends View {
    private static final LruCache<String, Bitmap> SCENES = new LruCache<String, Bitmap>(16 * 1024 * 1024) {
        @Override protected int sizeOf(String key, Bitmap value) {
            return value.getAllocationByteCount();
        }
    };
    private final int resource;
    private final int wash;
    private final String theme;
    private final Frame frame;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final RectF destination = new RectF();
    private Shader blend;
    private int titleRight;
    private boolean decoded;
    private Bitmap scene;

    ThemeArtView(MobileUi ui, String theme, boolean dark, Frame frame) {
        super(ui.context);
        this.frame = frame;
        this.theme = theme;
        resource = drawableFor(theme, dark);
        wash = MobilePalette.of(theme, dark).background;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    static ThemeArtView vignette(MobileUi ui, String theme, boolean dark) {
        ThemeArtView art = new ThemeArtView(ui, theme, dark, Frame.VIGNETTE);
        art.setBackground(ui.shape(MobilePalette.of(theme, dark).background, android.graphics.Color.TRANSPARENT, 10));
        art.setClipToOutline(true);
        return art;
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

    void setTitleRight(int right) {
        if (titleRight == right) return;
        titleRight = right;
        updateBlend();
        invalidate();
    }

    @Override
    protected void onSizeChanged(int width, int height, int previousWidth, int previousHeight) {
        int artWidth = Math.round(RoleSceneCrop.artWidth(frame, width, height));
        destination.set(width - artWidth, 0, width, height);
        scene = null;
        decoded = false;
        updateBlend();
    }

    private void updateBlend() {
        if (frame == Frame.PREVIEW || frame == Frame.VIGNETTE || destination.isEmpty()) return;
        float start = Math.max(destination.left, titleRight);
        float end = Math.max(start + 1, destination.left + destination.width() * RoleSceneCrop.fadeEnd(frame));
        blend = new LinearGradient(start, 0, end, 0, wash, wash & 0x00FFFFFF, Shader.TileMode.CLAMP);
    }

    private Bitmap decodeScene() {
        int artWidth = Math.round(destination.width());
        int artHeight = Math.round(destination.height());
        String key = resource + ":" + frame + ":" + artWidth + ":" + artHeight;
        Bitmap cached = SCENES.get(key);
        if (cached != null) return cached;
        try (InputStream stream = getResources().openRawResource(resource)) {
            BitmapRegionDecoder decoder = BitmapRegionDecoder.newInstance(stream, false);
            if (decoder == null) return null;
            try {
                RoleSceneCrop crop = RoleSceneCrop.of(theme, frame, decoder.getWidth(), decoder.getHeight(),
                        destination.width() / destination.height());
                Rect region = new Rect(crop.left, crop.top, crop.left + crop.width, crop.top + crop.height);
                BitmapFactory.Options options = new BitmapFactory.Options();
                if (crop.width >= artWidth * 2 && crop.height >= artHeight * 2) options.inSampleSize = 2;
                Bitmap bitmap = decoder.decodeRegion(region, options);
                if (bitmap != null) SCENES.put(key, bitmap);
                return bitmap;
            } finally {
                decoder.recycle();
            }
        } catch (IOException ignored) {
            return null;
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        paint.setColor(wash);
        canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
        if (destination.isEmpty()) return;
        if (!decoded) {
            decoded = true;
            scene = decodeScene();
        }
        if (scene == null) return;
        canvas.drawBitmap(scene, null, destination, paint);
        if (blend != null) {
            paint.setShader(blend);
            canvas.drawRect(destination, paint);
            paint.setShader(null);
        }
    }
}
