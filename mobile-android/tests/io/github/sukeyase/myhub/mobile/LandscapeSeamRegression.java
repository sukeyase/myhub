package io.github.sukeyase.myhub.mobile;

import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import javax.imageio.ImageIO;

/** Compare the rendered blend with the raw crop across the complete landscape transition. */
public final class LandscapeSeamRegression {
    private static final int[] VIEW_WIDTHS = { 640, 760, 900, 1104, 1864, 2224 };
    private static final int VIEW_HEIGHT = 178; // 58dp at the original fixture density.
    private static final String[] THEMES = { "a", "b", "d" };
    private static final int[][] WASHS = {
        { 0xEDF5FF, 0x172833 }, { 0xF4F0E8, 0x252A23 }, { 0xF2F4FB, 0x202638 }
    };

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Pass the prepared artwork directory");
        String code = new String(Files.readAllBytes(Paths.get(
                "src/main/java/io/github/sukeyase/myhub/mobile/ThemeArtView.java")), StandardCharsets.UTF_8);
        require(code.contains("destination.left + destination.width() * RoleSceneCrop.fadeEnd(frame)")
                        && code.contains("Math.max(destination.left, titleRight)")
                        && code.contains("wash, wash & 0x00FFFFFF, Shader.TileMode.CLAMP")
                        && code.contains("canvas.drawRect(destination, paint)")
                        && code.contains("Math.round(RoleSceneCrop.artWidth(frame, width, height))"), "Blend formula changed");
        String home = new String(Files.readAllBytes(Paths.get(
                "src/main/java/io/github/sukeyase/myhub/mobile/HomeView.java")), StandardCharsets.UTF_8);
        require(home.contains("shortFeed ? 58 : 184"), "Compact hero must remain 58dp tall");
        for (int theme = 0; theme < THEMES.length; theme++) {
            for (int mode = 0; mode < 2; mode++) {
                String name = THEMES[theme] + (mode == 0 ? "-light" : "-dark");
                BufferedImage source = ImageIO.read(Paths.get(args[0], name + ".png").toFile());
                require(source != null, "Cannot decode " + name);
                for (int width : VIEW_WIDTHS) verifySeam(source, name, THEMES[theme], width, WASHS[theme][mode]);
            }
        }
    }

    private static void verifySeam(BufferedImage source, String name, String theme, int viewWidth, int wash) {
        RoleSceneCrop.Frame frame = RoleSceneCrop.Frame.LANDSCAPE;
        int height;
        switch (viewWidth) {
            case 640:
            case 760: height = 58; break;
            case 900: height = 184; break;
            case 1104: height = 87; break; // Actual hero bounds in the 760dp device trial.
            default: height = VIEW_HEIGHT; break;
        }
        int artWidth = Math.round(RoleSceneCrop.artWidth(frame, viewWidth, height));
        float fadeWidth = artWidth * RoleSceneCrop.fadeEnd(frame);
        RoleSceneCrop crop = RoleSceneCrop.of(theme, frame, source.getWidth(), source.getHeight(),
                (float) artWidth / height);
        require(artWidth >= Math.min(viewWidth * .68f, height * 8.8f - 1) && fadeWidth < artWidth * .7f,
                "Landscape scenery should fill the gap while leaving a clear character side");
        int left = viewWidth - artWidth;
        // The title can extend into the art, especially on compact phones.
        int start = Math.max(left, viewWidth >= 1864 ? 460 : 190);
        float end = Math.max(start + 1, left + fadeWidth);
        BufferedImage raw = new BufferedImage(viewWidth, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D sourceGraphics = raw.createGraphics();
        sourceGraphics.drawImage(source, left, 0, viewWidth, height, crop.left, crop.top,
                crop.left + crop.width, crop.top + crop.height, null);
        sourceGraphics.dispose();
        BufferedImage faded = new BufferedImage(viewWidth, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = faded.createGraphics();
        Color washColor = new Color(wash);
        graphics.setColor(washColor);
        graphics.fillRect(0, 0, viewWidth, height);
        graphics.drawImage(raw, left, 0, viewWidth, height, left, 0, viewWidth, height, null);
        graphics.setPaint(new GradientPaint(start, 0, washColor, end, 0, new Color(wash & 0xFFFFFF, true)));
        graphics.fillRect(left, 0, artWidth, height);
        graphics.dispose();

        for (int x = left; x <= Math.ceil(end); x++) {
            float reveal = Math.max(0f, Math.min(1f, (x - start) / (end - start)));
            int rawDistance = 0;
            int blendedDistance = 0;
            for (int y = 0; y < height; y++) {
                for (int shift = 0; shift <= 16; shift += 8) {
                    int background = wash >> shift & 0xFF;
                    rawDistance += Math.abs((raw.getRGB(x, y) >> shift & 0xFF) - background);
                    blendedDistance += Math.abs((faded.getRGB(x, y) >> shift & 0xFF) - background);
                }
            }
            float expected = rawDistance * reveal;
            require(Math.abs(blendedDistance - expected) <= height * 3 * 2.5f,
                    name + " at " + viewWidth + ": abrupt blend at column " + x);
        }
        for (int y = 0; y < height; y++) {
            require(faded.getRGB(left, y) == washColor.getRGB(), name + ": visible first crop edge");
            require(faded.getRGB((int) Math.ceil(end) + 1, y) == raw.getRGB((int) Math.ceil(end) + 1, y),
                    name + ": artwork did not fully emerge after the transition");
        }
        System.out.printf("%s: %d x %d, checked %d blend columns%n",
                name, viewWidth, height, (int) Math.ceil(end) - left + 1);
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
