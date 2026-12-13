package io.github.sukeyase.myhub.mobile;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class VisualReaderRegression {
    public static void main(String[] args) throws Exception {
        same(1, ReaderGeometry.zoom(.5f));
        same(4, ReaderGeometry.zoom(10));
        same(2, ReaderGeometry.zoom(2));
        same(-50, ReaderGeometry.anchoredPan(100, 100, 0, 2));
        same(40, ReaderGeometry.anchoredPan(0, 100, -5, 2));
        same(0, ReaderGeometry.anchoredPan(100, 100, -50, .5f));
        same(0, ReaderGeometry.clampPan(-50, 90, 100));
        same(-25, ReaderGeometry.clampPan(-50, 150, 100));
        same(25, ReaderGeometry.clampPan(50, 150, 100));
        same(10, ReaderGeometry.clampPan(10, 150, 100));
        same(2048, ReaderGeometry.decodeLimit(2160, 1080));
        same(1200, ReaderGeometry.decodeLimit(320, 600));
        same(4, ReaderGeometry.sampleSize(5000, 900, 2048));
        same(4, ReaderGeometry.sampleSize(900, 5000, 2048));
        same(1, ReaderGeometry.sampleSize(1200, 600, 1200));
        same(600, ReaderGeometry.imageSpan(300, 450, 900));
        same(300, ReaderGeometry.imageSpan(300, 200, 200));
        same(25, ReaderGeometry.forwardRemainder(625, 600));
        same(275, ReaderGeometry.backwardRemainder(-25, 300));
        same(0, ReaderGeometry.backwardRemainder(-325, 300));
        same(1, ReaderGeometry.isGif(new byte[] {'G', 'I', 'F', '8', '7', 'a'}) ? 1 : 0);
        same(1, ReaderGeometry.isGif(new byte[] {'G', 'I', 'F', '8', '9', 'a', 0}) ? 1 : 0);
        same(0, ReaderGeometry.isGif(new byte[] {'G', 'I', 'F', '8', '9'}) ? 1 : 0);
        same(0, ReaderGeometry.isGif(new byte[] {'G', 'I', 'F', '8', '0', 'a'}) ? 1 : 0);
        Path sources = Paths.get(args[0]);
        String novel = source(sources, "NovelReaderActivity");
        String gallery = source(sources, "ImageGalleryActivity");
        String reader = source(sources, "ReaderActivity");
        contract(novel.contains("IconView.Icon.BACK, \"上一节\"")
                        && novel.contains("IconView.Icon.NEXT, \"下一节\""),
                "Chapter navigation must use named icons at large font scales");
        contract(novel.contains("chapterProgress.setText") && !novel.contains("source.title() +"),
                "Chapter progress must have an independent text view");
        contract(novel.contains("getLineStart") && novel.contains("getLineForOffset"),
                "Text must reflow around a text anchor");
        contract(gallery.contains("total == 1") && gallery.contains("pagesVisibility"),
                "Gallery page controls must hide only for a known single image");
        contract(gallery.contains("mode.setVisibility(total > 1 ? View.VISIBLE : View.GONE)")
                        && gallery.contains("mode.setEnabled(total > 1)"),
                "Continuous mode requires a known multi-image gallery");
        contract(gallery.contains("scheduleLayoutLoad(ImageStage.START)")
                        && gallery.contains("scheduleLayoutLoad(ImageStage.RESIZE)")
                        && gallery.contains("surface.removeCallbacks(layoutLoad)")
                        && gallery.contains("surface.post(layoutLoad)"),
                "Initial layout and onStart must share a single pending gallery load");
        contract(gallery.contains("view -> load(ImageStage.RETRY)")
                        && gallery.contains("load(ImageStage.MOVE)"),
                "Explicit retry and page navigation must still load immediately");
        contract(reader.contains("setMinimumHeight(dp(48))"),
                "Retry actions must provide a minimum 48dp touch target");
        System.out.println("Visual reader geometry and source contracts passed.");
    }

    private static String source(Path sources, String name) throws Exception {
        return new String(Files.readAllBytes(sources.resolve(name + ".java")), StandardCharsets.UTF_8);
    }

    private static void contract(boolean expected, String reason) {
        if (!expected) throw new AssertionError(reason);
    }

    private static void same(float expected, float actual) {
        if (expected != actual) throw new AssertionError("Expected " + expected + ", got " + actual);
    }
}

