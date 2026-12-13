package io.github.sukeyase.myhub.mobile;

import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import javax.imageio.ImageIO;

/** Synthetic scene composition checks with the six production assets. */
public final class WholeFrameThemeArtRegression {
    private static final String[] THEMES = { "a", "b", "d" };
    private static final float[] ANCHOR_X = { .835f, .828f, .816f };
    private static final float[] HEAD_TOP = { .36f, .32f, .37f };
    // Visually located on the 320 x 184 portrait render: eye, cheek and outfit.
    // A/B/D day and night scenes retain the same landmarks.
    private static final int[][] LANDMARKS = {
        { 232, 58, 238, 65, 239, 125 },
        { 232, 59, 237, 67, 256, 111 },
        { 245, 54, 238, 63, 237, 123 }
    };
    private static final int[][] WASH = {
        { 0xEDF5FF, 0x172833 }, { 0xF4F0E8, 0x252A23 }, { 0xF2F4FB, 0x202638 }
    };

    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Pass artwork and preview paths");
        Path output = Paths.get(args[1]);
        Files.createDirectories(output);
        verifyProductionSource();
        for (int theme = 0; theme < THEMES.length; theme++) {
            for (int mode = 0; mode < 2; mode++) {
                String name = THEMES[theme] + (mode == 0 ? "-light" : "-dark");
                BufferedImage source = ImageIO.read(Paths.get(args[0], name + ".png").toFile());
                require(source != null && source.getWidth() == 2560 && source.getHeight() == 1440,
                        name + ": expected the current 2560x1440 scene");
                BufferedImage frame = new BufferedImage(900, 440, BufferedImage.TYPE_INT_RGB);
                Graphics2D graphics = frame.createGraphics();
                graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                render(graphics, source, theme, mode, 0, 0, 320, 184, 145, RoleSceneCrop.Frame.PORTRAIT);
                render(graphics, source, theme, mode, 0, 190, 700, 58, 150, RoleSceneCrop.Frame.LANDSCAPE);
                render(graphics, source, theme, mode, 326, 0, 152, 108, 0, RoleSceneCrop.Frame.PREVIEW);
                render(graphics, source, theme, mode, 520, 0, 360, 184, 145, RoleSceneCrop.Frame.PORTRAIT);
                render(graphics, source, theme, mode, 0, 254, 900, 184, 190, RoleSceneCrop.Frame.LANDSCAPE);
                graphics.dispose();
                int wash = new Color(WASH[theme][mode]).getRGB();
                require(frame.getRGB(144, 92) == wash, name + ": portrait title wash");
                require(frame.getRGB(149, 219) == wash, name + ": landscape title wash");
                require(frame.getRGB(189, 346) == wash, name + ": tall landscape title wash");
                verifyPortraitPixels(frame, theme, name);
                require(luminanceDeviation(frame, 710, 284, 90, 100) > 18,
                        name + ": tall landscape lost visible detail");
                ImageIO.write(frame, "png", output.resolve(name + "-composition.png").toFile());
            }
        }
        System.out.println("Six portrait/landscape crops and preset previews passed.");
    }

    private static void verifyProductionSource() throws Exception {
        Path homePath = Paths.get("src/main/java/io/github/sukeyase/myhub/mobile/HomeView.java");
        String home = new String(Files.readAllBytes(homePath), StandardCharsets.UTF_8);
        require(home.contains("orientation == Configuration.ORIENTATION_LANDSCAPE")
                        && home.contains("landscape ? RoleSceneCrop.Frame.LANDSCAPE : RoleSceneCrop.Frame.PORTRAIT"),
                "Home artwork follows orientation independently of the feed height");
        require(!home.contains("ThemeArtView.vignette(") && home.contains("connect.setVisibility("),
                "Unpaired home keeps its connection action and a single character image");
        Path path = Paths.get("src/main/java/io/github/sukeyase/myhub/mobile/ThemeArtView.java");
        String code = new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
        require(code.contains("decoder.decodeRegion(region, options)")
                        && code.contains("canvas.drawBitmap(scene, null, destination, paint)")
                        && !code.contains("Bitmap.createBitmap") && !code.contains("saveLayer("),
                "Decode only the region and draw without frame copies");
        require(code.contains("new LinearGradient(start, 0, end, 0")
                        && !code.contains("clipPath("), "Use a horizontal blend without a diagonal seam");
    }

    private static void render(Graphics2D graphics, BufferedImage source, int theme, int mode,
                               int x, int y, int width, int height, int titleRight, RoleSceneCrop.Frame variant) {
        int artWidth = Math.round(RoleSceneCrop.artWidth(variant, width, height));
        float aspect = (float) artWidth / height;
        RoleSceneCrop crop = RoleSceneCrop.of(THEMES[theme], variant, source.getWidth(), source.getHeight(), aspect);
        require(crop.top + crop.height <= source.getHeight()
                        && crop.left + crop.width <= source.getWidth()
                        && Math.abs((float) crop.width / crop.height - aspect) < .025f,
                "Crop must remain inside the artwork without stretching");
        float faceX = (source.getWidth() * ANCHOR_X[theme] - crop.left) / crop.width;
        require(faceX > .35f && faceX < .93f, "Track the face inside the visible crop");
        if (variant == RoleSceneCrop.Frame.PORTRAIT || variant == RoleSceneCrop.Frame.LANDSCAPE) {
            float headY = (source.getHeight() * HEAD_TOP[theme] - crop.top) / crop.height;
            require(headY > .05f && headY < .18f, "Keep space above the hair");
            int minHeight = variant == RoleSceneCrop.Frame.PORTRAIT ? 390 : 255;
            int maxHeight = variant == RoleSceneCrop.Frame.PORTRAIT ? 460 : 318;
            require(crop.height >= minHeight && crop.height <= maxHeight, "Keep the intended portrait depth");
        }
        Color wash = new Color(WASH[theme][mode]);
        graphics.setColor(wash);
        graphics.fillRect(x, y, width, height);
        int artLeft = width - artWidth;
        graphics.drawImage(source, x + artLeft, y, x + width, y + height,
                crop.left, crop.top, crop.left + crop.width, crop.top + crop.height, null);
        if (variant != RoleSceneCrop.Frame.PREVIEW) {
            int start = Math.max(artLeft, titleRight);
            int end = Math.max(start + 1, Math.round(artLeft + artWidth * RoleSceneCrop.fadeEnd(variant)));
            Color transparent = new Color(wash.getRed(), wash.getGreen(), wash.getBlue(), 0);
            graphics.setPaint(new GradientPaint(x + start, 0, wash, x + end, 0, transparent));
            graphics.fillRect(x + artLeft, y, artWidth, height);
        }
    }

    private static void verifyPortraitPixels(BufferedImage frame, int theme, String name) {
        int[] points = LANDMARKS[theme];
        int eye = frame.getRGB(points[0], points[1]);
        int cheek = frame.getRGB(points[2], points[3]);
        int outfit = frame.getRGB(points[4], points[5]);
        require(luminance(cheek) - luminance(eye) > 45, name + ": eye detail and cheek separation");
        int red = outfit >> 16 & 0xFF;
        int green = outfit >> 8 & 0xFF;
        int blue = outfit & 0xFF;
        boolean outfitColor;
        switch (theme) {
            case 0: outfitColor = red > green + 80 && red > blue + 80; break;
            case 1: outfitColor = red > 200 && green > 160 && green > blue + 20; break;
            default: outfitColor = blue > red + 20 && blue > green + 18; break;
        }
        require(outfitColor, name + ": outfit landmark is visible and retains the theme color");
        require(luminanceDeviation(frame, 216, 30, 50, 94) > 24, name + ": portrait lost visible detail");
    }

    private static double luminanceDeviation(BufferedImage frame, int left, int top, int width, int height) {
        double sum = 0;
        double squares = 0;
        for (int y = top; y < top + height; y++) {
            for (int x = left; x < left + width; x++) {
                double light = luminance(frame.getRGB(x, y));
                sum += light;
                squares += light * light;
            }
        }
        int area = width * height;
        return Math.sqrt(squares / area - Math.pow(sum / area, 2));
    }

    private static double luminance(int pixel) {
        return .2126 * (pixel >> 16 & 0xFF) + .7152 * (pixel >> 8 & 0xFF) + .0722 * (pixel & 0xFF);
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
