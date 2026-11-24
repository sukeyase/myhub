package io.github.sukeyase.myhub.mobile;

import java.awt.AlphaComposite;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.Path2D;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

/** Full-screen, deterministic composition checks for wide A/B/D artwork. */
public final class WholeFrameThemeArtRegression {
    private static final int SCREEN_WIDTH = 2800;
    private static final int SCREEN_HEIGHT = 1272;
    private static final int VIEW_LEFT = 37;
    private static final int VIEW_TOP = 269;
    private static final int VIEW_WIDTH = 2726;
    private static final int VIEW_HEIGHT = 294;
    private static final int SAFE_SCENERY_RIGHT = 1100;
    private static final float DENSITY = 490f / 160f;
    private static final float MAX_CROP_ASPECT = 2.15f;
    private static final float SCENERY_EXTENSION_TINT = 0.12f;
    private static final String[] THEMES = { "a", "b", "d" };

    public static void main(String[] args) throws Exception {
        if (args.length != 2) {
            throw new IllegalArgumentException("Pass desktop project root and preview output directory");
        }
        Path desktopRoot = Paths.get(args[0]);
        Path outputRoot = Paths.get(args[1]);
        Files.createDirectories(outputRoot);
        verifyProductionSource();
        for (String theme : THEMES) {
            for (boolean dark : new boolean[] { false, true }) {
                verifyAndRender(desktopRoot, outputRoot, theme, dark);
            }
        }
        verifyPortraitPath();
        System.out.println("Whole-frame artwork regressions passed: six 2800x1272 A/B/D previews, safe scenic crop, texture, and portrait path.");
    }

    private static void verifyProductionSource() throws Exception {
        Path source = Paths.get("src/main/java/io/github/sukeyase/myhub/mobile/ThemeArtView.java");
        String code = new String(Files.readAllBytes(source), StandardCharsets.UTF_8);
        require(code.contains("private static final int SCENERY_SOURCE_RIGHT = 1100;"),
                "production scenic role crop changed without updating this test");
        require(code.contains("Bitmap.createBitmap(source, 0, 0, cropRight, source.getHeight())"),
                "wide scenery must use an explicit source crop");
        require(!code.contains("scenery = art.getConstantState().newDrawable"),
                "the wide-scene layer may not duplicate the complete character artwork");
        require(code.contains("destinationAspect") && code.contains("sourceAspect")
                        && code.contains("bestSceneryBandTop(scenery, cropHeight)"),
                "the wide extension must use an aspect-matched, texture-selected scenic strip");
        require(code.contains("private static final float SCENERY_EXTENSION_TINT = 0.12f;"),
                "production extension tint changed without updating this test");
    }

    private static void verifyAndRender(Path desktopRoot, Path outputRoot,
                                        String theme, boolean dark) throws Exception {
        Path manifestPath = desktopRoot.resolve("public/themes/" + theme + "/manifest.json");
        String manifest = new String(Files.readAllBytes(manifestPath), StandardCharsets.UTF_8);
        String mode = dark ? "dark" : "light";
        Matcher asset = Pattern.compile("\"" + mode + "\"\\s*:\\s*\"(raster/[^\"]+\\.png)\"")
                .matcher(manifest);
        require(asset.find(), "missing " + mode + " artwork for theme " + theme);
        BufferedImage source = ImageIO.read(new File(manifestPath.getParent().toFile(), asset.group(1)));
        require(source != null && source.getWidth() == 1672 && source.getHeight() == 941,
                "unexpected artwork source for theme " + theme + " " + mode);
        require(SAFE_SCENERY_RIGHT < source.getWidth(), "scenic crop must end before the character area");

        int wash = washColor(theme, dark);
        float scale = (float) VIEW_HEIGHT / source.getHeight();
        if (VIEW_WIDTH <= VIEW_HEIGHT * MAX_CROP_ASPECT) {
            scale = Math.max((float) VIEW_WIDTH / source.getWidth(), scale);
        }
        int renderWidth = Math.round(source.getWidth() * scale);
        int renderHeight = Math.round(source.getHeight() * scale);
        int artLeft = VIEW_WIDTH - renderWidth;
        require(artLeft > 0, "2800x1272 layout did not select the wide extension path");
        require(Math.abs((float) renderWidth / renderHeight
                - (float) source.getWidth() / source.getHeight()) < 0.005f,
                "the complete right-side artwork was stretched");

        BufferedImage safeScenery = source.getSubimage(0, 0, SAFE_SCENERY_RIGHT, source.getHeight());
        BufferedImage extension = makeSoftExtension(safeScenery, artLeft, VIEW_HEIGHT, wash);
        BufferedImage hero = renderHero(source, safeScenery, extension, wash, dark,
                scale, renderWidth, renderHeight, artLeft);
        double centerDeviation = centerLuminanceDeviation(hero, 700, Math.min(1700, artLeft - 220), 80, VIEW_HEIGHT - 20);
        require(centerDeviation > 4.0,
                "the center scenic extension is too close to a flat color for " + theme + " " + mode
                        + " (deviation=" + centerDeviation + ")");

        BufferedImage frame = renderScreenFrame(hero, wash, theme, dark);
        require(frame.getWidth() == SCREEN_WIDTH && frame.getHeight() == SCREEN_HEIGHT,
                "whole-frame preview must match 2800x1272");
        String fileName = "theme-" + theme + "-" + mode + "-2800x1272.png";
        Path output = outputRoot.resolve(fileName);
        ImageIO.write(frame, "png", output.toFile());
        System.out.printf("Theme %s %-5s center texture deviation %.1f; %s%n",
                theme.toUpperCase(), mode, centerDeviation, output);
        source.flush();
        frame.flush();
        hero.flush();
        extension.flush();
    }

