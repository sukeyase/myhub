package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;

final class IconView extends View {
    enum Icon { LIBRARY, SEARCH, LINK, DEVICE, GAME, BOOK, IMAGE, VIDEO, AUDIO, WEB, BOX, CHEVRON }

    private final Icon icon;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final float size;

    IconView(Context context, Icon icon, int color, int size) {
        super(context);
        this.icon = icon;
        this.size = size * getResources().getDisplayMetrics().density;
        paint.setColor(color);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeWidth(1.7f);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void setColor(int color) {
        if (paint.getColor() == color) return;
        paint.setColor(color);
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.save();
        canvas.translate((getWidth() - size) / 2, (getHeight() - size) / 2);
        canvas.scale(size / 24f, size / 24f);
        switch (icon) {
            case LIBRARY:
                canvas.drawRoundRect(4, 4, 8.5f, 20, 1, 1, paint);
                canvas.drawRoundRect(11, 4, 15.5f, 20, 1, 1, paint);
                canvas.drawLine(18, 5, 21, 19, paint);
                break;
            case SEARCH:
                canvas.drawCircle(10.5f, 10.5f, 5.5f, paint);
                canvas.drawLine(15, 15, 20, 20, paint);
                break;
            case LINK:
                canvas.save();
                canvas.rotate(-45, 12, 12);
                canvas.drawArc(2, 8, 12, 16, 55, 250, false, paint);
                canvas.drawArc(12, 8, 22, 16, 235, 250, false, paint);
                canvas.drawLine(8.5f, 12, 15.5f, 12, paint);
                canvas.restore();
                break;
            case DEVICE:
                canvas.drawRoundRect(3.5f, 5, 20.5f, 16.5f, 2, 2, paint);
                canvas.drawLine(12, 17, 12, 20, paint);
                canvas.drawLine(8, 20, 16, 20, paint);
                break;
            case GAME:
                canvas.drawRoundRect(3.5f, 7, 20.5f, 17, 4, 4, paint);
                canvas.drawLine(6.5f, 12, 11.5f, 12, paint);
                canvas.drawLine(9, 9.5f, 9, 14.5f, paint);
                canvas.drawPoint(15.5f, 11, paint);
                canvas.drawPoint(17.5f, 13, paint);
                break;
            case BOOK:
                canvas.drawRoundRect(5, 4, 19, 20, 2, 2, paint);
                canvas.drawLine(9, 4, 9, 20, paint);
                canvas.drawLine(12, 9, 16, 9, paint);
                break;
            case IMAGE:
                canvas.drawRoundRect(4, 4, 20, 20, 2, 2, paint);
                canvas.drawCircle(9, 9, 1, paint);
                stroke(canvas, 5, 17, 10, 13, 13, 15, 16, 11, 20, 15);
                break;
            case VIDEO:
                canvas.drawRoundRect(4, 5, 20, 19, 2.5f, 2.5f, paint);
                stroke(canvas, 10, 9, 15, 12, 10, 15, 10, 9);
                break;
            case AUDIO:
                canvas.drawOval(5, 15, 10, 19, paint);
                canvas.drawOval(14, 13, 19, 17, paint);
                stroke(canvas, 10, 17, 10, 7, 19, 5, 19, 15);
                break;
            case WEB:
                canvas.drawCircle(12, 12, 8, paint);
                canvas.drawOval(8.5f, 4, 15.5f, 20, paint);
                canvas.drawLine(4.5f, 12, 19.5f, 12, paint);
                break;
            case BOX:
                canvas.drawRoundRect(4, 6, 20, 19, 2, 2, paint);
                canvas.drawLine(4, 10, 20, 10, paint);
                canvas.drawLine(10, 13.5f, 14, 13.5f, paint);
                break;
            case CHEVRON:
                if (getLayoutDirection() == LAYOUT_DIRECTION_RTL) {
                    canvas.translate(24, 0);
                    canvas.scale(-1, 1);
                }
                stroke(canvas, 9, 6, 15, 12, 9, 18);
                break;
        }
        canvas.restore();
    }

    private void stroke(Canvas canvas, float... coordinates) {
        path.rewind();
        path.moveTo(coordinates[0], coordinates[1]);
        for (int index = 2; index < coordinates.length; index += 2) {
            path.lineTo(coordinates[index], coordinates[index + 1]);
        }
        canvas.drawPath(path, paint);
    }
}
