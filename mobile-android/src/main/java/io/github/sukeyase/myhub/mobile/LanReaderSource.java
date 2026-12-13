package io.github.sukeyase.myhub.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class LanReaderSource {
    static boolean isVisual(String kind) {
        return "image".equals(kind) || "gif".equals(kind) || "album".equals(kind);
    }

    private abstract static class Bound implements ReaderSession.Source {
        final MobileModel model;
        final LanClient.Session session;
        final String title;

        Bound(MobileModel model, LanClient.Session session, String title) {
            this.model = model;
            this.session = session;
            this.title = title;
        }

        @Override public String title() { return title; }

        @Override public boolean isCurrent() { return model.session == session; }

        <T> T read(Request<T> request) throws Exception {
            if (!isCurrent()) throw new IOException("Session expired");
            try {
                T result = request.get();
                if (!isCurrent()) throw new IOException("Session expired");
                return result;
            } catch (LanClient.ApiError error) {
                if (error.status == 401) model.readerSessionExpired(session);
                throw error;
            }
        }
    }

    interface Request<T> { T get() throws Exception; }

    static final class Visual extends Bound implements ReaderSession.Visual {
        private final String collectionId;
        private final String selectedId;
        private final List<VisualEntry> entries = new ArrayList<>();
        private int total;
        private int selectedIndex = -1;

        Visual(MobileModel model, LanClient.Session session, LanClient.Resource resource,
               String kind, String collectionId, String title) {
            super(model, session, title);
            this.collectionId = collectionId;
            this.selectedId = resource.resourceId;
            if (collectionId.isEmpty()) entries.add(new VisualEntry(resource, kind, 0, 0));
        }

        int prepare() throws Exception {
            return read(() -> {
                requireActiveWorker();
                if (collectionId.isEmpty()) {
                    VisualEntry standalone = entries.get(0);
                    total = pageCount(standalone);
                    selectedIndex = 0;
                    return selectedIndex;
                }
                int totalPages = 1;
                for (int page = 1; page <= totalPages; page++) {
                    requireActiveWorker();
                    LanClient.CollectionPage result = LanClient.collection(session, collectionId, page);
                    totalPages = Math.max(1, (result.total - 1) / result.pageSize + 1);
                    for (LanClient.CollectionItem item : result.items) {
                        requireActiveWorker();
                        if (item.resource == null || !isVisual(item.readerKind)) continue;
                        VisualEntry entry = new VisualEntry(item.resource, item.readerKind, page, total);
                        int count;
                        try {
                            count = pageCount(entry);
                        } catch (LanClient.ApiError error) {
                            if (error.status != 404 || selectedId.equals(entry.resource.resourceId)) throw error;
                            continue;
                        }
                        if (selectedIndex < 0 && selectedId.equals(item.resource.resourceId)) selectedIndex = total;
                        if (Integer.MAX_VALUE - total < count) throw new IOException("Gallery is too large");
                        entries.add(entry);
                        total += count;
                    }
                }
                if (selectedIndex < 0) throw new IOException("Selected resource is unavailable");
                return selectedIndex;
            });
        }

        private void requireActiveWorker() throws IOException {
            if (!isCurrent() || Thread.currentThread().isInterrupted()) throw new IOException("Reader closed");
        }

        private int pageCount(VisualEntry entry) throws Exception {
            if (!"album".equals(entry.kind)) return 1;
            return recover(entry, () -> LanClient.albumPageCount(session, entry.resource.resourceId));
        }

        @Override public ReaderSession.Page page(int index) throws Exception {
            if (!isCurrent() || index < 0 || index >= total) throw new IOException("Page unavailable");
            int start = Math.max(0, index - 8);
            List<ReaderSession.Item> items = new ArrayList<>();
            for (int slot = start; slot < Math.min((long) total, (long) start + 17L); slot++) {
                VisualEntry entry = entryAt(slot);
                items.add(new ReaderSession.Item(Integer.toString(slot), entry.resource.name,
                        "gif".equals(entry.kind)));
            }
            return new ReaderSession.Page(start, total, items);
        }

        @Override public byte[] image(ReaderSession.Item item) throws Exception {
            return image(item, null);
        }

        @Override public byte[] image(ReaderSession.Item item, ReaderSession.ImageProbe probe)
                throws Exception {
            int slot = Integer.parseInt(item.handle);
            if (slot < 0 || slot >= total) throw new IOException("Page unavailable");
            VisualEntry entry = entryAt(slot);
            int albumPage = "album".equals(entry.kind) ? slot - entry.start : -1;
            LanClient.ImageObserver observer = probe == null ? null : new LanClient.ImageObserver() {
                @Override public void opened() { probe.opened(); }
                @Override public void pinVerified() { probe.pinVerified(); }
                @Override public void responseFailed(IOException error) { probe.responseFailed(error); }
                @Override public void response(int status) { probe.response(status); }
                @Override public void reading() { probe.reading(); }
                @Override public void streamOpened() { probe.streamOpened(); }
                @Override public void read(int count) { probe.read(count); }
                @Override public void readFailed(int count) { probe.readFailed(count); }
            };
            LanClient.ImageRequest request = () -> {
                requireActiveWorker();
                if (probe != null) probe.connecting();
                return LanClient.readerImage(session, entry.resource.resourceId, albumPage, observer);
            };
            return read(() -> LanClient.recoverImageRead(() -> recover(entry, request::get),
                    request, this::isCurrent, probe == null ? null : stage -> {
                        if (stage == LanClient.ImageReadStage.HEAD) probe.retryingHead();
                        else probe.retryingBody();
                    }));
        }

        private VisualEntry entryAt(int slot) {
            int low = 0;
            int high = entries.size() - 1;
            while (low < high) {
                int middle = low + (high - low + 1) / 2;
                if (entries.get(middle).start <= slot) low = middle;
                else high = middle - 1;
            }
            return entries.get(low);
        }

        private <T> T recover(VisualEntry entry, Request<T> request) throws Exception {
            requireActiveWorker();
            try {
                return request.get();
            } catch (LanClient.ApiError error) {
                if (error.status != 404 || entry.collectionPage == 0) throw error;
                requireActiveWorker();
                LanClient.CollectionPage refreshed = LanClient.collection(session, collectionId,
                        entry.collectionPage);
                for (LanClient.CollectionItem item : refreshed.items) {
                    if (item.resource != null && item.resource.resourceId.equals(entry.resource.resourceId)
                            && entry.kind.equals(item.readerKind)) {
                        requireActiveWorker();
                        return request.get();
                    }
                }
                throw error;
            }
        }
    }

    private static final class VisualEntry {
        final LanClient.Resource resource;
        final String kind;
        final int collectionPage;
        final int start;

        VisualEntry(LanClient.Resource resource, String kind, int collectionPage, int start) {
            this.resource = resource;
            this.kind = kind;
            this.collectionPage = collectionPage;
            this.start = start;
        }
    }

    static final class Novel extends Bound implements ReaderSession.Novel {
        private final String resourceId;
        private final String key;

        Novel(MobileModel model, LanClient.Session session, LanClient.Resource resource, LanClient.Detail detail) {
            super(model, session, detail.name);
            resourceId = resource.resourceId;
            key = session.libraryId.isEmpty() || detail.readingId == null ? null
                    : session.libraryId + ":" + detail.readingId;
        }

        @Override public String progressKey() { return key; }

        @Override public String themePack() { return model.themePack; }

        @Override public ReaderSession.Chapter chapter(int offset) throws Exception {
            return read(() -> {
                try {
                    return readChapter(LanClient.textChunk(session, resourceId, offset), offset);
                } catch (LanClient.ApiError error) {
                    if (offset == 0 || error.status != 400 || !"INVALID_REQUEST".equals(error.code)
                            || !isCurrent()) throw error;
                    return readChapter(LanClient.textChunk(session, resourceId, 0), 0);
                }
            });
        }
    }

    static ReaderSession.Chapter readChapter(JSONObject row, int requestedOffset) throws JSONException {
        int offset = offset(row.opt("offset"));
        if (offset != requestedOffset) {
            throw new JSONException("Unexpected text offset");
        }
        Integer previous = optionalOffset(row.opt("prevOffset"));
        boolean eof = row.getBoolean("eof");
        Integer next = eof ? null : offset(row.opt("nextOffset"));
        Object rawProgress = row.opt("progress");
        double progress = rawProgress instanceof Number ? ((Number) rawProgress).doubleValue() : -1;
        if (!(progress >= 0 && progress <= 100) || (previous != null && previous >= offset)
                || (next != null && next <= offset)) {
            throw new JSONException("Invalid text chunk");
        }
        JSONArray array = row.getJSONArray("chapters");
        List<ReaderSession.Bookmark> chapters = new ArrayList<>();
        int last = -1;
        for (int index = 0; index < array.length(); index++) {
            JSONObject chapter = array.getJSONObject(index);
            int position = offset(chapter.opt("offset"));
            if (position <= last) throw new JSONException("Invalid chapter order");
            chapters.add(new ReaderSession.Bookmark(position, chapter.getString("title")));
            last = position;
        }
        return new ReaderSession.Chapter(row.getString("text"), offset, previous, next,
                (int) Math.round(progress), Collections.unmodifiableList(chapters));
    }

    private static Integer optionalOffset(Object value) throws JSONException {
        return value == null || value == JSONObject.NULL ? null : offset(value);
    }

    private static int offset(Object value) throws JSONException {
        if (!(value instanceof Number)) throw new JSONException("Invalid text offset");
        double number = ((Number) value).doubleValue();
        if (!(number >= 0 && number <= Integer.MAX_VALUE && number == Math.rint(number))) {
            throw new JSONException("Invalid text offset");
        }
        return (int) number;
    }

    private LanReaderSource() {}
}