    private static BufferedImage makeSoftExtension(BufferedImage crop, int width, int height, int wash) {
        BufferedImage extension = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        float destinationAspect = (float) width / height;
        float sourceAspect = (float) crop.getWidth() / crop.getHeight();
        int cropWidth = crop.getWidth();
        int cropHeight = crop.getHeight();
        int cropTop = 0;
        if (destinationAspect >= sourceAspect) {
            cropHeight = Math.max(1, Math.min(crop.getHeight(), Math.round(crop.getWidth() / destinationAspect)));
            cropTop = bestSceneryBandTop(crop, cropHeight);
        } else {
            cropWidth = Math.max(1, Math.min(crop.getWidth(), Math.round(crop.getHeight() * destinationAspect)));
        }
        double sourceCropAspect = (double) cropWidth / cropHeight;
        require(Math.abs(sourceCropAspect - destinationAspect) / destinationAspect < 0.01,
                "panorama crop was stretched instead of fitted: " + sourceCropAspect + " to " + destinationAspect);
        BufferedImage panorama = crop.getSubimage(0, cropTop, cropWidth, cropHeight);
        Graphics2D graphics = extension.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        graphics.drawImage(panorama, 0, 0, width, height, null);
        graphics.dispose();

        int[] pixels = extension.getRGB(0, 0, width, height, null, 0, width);
        for (int index = 0; index < pixels.length; index++) pixels[index] = tint(pixels[index], wash, SCENERY_EXTENSION_TINT);
        extension.setRGB(0, 0, width, height, pixels, 0, width);
        return extension;
    }

