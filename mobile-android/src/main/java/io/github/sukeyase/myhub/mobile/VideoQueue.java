package io.github.sukeyase.myhub.mobile;

import java.io.IOException;

import org.json.JSONException;

final class VideoQueue {
    interface Pages {
        LanClient.CollectionPage load(int number) throws IOException, JSONException, LanClient.ApiError;
    }

    static final class Entry {
        final LanClient.Resource resource;
        final LanClient.CollectionPage page;

        Entry(LanClient.Resource resource, LanClient.CollectionPage page) {
            this.resource = resource;
            this.page = page;
        }
    }

    static boolean mayHaveNeighbor(LanClient.CollectionPage page, String selectedId, int direction) {
        int selected = indexOf(page, selectedId);
        return selected >= 0 && (onPage(page, selected + direction, direction) != null
                || hasPage(page, page.number + direction));
    }

    static Entry neighbor(LanClient.CollectionPage anchor, String selectedId, int direction, Pages pages)
            throws IOException, JSONException, LanClient.ApiError {
        LanClient.CollectionPage current = refreshAnchor(anchor, selectedId, pages);
        int selected = indexOf(current, selectedId);
        Entry candidate = onPage(current, selected + direction, direction);
        if (candidate != null) return candidate;

        for (int number = current.number + direction; hasPage(current, number); number += direction) {
            LanClient.CollectionPage page = pages.load(number);
            validatePage(current, page, number);
            candidate = onPage(page, direction > 0 ? 0 : page.items.size() - 1, direction);
            // Renew the active video's reference before fetching another page or switching players.
            refreshAnchor(current, selectedId, pages);
            if (candidate != null) {
                if (candidate.resource.resourceId.equals(selectedId)) {
                    throw new IOException("Selected video changed pages");
                }
                return candidate;
            }
        }
        return null;
    }

    private static LanClient.CollectionPage refreshAnchor(LanClient.CollectionPage expected,
                                                          String selectedId, Pages pages)
            throws IOException, JSONException, LanClient.ApiError {
        LanClient.CollectionPage refreshed = pages.load(expected.number);
        validatePage(expected, refreshed, expected.number);
        if (indexOf(refreshed, selectedId) < 0) throw new IOException("Selected video moved");
        return refreshed;
    }

    private static void validatePage(LanClient.CollectionPage expected, LanClient.CollectionPage page,
                                     int number) throws IOException {
        if (!expected.collectionId.equals(page.collectionId) || !expected.kind.equals(page.kind)
                || page.number != number || page.total != expected.total || page.pageSize != expected.pageSize) {
            throw new IOException("Collection pagination changed");
        }
    }

    private static boolean hasPage(LanClient.CollectionPage page, int number) {
        return number >= 1 && (long) (number - 1) * page.pageSize < page.total;
    }

    private static int indexOf(LanClient.CollectionPage page, String selectedId) {
        for (int index = 0; index < page.items.size(); index++) {
            LanClient.Resource video = video(page.items.get(index));
            if (video != null && video.resourceId.equals(selectedId)) return index;
        }
        return -1;
    }

    private static Entry onPage(LanClient.CollectionPage page, int start, int direction) {
        for (int index = start; index >= 0 && index < page.items.size(); index += direction) {
            LanClient.Resource resource = video(page.items.get(index));
            if (resource != null) return new Entry(resource, page);
        }
        return null;
    }

    private static LanClient.Resource video(LanClient.CollectionItem item) {
        LanClient.Resource resource = item.resource;
        return "ready".equals(item.status) && resource != null && "video".equals(resource.type)
                ? resource : null;
    }
}
