package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.view.View;

final class IconView extends View {
    enum Icon {
        HOME(R.drawable.myhub_home),
        SETTINGS(R.drawable.myhub_settings),
        PALETTE(R.drawable.myhub_palette),
        NEXT(R.drawable.myhub_chevron_right),
        DOWN(R.drawable.myhub_chevron_down),
        LIBRARY(R.drawable.myhub_resource_view),
        CATEGORIES(R.drawable.myhub_category_center),
        SEARCH(R.drawable.myhub_search),
        FAVORITES(R.drawable.myhub_favorites),
        STAR_FILLED(R.drawable.myhub_star_filled),
        STAR_OUTLINE(R.drawable.myhub_star_outline),
        PLAY(R.drawable.myhub_play),
        PAUSE(R.drawable.myhub_pause),
        LINK(R.drawable.myhub_link),
        DEVICE(R.drawable.myhub_window),
        GAME(R.drawable.myhub_game),
        SOFTWARE(R.drawable.myhub_software),
        MANGA(R.drawable.myhub_manga),
        IMAGE(R.drawable.myhub_single_image),
        VIDEO(R.drawable.myhub_video),
        FOLDER(R.drawable.myhub_folder_open),
        NOVEL(R.drawable.myhub_novel),
        WEBSITE(R.drawable.myhub_website),
        AUDIO(R.drawable.myhub_audio),
        OTHER(R.drawable.myhub_other),
        REFRESH(R.drawable.myhub_refresh),
        BACK(R.drawable.myhub_chevron_left);

        private final int resource;

        Icon(int resource) {
            this.resource = resource;
        }

        Drawable drawable(Context context, int size) {
            Drawable drawable = context.getDrawable(resource).mutate();
            drawable.setBounds(0, 0, size, size);
            drawable.setAutoMirrored(this == BACK || this == NEXT);
            return drawable;
        }

        static Icon forResourceType(String type) {
            switch (type) {
                case "": return CATEGORIES;
                case "games": return GAME;
                case "software": return SOFTWARE;
                case "manga": return MANGA;
                case "singleImage": return IMAGE;
                case "video": return VIDEO;
                case "videoFolder":
                case "audioFolder": return FOLDER;
                case "novel": return NOVEL;
                case "website": return WEBSITE;
                case "audio": return AUDIO;
                default: return OTHER;
            }
        }
    }

    private final Drawable drawable;
    private final int size;
    private int color;

    IconView(Context context, Icon icon, int color, int size) {
        super(context);
        this.size = Math.round(size * getResources().getDisplayMetrics().density);
        this.color = color;
        drawable = icon.drawable(context, this.size);
        drawable.setTint(color);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void setColor(int color) {
        if (this.color == color) return;
        this.color = color;
        drawable.setTint(color);
        invalidate();
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        int left = (w - size) / 2;
        int top = (h - size) / 2;
        drawable.setBounds(left, top, left + size, top + size);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        drawable.draw(canvas);
    }
}
