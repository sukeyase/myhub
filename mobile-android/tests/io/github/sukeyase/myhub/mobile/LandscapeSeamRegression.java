package io.github.sukeyase.myhub.mobile;

import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

/** Pixel-level check of the bounded artwork reveal at the wide-home image seam. */
public final class LandscapeSeamRegression {
    private static final int VIEW_WIDTH = 2726;
    private static final int VIEW_HEIGHT = 294;
    private static final float DENSITY = 490f / 160f;
    private static final float MAX_CROP_ASPECT = 2.15f;
    private static final float ART_REVEAL_DP = 48f;
    private static final String[] THEMES = { "a", "b", "d" };

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Pass the desktop project root");
        Path desktopRoot = Paths.get(args[0]);
        verifyProductionFormula();
        System.out.println("Theme   Mode   Old seam median   New seam median   Image edge baseline");
        for (String theme : THEMES) {
            for (boolean dark : new boolean[] { false, true }) {
                verifyTheme(desktopRoot, theme, dark);
            }
        }
        verifyPortraitPath();
        System.out.println("Landscape seam regressions passed: A/B/D day/night, aspect, and portrait path.");
    }

    private static void verifyProductionFormula() throws Exception {
        Path source = Paths.get("src/main/java/io/github/sukeyase/myhub/mobile/ThemeArtView.java");
        String code = new String(Files.readAllBytes(source), StandardCharsets.UTF_8);
        require(code.contains("private static final float MAX_CROP_ASPECT = 2.15f;"),
                "production crop aspect changed without updating this fixture");
        require(code.contains("float artFadeWidth = Math.min(48 * density, renderWidth);"),
                "production artwork reveal width changed without updating this fixture");
        require(code.contains("artRevealMask.setShader(new LinearGradient(artLeft, 0"),
                "production artwork reveal no longer starts at the image's scenery edge");
    }

    private static void verifyTheme(Path desktopRoot, String theme, boolean dark) throws Exception {
        Path manifestPath = desktopRoot.resolve("public/themes/" + theme + "/manifest.json");
        String manifest = new String(Files.readAllBytes(manifestPath), StandardCharsets.UTF_8);
        String mode = dark ? "dark" : "light";
        Matcher asset = Pattern.compile("\"" + mode + "\"\\s*:\\s*\"(raster/[^\"]+\\.png)\"")
                .matcher(manifest);
        require(asset.find(), "missing " + mode + " artwork for theme " + theme);
        BufferedImage bitmap = ImageIO.read(new File(manifestPath.getParent().toFile(), asset.group(1)));
        require(bitmap != null, "unreadable artwork for theme " + theme + " " + mode);
        require(bitmap.getWidth() == 1672 && bitmap.getHeight() == 941,
                "unexpected artwork dimensions for theme " + theme + " " + mode);

        int wash = washColor(theme, dark);
        float scale = (float) VIEW_HEIGHT / bitmap.getHeight();
        if (VIEW_WIDTH <= VIEW_HEIGHT * MAX_CROP_ASPECT) {
            scale = Math.max((float) VIEW_WIDTH / bitmap.getWidth(), scale);
        }
        int renderWidth = Math.round(bitmap.getWidth() * scale);
        int renderHeight = Math.round(bitmap.getHeight() * scale);
        int artLeft = VIEW_WIDTH - renderWidth;
        require(artLeft > 0, "wide fixture did not enter the artwork extension path");
        require(Math.abs((float) renderWidth / renderHeight
                - (float) bitmap.getWidth() / bitmap.getHeight()) < 0.005f,
                "wide artwork was stretched");
        int fadeWidth = Math.min(Math.round(ART_REVEAL_DP * DENSITY), renderWidth);
        int fadeEnd = Math.min(VIEW_WIDTH, artLeft + fadeWidth);
        require(fadeEnd < artLeft + renderWidth,
                "the reveal may not cover the entire character artwork");

        int sky = blendWithWash(sampleArtwork(bitmap, 0.5f, 0.16f), wash, 0.72f);
        int horizon = blendWithWash(sampleArtwork(bitmap, 0.56f, 0.54f), wash, 0.78f);
        int foreground = blendWithWash(sampleArtwork(bitmap, 0.52f, 0.87f), wash, 0.66f);
        List<Integer> oldSeams = new ArrayList<>();
        List<Integer> newSeams = new ArrayList<>();
        List<Integer> sourceEdges = new ArrayList<>();
        for (int y = 0; y < VIEW_HEIGHT; y++) {
            int background = overlayWash(gradientAt(y, sky, horizon, foreground), wash, dark);
            int topCrop = Math.round((VIEW_HEIGHT - renderHeight) * 0.53f);
            float sourceY = ((y - topCrop) + 0.5f) / scale - 0.5f;
            float firstSourceX = 0.5f / scale - 0.5f;
            float secondSourceX = 1.5f / scale - 0.5f;
            int rawFirst = overlayWash(sampleBilinear(bitmap, firstSourceX, sourceY), wash, dark);
            int rawSecond = overlayWash(sampleBilinear(bitmap, secondSourceX, sourceY), wash, dark);
            int oldFirst = overlayWash(sampleBilinear(bitmap, firstSourceX, sourceY), wash, dark);
            oldSeams.add(maxChannelDifference(background, oldFirst));
            sourceEdges.add(maxChannelDifference(rawFirst, rawSecond));

            int leftOfReveal = overlayWash(gradientAt(y, sky, horizon, foreground), wash, dark);
            float firstFraction = clamp((artLeft + 0.5f - artLeft) / fadeWidth);
            int firstImage = sampleBilinear(bitmap, firstSourceX, sourceY);
            int firstRevealed = overlayWash(mix(leftOfReveal, firstImage, firstFraction), wash, dark);
            int firstStep = maxChannelDifference(leftOfReveal, firstRevealed);

            float penultimateX = fadeEnd - 1 + 0.5f;
            float finalFraction = clamp((penultimateX - artLeft) / fadeWidth);
            float penultimateSourceX = ((penultimateX - artLeft) / scale) - 0.5f;
            int penultimateImage = sampleBilinear(bitmap, penultimateSourceX, sourceY);
            int penultimateRevealed = overlayWash(
                    mix(background, penultimateImage, finalFraction), wash, dark);
            float finalSourceX = ((fadeEnd + 0.5f - artLeft) / scale) - 0.5f;
            int finalImage = overlayWash(sampleBilinear(bitmap, finalSourceX, sourceY), wash, dark);
            int lastStep = maxChannelDifference(penultimateRevealed, finalImage);
            newSeams.add(Math.max(firstStep, lastStep));
        }

        double oldMedian = median(oldSeams);
        double newMedian = median(newSeams);
        double sourceMedian = median(sourceEdges);
        require(newMedian < oldMedian * 0.6,
                "the new reveal does not sufficiently reduce the " + theme + " " + mode + " seam");
        require(newMedian <= Math.max(10, sourceMedian + 4),
                "the seam remains sharper than the image's natural edge in " + theme + " " + mode);
        System.out.printf("%-7s %-6s %-16.1f %-16.1f %.1f%n",
                theme.toUpperCase(), dark ? "night" : "day", oldMedian, newMedian, sourceMedian);
        bitmap.flush();
    }

    private static void verifyPortraitPath() {
        int width = 1080;
        int height = 858;
        float scale = (float) height / 941;
        if (width <= height * MAX_CROP_ASPECT) {
            scale = Math.max((float) width / 1672, scale);
        }
        int artLeft = width - Math.round(1672 * scale);
        require(artLeft <= 0, "portrait path unexpectedly uses the wide seam extension");
    }

    private static int washColor(String theme, boolean dark) {
        switch (theme) {
            case "a": return dark ? 0xFF172833 : 0xFFEDF5FF;
            case "d": return dark ? 0xFF202638 : 0xFFF2F4FB;
            default: return dark ? 0xFF252A23 : 0xFFF4F0E8;
        }
    }

    private static int sampleArtwork(BufferedImage bitmap, float x, float y) {
        int pixelX = Math.max(0, Math.min(bitmap.getWidth() - 1, Math.round(bitmap.getWidth() * x)));
        int pixelY = Math.max(0, Math.min(bitmap.getHeight() - 1, Math.round(bitmap.getHeight() * y)));
        return bitmap.getRGB(pixelX, pixelY);
    }

    private static int blendWithWash(int color, int wash, float washAmount) {
        return pack(
                Math.round(channel(color, 16) * (1f - washAmount) + channel(wash, 16) * washAmount),
                Math.round(channel(color, 8) * (1f - washAmount) + channel(wash, 8) * washAmount),
                Math.round(channel(color, 0) * (1f - washAmount) + channel(wash, 0) * washAmount));
    }

    private static int gradientAt(int y, int sky, int horizon, int foreground) {
        float amount = (y + 0.5f) / VIEW_HEIGHT;
        if (amount <= 0.54f) return interpolate(sky, horizon, amount / 0.54f);
        return interpolate(horizon, foreground, (amount - 0.54f) / 0.46f);
    }

    private static int overlayWash(int source, int wash, boolean dark) {
        int alpha = dark ? 0x25 : 0x08;
        float amount = alpha / 255f;
        return pack(
                Math.round(channel(source, 16) * (1f - amount) + channel(wash, 16) * amount),
                Math.round(channel(source, 8) * (1f - amount) + channel(wash, 8) * amount),
                Math.round(channel(source, 0) * (1f - amount) + channel(wash, 0) * amount));
    }

    private static int sampleBilinear(BufferedImage bitmap, double x, double y) {
        x = Math.max(0, Math.min(bitmap.getWidth() - 1, x));
        y = Math.max(0, Math.min(bitmap.getHeight() - 1, y));
        int left = (int) Math.floor(x);
        int top = (int) Math.floor(y);
        int right = Math.min(bitmap.getWidth() - 1, left + 1);
        int bottom = Math.min(bitmap.getHeight() - 1, top + 1);
        float fx = (float) (x - left);
        float fy = (float) (y - top);
        int a = bitmap.getRGB(left, top);
        int b = bitmap.getRGB(right, top);
        int c = bitmap.getRGB(left, bottom);
        int d = bitmap.getRGB(right, bottom);
        return pack(
                bilinear(channel(a, 16), channel(b, 16), channel(c, 16), channel(d, 16), fx, fy),
                bilinear(channel(a, 8), channel(b, 8), channel(c, 8), channel(d, 8), fx, fy),
                bilinear(channel(a, 0), channel(b, 0), channel(c, 0), channel(d, 0), fx, fy));
    }

    private static int bilinear(int a, int b, int c, int d, float x, float y) {
        float top = a * (1f - x) + b * x;
        float bottom = c * (1f - x) + d * x;
        return Math.round(top * (1f - y) + bottom * y);
    }

    private static int interpolate(int from, int to, float amount) {
        amount = clamp(amount);
        return pack(
                Math.round(channel(from, 16) * (1f - amount) + channel(to, 16) * amount),
                Math.round(channel(from, 8) * (1f - amount) + channel(to, 8) * amount),
                Math.round(channel(from, 0) * (1f - amount) + channel(to, 0) * amount));
    }

    private static int mix(int background, int image, float amount) {
        amount = clamp(amount);
        return pack(
                Math.round(channel(background, 16) * (1f - amount) + channel(image, 16) * amount),
                Math.round(channel(background, 8) * (1f - amount) + channel(image, 8) * amount),
                Math.round(channel(background, 0) * (1f - amount) + channel(image, 0) * amount));
    }

    private static int maxChannelDifference(int left, int right) {
        return Math.max(Math.abs(channel(left, 16) - channel(right, 16)),
                Math.max(Math.abs(channel(left, 8) - channel(right, 8)),
                        Math.abs(channel(left, 0) - channel(right, 0))));
    }

    private static int channel(int color, int shift) {
        return (color >>> shift) & 0xFF;
    }

    private static int pack(int red, int green, int blue) {
        return (red << 16) | (green << 8) | blue;
    }

    private static float clamp(float value) {
        return Math.max(0f, Math.min(1f, value));
    }

    private static double median(List<Integer> values) {
        Collections.sort(values);
        int middle = values.size() / 2;
        return values.size() % 2 == 0
                ? (values.get(middle - 1) + values.get(middle)) / 2.0
                : values.get(middle);
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
