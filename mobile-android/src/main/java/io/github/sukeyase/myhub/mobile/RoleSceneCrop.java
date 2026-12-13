package io.github.sukeyase.myhub.mobile;

/** Pixel crop geometry for the six role scenes. */
final class RoleSceneCrop {
    enum Frame { PORTRAIT, LANDSCAPE, PREVIEW, VIGNETTE }

    final int left, top, width, height;

    private RoleSceneCrop(int left, int top, int width, int height) {
        this.left = left;
        this.top = top;
        this.width = width;
        this.height = height;
    }

    static float artWidth(Frame frame, int width, int height) {
        switch (frame) {
            case PORTRAIT: return width * .69f;
            case LANDSCAPE: return Math.min(width * .88f, height * 8.8f);
            default: return width;
        }
    }

    static float fadeEnd(Frame frame) {
        return frame == Frame.LANDSCAPE ? .64f : .48f;
    }

    static RoleSceneCrop of(String theme, Frame frame, int imageWidth, int imageHeight, float aspect) {
        float faceX;
        float headTop;
        float portraitDepth;
        switch (theme) {
            case "a": faceX = .835f; headTop = .36f; portraitDepth = .31f; break;
            case "d": faceX = .816f; headTop = .37f; portraitDepth = .30f; break;
            default: faceX = .828f; headTop = .32f; portraitDepth = .29f; break;
        }
        float depth = portraitDepth;
        float top = headTop - .035f;
        float facePosition = .63f;
        switch (frame) {
            case LANDSCAPE:
                depth = portraitDepth - .09f;
                top = headTop - .022f;
                facePosition = .83f;
                break;
            case PREVIEW:
                depth = .63f;
                top = headTop - .08f;
                facePosition = .53f;
                break;
            case VIGNETTE:
                depth = .21f;
                top = headTop - .024f;
                facePosition = .50f;
                break;
            default: break;
        }
        int height = Math.max(1, Math.min(Math.round(imageHeight * depth), Math.round(imageWidth / aspect)));
        int width = Math.max(1, Math.min(imageWidth, Math.round(height * aspect)));
        int left = Math.max(0, Math.min(imageWidth - width, Math.round(imageWidth * faceX - width * facePosition)));
        int y = Math.min(imageHeight - height, Math.round(imageHeight * top));
        return new RoleSceneCrop(left, y, width, height);
    }
}

