package io.github.sukeyase.myhub.mobile;

import android.graphics.drawable.Drawable;

final class RoleCategoryArt {
    private RoleCategoryArt() {}

    static Drawable drawable(MobileUi ui, String type) {
        String category;
        switch (type) {
            case "games": category = "game"; break;
            case "novel": category = "novel"; break;
            case "singleImage": category = "single_image"; break;
            case "video": category = "video"; break;
            default: return null;
        }
        String name = "myhub_category_" + ui.colors.pack + "_" + category;
        int id = ui.context.getResources().getIdentifier(name, "drawable", ui.context.getPackageName());
        if (id == 0) return null;
        Drawable art = ui.context.getDrawable(id).mutate();
        int size = ui.dp(34);
        art.setBounds(0, 0, size, size);
        return art;
    }
}
