package io.github.sukeyase.myhub.mobile;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;

/** Small, non-interactive accent used with the existing navigation and status labels. */
final class RoleThemeDecoration extends Drawable {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path silhouette = new Path();

    RoleThemeDecoration(MobilePalette palette) {
        paint.setColor(palette.editorialAccent);
        switch (palette.pack) {
            case "a":
                silhouette.moveTo(13, 2);
                silhouette.lineTo(18, 9);
                silhouette.lineTo(11, 22);
                silhouette.lineTo(6, 15);
                silhouette.close();
                silhouette.moveTo(5, 3);
                silhouette.lineTo(8, 6);
                silhouette.lineTo(4, 11);
                silhouette.close();
                break;
            case "d":
                silhouette.moveTo(12, 10);
                silhouette.cubicTo(4, 9, 4, 2, 8, 3);
                silhouette.cubicTo(10, 3, 11, 6, 12, 10);
                silhouette.cubicTo(13, 6, 14, 3, 16, 3);
                silhouette.cubicTo(20, 2, 20, 9, 12, 10);
                silhouette.close();
                silhouette.addOval(4, 13, 20, 20, Path.Direction.CW);
                silhouette.addOval(7, 15, 17, 18, Path.Direction.CCW);
                break;
            default:
                silhouette.moveTo(6, 21);
                silhouette.lineTo(6, 6);
                silhouette.quadTo(6, 3, 9, 3);
                silhouette.lineTo(15, 3);
                silhouette.quadTo(18, 3, 18, 6);
                silhouette.lineTo(18, 21);
                silhouette.lineTo(12, 17);
                silhouette.close();
        }
    }

    @Override
    public void draw(Canvas canvas) {
        Rect bounds = getBounds();
        float size = Math.min(bounds.width(), bounds.height());
        canvas.save();
        canvas.translate(bounds.exactCenterX() - size / 2, bounds.exactCenterY() - size / 2);
        canvas.scale(size / 24, size / 24);
        canvas.drawPath(silhouette, paint);
        canvas.restore();
    }

    @Override public void setAlpha(int alpha) {
        paint.setAlpha(alpha);
        invalidateSelf();
    }

    @Override public void setColorFilter(ColorFilter filter) {
        paint.setColorFilter(filter);
        invalidateSelf();
    }

    @Override public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }
}

