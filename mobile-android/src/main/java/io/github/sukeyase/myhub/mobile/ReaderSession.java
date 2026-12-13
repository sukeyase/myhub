package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class ReaderSession {
    private static final String EXTRA = "reader_launch";
    private static final Map<String, Launch> launches = new LinkedHashMap<>();

    interface Source {
        String title();
        boolean isCurrent();
    }

    interface Visual extends Source {
        Page page(int index) throws Exception;
        byte[] image(Item item) throws Exception;
        default byte[] image(Item item, ImageProbe probe) throws Exception {
            return image(item);
        }
    }

    interface ImageProbe {
        void connecting();
        void opened();
        void pinVerified();
        void responseFailed(java.io.IOException error);
        void response(int status);
        void reading();
        void streamOpened();
        void read(int count);
        void readFailed(int count);
        void retryingBody();
        void retryingHead();
    }

    interface Novel extends Source {
        String progressKey();
        default String themePack() { return "b"; }
        default boolean darkAppearance() { return false; }
        Chapter chapter(int index) throws Exception;
    }

    static final class Page {
        final int start;
        final int total;
        final List<Item> items;

        Page(int start, int total, List<Item> items) {
            this.start = start;
            this.total = total;
            this.items = items;
        }
    }

    static final class Item {
        final String handle;
        final String name;
        final boolean gif;

        Item(String handle, String name, boolean gif) {
            this.handle = handle;
            this.name = name;
            this.gif = gif;
        }
    }

    static final class Chapter {
        final String text;
        final int offset;
        final Integer prevOffset;
        final Integer nextOffset;
        final int progress;
        final List<Bookmark> chapters;

        Chapter(String text, int offset, Integer prevOffset, Integer nextOffset,
                int progress, List<Bookmark> chapters) {
            this.text = text;
            this.offset = offset;
            this.prevOffset = prevOffset;
            this.nextOffset = nextOffset;
            this.progress = progress;
            this.chapters = chapters;
        }
    }

    static final class Bookmark {
        final int offset;
        final String title;

        Bookmark(int offset, String title) {
            this.offset = offset;
            this.title = title;
        }
    }
    static final class Launch {
        final Source source;
        final int index;

        Launch(Source source, int index) {
            this.source = source;
            this.index = index;
        }
    }

    static void open(Activity owner, Class<? extends Activity> target, Source source, int index) {
        if (!source.isCurrent()) return;
        String id = UUID.randomUUID().toString();
        launches.put(id, new Launch(source, Math.max(0, index)));
        new Handler(Looper.getMainLooper()).postDelayed(() -> launches.remove(id), 30000);
        try {
            owner.startActivity(new Intent(owner, target).putExtra(EXTRA, id));
        } catch (RuntimeException error) {
            launches.remove(id);
            throw error;
        }
    }

    static Launch consume(Intent intent) {
        return launches.remove(intent.getStringExtra(EXTRA));
    }

    private ReaderSession() {}
}