    private static int bestSceneryBandTop(BufferedImage scenery, int bandHeight) {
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
                    int pixel = scenery.getRGB(x, y);
                    double luminance = red(pixel) * .2126 + green(pixel) * .7152 + blue(pixel) * .0722;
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

    private static BufferedImage renderHero(BufferedImage art, BufferedImage scenery,
                                            BufferedImage extension, int wash, boolean dark,
                                            float scale, int renderWidth, int renderHeight, int artLeft) {
        int width = VIEW_WIDTH;
        int height = VIEW_HEIGHT;
        int topCrop = Math.round((height - renderHeight) * 0.53f);
        float artFadeWidth = Math.min(48 * DENSITY, renderWidth);
        float artFadeEnd = Math.min(width, artLeft + artFadeWidth);
        float extensionFadeStart = Math.max(0, artLeft - 48 * DENSITY);
        float[] stops = new float[] { 0f, 0.54f, 1f };
        int sky = blendWithWash(sample(art, 0.5f, 0.16f), wash, 0.72f);
        int horizon = blendWithWash(sample(art, 0.56f, 0.54f), wash, 0.78f);
        int foreground = blendWithWash(sample(art, 0.52f, 0.87f), wash, 0.66f);
        BufferedImage hero = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        int[] pixels = new int[width * height];
        for (int y = 0; y < height; y++) {
            float yFraction = (y + 0.5f) / height;
            int background = gradientAt(yFraction, sky, horizon, foreground, stops);
            float sourceY = ((y - topCrop) + 0.5f) / scale - 0.5f;
            for (int x = 0; x < width; x++) {
                int color = background;
                if (x < artLeft) {
                    float extensionAlpha = 1f - linearFraction(x + 0.5f,
                            extensionFadeStart, artLeft);
                    color = composite(color, extension.getRGB(x, y), extensionAlpha);
                } else {
                    float sourceX = ((x - artLeft + 0.5f) / scale) - 0.5f;
                    float revealAlpha = Math.min(1f, Math.max(0f,
                            (x + 0.5f - artLeft) / artFadeWidth));
                    color = composite(color, bilinear(art, sourceX, sourceY), revealAlpha);
                }

                int drawAlpha = dark ? 0x25 : 0x08;
                color = composite(color, wash, drawAlpha / 255f);
                if (!insideDiagonal(x, y, width, height, 214, 123, 3.0625f)) {
                    color = wash;
                }
                pixels[y * width + x] = 0xFF000000 | (color & 0x00FFFFFF);
            }
        }
        hero.setRGB(0, 0, width, height, pixels, 0, width);
        return hero;
    }

    private static boolean insideDiagonal(int x, int y, int width, int height,
                                          int titleRight, int titleBottom, float density) {
        float top = 5 * density;
        float diagonalEnd = Math.min(height, Math.max(height * 0.78f, titleBottom + 16 * density));
        float clearance = Math.min(width, titleRight + 8 * density);
        float clearanceY = Math.min(diagonalEnd, titleBottom);
        float diagonalWidth = width * 0.43f;
        float fraction = (diagonalEnd - clearanceY) / Math.max(1, diagonalEnd - top);
        diagonalWidth = Math.min(width, Math.max(diagonalWidth, clearance / Math.max(0.01f, fraction)));
        if (y < top) return x >= diagonalWidth;
        if (y >= diagonalEnd) return true;
        float leftEdge = diagonalWidth * (diagonalEnd - y) / Math.max(1, diagonalEnd - top);
        return x >= leftEdge;
    }

    private static BufferedImage renderScreenFrame(BufferedImage hero, int wash,
                                                   String theme, boolean dark) {
        BufferedImage frame = new BufferedImage(SCREEN_WIDTH, SCREEN_HEIGHT, BufferedImage.TYPE_INT_ARGB);
        Graphics2D graphics = frame.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        graphics.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        graphics.setColor(new Color(wash));
        graphics.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
        graphics.setColor(new Color(mix(wash, surfaceColor(theme, dark), 0.56f)));
        graphics.fillRect(0, 80, SCREEN_WIDTH, 154);
        graphics.setColor(new Color(dark ? 0xFFECF0F5 : 0xFF203B58));
        graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 58));
        graphics.drawString("MyHub", 145, 172);
        graphics.setColor(new Color(dark ? 0xFFBDC8D4 : 0xFF687785));
        graphics.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 30));
        graphics.drawString("9:41", 25, 49);
        graphics.setColor(new Color(dark ? 0xFF8CA88F : accentColor(theme)));
        graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 31));
        graphics.drawString("HOME", 65, 352);
        graphics.fillRoundRect(64, 374, 78, 8, 5, 5);
        graphics.setColor(new Color(dark ? 0xFF25313D : 0xFFF8FBFF));
        graphics.fillRoundRect(37, 580, 2726, 157, 46, 46);
        graphics.setColor(new Color(dark ? 0xFF33414F : 0xFFD5DFE8));
        graphics.fillRoundRect(255, 618, 160, 82, 24, 24);
        graphics.setColor(new Color(dark ? 0xFF25313D : 0xFFF8FBFF));
        graphics.fillRoundRect(37, 777, 2726, 300, 42, 42);
        graphics.setColor(new Color(dark ? 0xFF283541 : 0xFFE2EAF1));
        graphics.fillRoundRect(255, 815, 110, 210, 20, 20);
        graphics.setColor(new Color(dark ? 0xFF303D49 : 0xFFF4F8FC));
        graphics.fillRect(0, 1098, SCREEN_WIDTH, 174);
        graphics.setColor(new Color(dark ? 0xFF56616C : 0xFFCBD6E0));
        graphics.drawLine(0, 1098, SCREEN_WIDTH, 1098);

        graphics.setClip(new RoundRectangle2D.Float(VIEW_LEFT, VIEW_TOP,
                VIEW_WIDTH, VIEW_HEIGHT, 42, 42));
        graphics.drawImage(hero, VIEW_LEFT, VIEW_TOP, null);
        graphics.dispose();
        return frame;
    }

    private static void verifyPortraitPath() {
        int width = 1080;
        int height = 858;
        float scale = (float) height / 941;
        if (width <= height * MAX_CROP_ASPECT) scale = Math.max((float) width / 1672, scale);
        require(width - Math.round(1672 * scale) <= 0,
                "portrait layout must continue to draw the complete source without the wide crop");
    }

    private static int bilinear(BufferedImage image, double x, double y) {
        x = Math.max(0, Math.min(image.getWidth() - 1, x));
        y = Math.max(0, Math.min(image.getHeight() - 1, y));
        int left = (int) Math.floor(x), top = (int) Math.floor(y);
        int right = Math.min(image.getWidth() - 1, left + 1);
        int bottom = Math.min(image.getHeight() - 1, top + 1);
        double fx = x - left, fy = y - top;
        int a = image.getRGB(left, top), b = image.getRGB(right, top);
        int c = image.getRGB(left, bottom), d = image.getRGB(right, bottom);
        return rgb(bilinearChannel(red(a), red(b), red(c), red(d), fx, fy),
                bilinearChannel(green(a), green(b), green(c), green(d), fx, fy),
                bilinearChannel(blue(a), blue(b), blue(c), blue(d), fx, fy));
    }

    private static int bilinearChannel(int a, int b, int c, int d, double x, double y) {
        double top = a * (1 - x) + b * x;
        double bottom = c * (1 - x) + d * x;
        return (int) Math.round(top * (1 - y) + bottom * y);
    }

    private static int sample(BufferedImage image, float x, float y) {
        int px = clamp(Math.round(image.getWidth() * x), 0, image.getWidth() - 1);
        int py = clamp(Math.round(image.getHeight() * y), 0, image.getHeight() - 1);
        return image.getRGB(px, py);
    }

    private static int gradientAt(float fraction, int sky, int horizon, int foreground, float[] stops) {
        if (fraction <= stops[1]) return interpolate(sky, horizon, fraction / stops[1]);
        return interpolate(horizon, foreground, (fraction - stops[1]) / (stops[2] - stops[1]));
    }

    private static int blendWithWash(int color, int wash, float amount) {
        return mix(color, wash, amount);
    }

    private static int tint(int color, int wash, float amount) {
        return mix(color, wash, amount);
    }

    private static int composite(int under, int over, float alpha) {
        alpha = Math.max(0, Math.min(1, alpha));
        return rgb(Math.round(red(under) * (1 - alpha) + red(over) * alpha),
                Math.round(green(under) * (1 - alpha) + green(over) * alpha),
                Math.round(blue(under) * (1 - alpha) + blue(over) * alpha));
    }

    private static double centerLuminanceDeviation(BufferedImage image,
                                                    int left, int right, int top, int bottom) {
        double total = 0, totalSquared = 0;
        long count = 0;
        for (int y = top; y < bottom; y++) {
            for (int x = left; x < right; x++) {
                int pixel = image.getRGB(x, y);
                double luminance = red(pixel) * 0.2126 + green(pixel) * 0.7152 + blue(pixel) * 0.0722;
                total += luminance;
                totalSquared += luminance * luminance;
                count++;
            }
        }
        double mean = total / count;
        return Math.sqrt(Math.max(0, totalSquared / count - mean * mean));
    }

    private static float linearFraction(float value, float start, float end) {
        return Math.max(0, Math.min(1, (value - start) / Math.max(1, end - start)));
    }

    private static int washColor(String theme, boolean dark) {
        switch (theme) {
            case "a": return dark ? 0xFF172833 : 0xFFEDF5FF;
            case "d": return dark ? 0xFF202638 : 0xFFF2F4FB;
            default: return dark ? 0xFF252A23 : 0xFFF4F0E8;
        }
    }

    private static int surfaceColor(String theme, boolean dark) {
        switch (theme) {
            case "a": return dark ? 0xFF203542 : 0xFFF6FAFF;
            case "d": return dark ? 0xFF2B3349 : 0xFFFFFDF9;
            default: return dark ? 0xFF30372C : 0xFFF4EEE3;
        }
    }

    private static int accentColor(String theme) {
        switch (theme) {
            case "a": return 0xFFAB2734;
            case "d": return 0xFF525A97;
            default: return 0xFF3C6349;
        }
    }

    private static int mix(int from, int to, float amount) {
        amount = Math.max(0, Math.min(1, amount));
        return rgb(Math.round(red(from) * (1 - amount) + red(to) * amount),
                Math.round(green(from) * (1 - amount) + green(to) * amount),
                Math.round(blue(from) * (1 - amount) + blue(to) * amount));
    }

    private static int interpolate(int from, int to, float amount) {
        return mix(from, to, amount);
    }

    private static int red(int color) { return (color >>> 16) & 0xFF; }
    private static int green(int color) { return (color >>> 8) & 0xFF; }
    private static int blue(int color) { return color & 0xFF; }
    private static int rgb(int red, int green, int blue) { return 0xFF000000 | (red << 16) | (green << 8) | blue; }
    private static int clamp(int value, int minimum, int maximum) { return Math.max(minimum, Math.min(maximum, value)); }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
