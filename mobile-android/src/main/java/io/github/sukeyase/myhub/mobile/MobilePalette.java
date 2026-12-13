package io.github.sukeyase.myhub.mobile;

import android.graphics.Color;

final class MobilePalette {
    final int background, surface, popover, input, border, inputBorder, ink, muted, primary;
    final int onPrimary, primarySoft, accentText, activeSurface, error, errorSurface;
    final int editorialAccent;
    final String pack;

    private MobilePalette(
            String pack, boolean dark, int background, int surface, int popover, int input,
            int border, int ink, int muted, int primary, int onPrimary,
            int primaryPercent, int darkInputBorder, int editorialAccent) {
        this.pack = pack;
        this.background = background;
        this.surface = surface;
        this.popover = popover;
        this.input = mix(surface, input, 70);
        this.border = border;
        this.inputBorder = dark ? darkInputBorder : mix(surface, muted, 42);
        this.ink = ink;
        this.muted = muted;
        this.primary = primary;
        this.editorialAccent = editorialAccent;
        this.onPrimary = onPrimary;
        this.primarySoft = mix(surface, primary, primaryPercent);
        this.accentText = mix(ink, primary, 40);
        this.activeSurface = mix(surface, primary, primaryPercent + 7);
        this.error = dark ? 0xFFFFB6AA : 0xFF943B2F;
        this.errorSurface = mix(surface, error, 16);
    }

    // Theme roles follow the desktop A/B/D palettes, with mobile artwork accents.
    static MobilePalette of(String pack, boolean dark) {
        switch (pack) {
            case "a":
                return dark
                        ? new MobilePalette("a", true, 0xFF172833, 0xFF203542, 0xFF294451, 0xFF203542,
                                0xFF3C5A6C, 0xFFE7F3FB, 0xFFB4CEDD, 0xFF91C8E0, 0xFF142632, 15, 0xFF638498, 0xFFFFA5A8)
                        : new MobilePalette("a", false, 0xFFEDF5FF, 0xFFF6FAFF, 0xFFEDF8FD, 0xFFFFFFFF,
                                0x3D6AA2C1, 0xFF213C5B, 0xFF547486, 0xFF2D718D, Color.WHITE, 14, 0, 0xFFAB2734);
            case "d":
                return dark
                        ? new MobilePalette("d", true, 0xFF202638, 0xFF2B3349, 0xFF37425B, 0xFF2B3349,
                                0xFF4D5B7B, 0xFFEDF0FC, 0xFFC2CBE2, 0xFFA9C4F4, 0xFF20283B, 15, 0xFF7384A8, 0xFFC6BEFF)
                        : new MobilePalette("d", false, 0xFFF2F4FB, 0xFFFFFDF9, 0xFFE9EDF7, 0xFFFFFDF9,
                                0x3B7789AE, 0xFF2B3C58, 0xFF606B80, 0xFF496EAF, Color.WHITE, 16, 0, 0xFF525A97);
            default:
                return dark
                        ? new MobilePalette("b", true, 0xFF252A23, 0xFF30372C, 0xFF3D4537, 0xFF30372C,
                                0xFF505B47, 0xFFEEF0E6, 0xFFC4CCBA, 0xFFB7C3A4, 0xFF22291E, 15, 0xFF78856B, 0xFFCAD8B2)
                        : new MobilePalette("b", false, 0xFFF4F0E8, 0xFFF4EEE3, 0xFFF6F0E5, 0xFFE7E0D4,
                                0x336F6757, 0xFF283E31, 0xFF51594B, 0xFF60745E, Color.WHITE, 16, 0, 0xFF3C6349);
        }
    }

    static int mix(int base, int color, int percent) {
        int basePercent = 100 - percent;
        return Color.rgb(
                (Color.red(base) * basePercent + Color.red(color) * percent) / 100,
                (Color.green(base) * basePercent + Color.green(color) * percent) / 100,
                (Color.blue(base) * basePercent + Color.blue(color) * percent) / 100);
    }
}
