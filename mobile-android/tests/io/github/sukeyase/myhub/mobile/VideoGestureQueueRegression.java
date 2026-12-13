package io.github.sukeyase.myhub.mobile;

import java.io.IOException;
import java.util.LinkedHashSet;
import java.util.Set;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import static io.github.sukeyase.myhub.mobile.VideoGestureState.Mode.*;

public final class VideoGestureQueueRegression {
    private static final String COLLECTION = "AAAAAAAAAAAAAAAAAAAAAA";
    private static final String FIRST = "BBBBBBBBBBBBBBBBBBBBBB";
    private static final String SECOND = "CCCCCCCCCCCCCCCCCCCCCC";
    private static final String THIRD = "DDDDDDDDDDDDDDDDDDDDDD";

    public static void main(String[] args) throws Exception {
        verifyGestures();
        verifyQueue("group");
        verifyQueue("folder");
        System.out.println("Video gesture and queue regressions passed.");
    }

    private static void verifyGestures() {
        VideoGestureState gesture = new VideoGestureState();
        gesture.begin(20, 20);
        check(gesture.move(24, 25, 100, 6) == PENDING, "jitter retains pending mode");
        check(gesture.move(45, 25, 100, 6) == SEEK, "horizontal motion starts preview");
        check(!gesture.boost(), "drag cannot turn into a boost");
        check(gesture.move(45, 75, 100, 6) == SEEK, "axis is locked");
        check(gesture.end() == SEEK && gesture.end() == IDLE, "seek ends once");
        gesture.begin(20, 40);
        check(gesture.move(21, 25, 100, 6) == BRIGHTNESS, "left vertical swipe");
        gesture.begin(80, 40);
        check(gesture.move(81, 25, 100, 6) == VOLUME, "right vertical swipe");
        gesture.begin(20, 20);
        check(gesture.boost(), "pending touch can boost");
        check(gesture.move(80, 80, 100, 6) == BOOST, "held boost cannot turn into a swipe");
        check(gesture.end() == BOOST && !gesture.active(), "boost ends on lift or cancel");
        gesture.begin(20, 20);
        gesture.doubleTap();
        check(!gesture.boost() && gesture.move(70, 20, 100, 6) == DOUBLE_TAP,
                "second tap cannot turn into a drag or hold");
    }

    private static void verifyQueue(String kind) throws Exception {
        final int size = 24;
        final int pageCount = 10;
        final Set<String> authorized = new LinkedHashSet<>();
        VideoQueue.Pages pages = number -> {
            JSONArray items = new JSONArray();
            for (int index = 0; index < size; index++) {
                String id = index == 0 && number == 1 ? FIRST
                        : index == 0 && number == pageCount ? SECOND
                        : String.format("resource%014d", (number - 1) * size + index);
                String type = FIRST.equals(id) || SECOND.equals(id) ? "video" : "novel";
                items.put(resource(id, type));
                authorized.remove(id);
                authorized.add(id);
                if (authorized.size() > 192) authorized.remove(authorized.iterator().next());
            }
            check(authorized.contains(FIRST), "active handle stays authorized");
            return page(kind, items, size * pageCount, number, size);
        };
        LanClient.CollectionPage first = pages.load(1);
        check(!VideoQueue.mayHaveNeighbor(first, FIRST, -1), "first page has no previous video");
        check(VideoQueue.mayHaveNeighbor(first, FIRST, 1), "next page can contain videos");
        VideoQueue.Entry next = VideoQueue.neighbor(first, FIRST, 1, pages);
        check(next != null && SECOND.equals(next.resource.resourceId) && next.page.number == pageCount,
                "neighbor search crosses more than 192 published handles");
        check(authorized.contains(FIRST) && authorized.contains(SECOND),
                "active and incoming handles are authorized when navigating");
        VideoQueue.Entry previous = VideoQueue.neighbor(next.page, SECOND, -1, number -> {
            // The forward gate above asserts FIRST only while it is the active video.
            JSONArray items = new JSONArray();
            if (number == 1) items.put(resource(FIRST, "video"));
            if (number == pageCount) items.put(resource(SECOND, "video"));
            return page(kind, items, size * pageCount, number, size);
        });
        check(previous != null && FIRST.equals(previous.resource.resourceId), "backward sparse search");
        try {
            VideoQueue.neighbor(first, THIRD, 1, pages);
            throw new AssertionError("Absent selected handle accepted");
        } catch (IOException expected) {
            // The selected video must appear on the refreshed anchor page.
        }
    }

    private static JSONObject resource(String id, String type) throws JSONException {
        return new JSONObject().put("kind", "resource").put("status", "ready")
                .put("resource", new JSONObject().put("resourceId", id).put("type", type)
                    .put("name", type).put("tags", new JSONArray()));
    }

    private static LanClient.CollectionPage page(String kind, JSONArray items, int total, int number, int pageSize)
            throws JSONException {
        return LanClient.readCollectionResponse(new JSONObject().put("kind", kind)
                .put("collectionId", COLLECTION).put("items", items).put("total", total)
                .put("pageSize", pageSize).put("page", number), COLLECTION);
    }

    private static void check(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }
}
