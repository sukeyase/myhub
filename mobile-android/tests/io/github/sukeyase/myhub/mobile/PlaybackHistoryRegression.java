package io.github.sukeyase.myhub.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;

/** Pure contract and private-record regressions for playback history and sync identity. */
public final class PlaybackHistoryRegression {
    private static final String TOKEN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    private static final String LIBRARY = "b6e5d5aa-50a0-43bb-a073-a1c952422a67";
    private static final String PLAYBACK = "TGlnaHR3ZWlnaHRJZGVudGl0eTE";
    private static final String RESOURCE = "abcdefghijklmnopqrstuv";

    public static void main(String[] args) throws Exception {
        capabilityAndIdentityAreExplicit();
        detailsAndSharedRecordsRequireThePairedLibrary();
        readIsNonOwningAndBeginIgnoresProgress();
        localRecordsRoundTripPrivatelyAndStayLibraryScoped();
        localRecordsAreBoundedAndProgressIsClamped();
        System.out.println("Playback history regressions passed: negotiation, stable identity, parsing and private persistence.");
    }

    private static void capabilityAndIdentityAreExplicit() {
        assertTrue(LanClient.supportsPlaybackSync(Collections.singletonList("playback-sync-v1")),
                "playback sync requires an explicit capability");
        assertFalse(LanClient.supportsPlaybackSync(Collections.singletonList("recent-handles-v1")),
                "recent handle support does not imply playback sync");
        assertFalse(LanClient.supportsPlaybackSync(null), "legacy response has no playback sync");
        assertFalse(LocalPlaybackHistory.validOpaqueId("192.168.1.2:5566"),
                "network addresses are not durable media identities");
        assertTrue(LocalPlaybackHistory.validOpaqueId(LIBRARY), "URL-safe library identity accepted");
        assertTrue(LocalPlaybackHistory.validOpaqueId(PLAYBACK), "URL-safe media identity accepted");
    }

    private static void detailsAndSharedRecordsRequireThePairedLibrary() throws Exception {
        JSONObject detail = mediaResource("A title", RESOURCE);
        detail.put("mediaKind", "video");
        detail.put("playbackIdentity", new JSONObject()
                .put("libraryId", LIBRARY).put("playbackId", PLAYBACK));
        LanClient.Detail parsedDetail = LanClient.readDetailResponse(detail, LIBRARY);
        assertEquals(PLAYBACK, parsedDetail.playbackIdentity.playbackId,
                "detail supplies the stable media identity");
        assertEquals(null, LanClient.readDetailResponse(detail, "a-different-library").playbackIdentity,
                "detail from another library cannot seed local or shared progress");

        LanClient.Session session = syncSession();
        JSONObject recent = mediaResource("A title", RESOURCE);
        JSONObject row = new JSONObject().put("resource", recent)
                .put("positionMs", 31_500).put("durationMs", 95_000)
                .put("completed", false).put("updatedAtMs", 1_800_000_000_000L);
        JSONObject response = new JSONObject().put("ok", true).put("libraryId", LIBRARY)
                .put("recent", new JSONArray().put(row));
        LanClient.PlaybackHistory history = LanClient.readPlaybackHistoryResponse(response, session);
        assertEquals(1, history.items.size(), "one valid shared row is retained");
        assertEquals(31_500L, history.items.get(0).progress.positionMs, "position parsed in milliseconds");

        JSONObject wrongLibrary = new JSONObject().put("ok", true)
                .put("libraryId", "another-library").put("recent", new JSONArray());
        assertThrows(() -> LanClient.readPlaybackHistoryResponse(wrongLibrary, session),
                "shared history cannot cross library identity");

        JSONObject resolved = new JSONObject().put("ok", true)
                .put("resource", mediaResource("A title", RESOURCE));
        assertEquals(RESOURCE, LanClient.readPlaybackResolutionResponse(resolved).resourceId,
                "explicitly resolved resource is usable for the current session");
    }

    private static void readIsNonOwningAndBeginIgnoresProgress() throws Exception {
        JSONObject candidate = new JSONObject().put("positionMs", 12_500)
                .put("durationMs", 88_000).put("completed", false).put("updatedAtMs", 42);
        LanClient.PlaybackProgress read = LanClient.readPlaybackResponse(
                new JSONObject().put("ok", true).put("progress", candidate));
        assertEquals(12_500L, read.positionMs, "read supplies the resume candidate");
        assertEquals(null, LanClient.readPlaybackResponse(
                new JSONObject().put("ok", true).put("progress", JSONObject.NULL)),
                "a successful read with no row means start at zero");

        JSONObject begin = new JSONObject().put("ok", true).put("lease", "lease_opaque_id")
                .put("progress", new JSONObject().put("positionMs", 77_000)
                        .put("durationMs", 88_000).put("completed", false).put("updatedAtMs", 43));
        LanClient.PlaybackBegin lease = LanClient.readPlaybackBeginResponse(begin);
        assertEquals("lease_opaque_id", lease.lease, "begin grants a lease after start");
        assertFalse(hasField(lease, "progress"), "begin response cannot replace the read candidate");
    }

    private static boolean hasField(Object value, String name) {
        try {
            value.getClass().getDeclaredField(name);
            return true;
        } catch (NoSuchFieldException expected) {
            return false;
        }
    }

    private static void localRecordsRoundTripPrivatelyAndStayLibraryScoped() {
        MemoryStorage storage = new MemoryStorage();
        LocalPlaybackHistory history = new LocalPlaybackHistory(storage);
        String title = "A private title\twith a newline\nand UTF-8 雪";
        assertTrue(history.remember(LIBRARY, PLAYBACK, title, "video", 20_000, 60_000,
                false, 1_000, true), "first checkpoint is persisted immediately");
        assertFalse(storage.value.contains(title), "title is encoded in the private local record blob");

        LocalPlaybackHistory reopened = new LocalPlaybackHistory(storage);
        LocalPlaybackHistory.Record restored = reopened.find(LIBRARY, PLAYBACK);
        assertEquals(title, restored.title, "UTF-8 titles round trip with separators intact");
        assertEquals(20_000L, restored.positionMs, "position survives process recreation");
        assertEquals(Collections.singletonList(restored), reopened.forLibrary(LIBRARY),
                "matching library sees its local record");
        assertEquals(Collections.emptyList(), reopened.forLibrary("different-library"),
                "a different library cannot see the record");
    }

    private static void localRecordsAreBoundedAndProgressIsClamped() {
        MemoryStorage storage = new MemoryStorage();
        LocalPlaybackHistory history = new LocalPlaybackHistory(storage);
        for (int index = 0; index < 61; index++) {
            String playbackId = "item_" + index;
            history.remember(LIBRARY, playbackId, "Item " + index, "audio", 90_000,
                    30_000, index == 60, index + 1_000, true);
        }
        assertEquals(60, history.forLibrary(LIBRARY).size(), "history keeps a fixed bound");
        assertEquals(null, history.find(LIBRARY, "item_0"), "oldest entry is trimmed first");
        assertEquals(30_000L, history.find(LIBRARY, "item_60").positionMs,
                "completed position is clamped to the duration");
        assertTrue(history.find(LIBRARY, "item_60").completed, "completed state is retained");
        assertFalse(history.remember("unsafe/path", PLAYBACK, "ignored", "audio", 1, 2,
                false, 2_000, true), "unsafe identity is not stored");

        MemoryStorage pathStorage = new MemoryStorage();
        LocalPlaybackHistory pathHistory = new LocalPlaybackHistory(pathStorage);
        assertFalse(pathHistory.remember(LIBRARY, PLAYBACK, "C:\\Users\\Alice\\Videos\\private.mp4",
                "video", 1, 2, false, 1_000, true), "absolute filesystem paths are not recorded");
        assertEquals("", pathStorage.value, "filesystem paths do not reach durable storage");
    }

    private static JSONObject mediaResource(String name, String resourceId) throws JSONException {
        return new JSONObject().put("name", name).put("type", "video")
                .put("tags", new JSONArray()).put("coverId", JSONObject.NULL)
                .put("resourceId", resourceId).put("durationSeconds", 95);
    }

    private static LanClient.Session syncSession() {
        return new LanClient.Session(LanEndpoint.parse("http://192.168.1.20:5566"), TOKEN,
                true, true, LIBRARY);
    }

    private static void assertTrue(boolean value, String label) {
        if (!value) throw new AssertionError(label);
    }

    private static void assertFalse(boolean value, String label) {
        if (value) throw new AssertionError(label);
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(label + ": expected " + expected + ", got " + actual);
        }
    }

    private static void assertThrows(CheckedAction action, String label) throws Exception {
        try {
            action.run();
        } catch (JSONException expected) {
            return;
        }
        throw new AssertionError(label + ": expected a validation error");
    }

    private interface CheckedAction {
        void run() throws Exception;
    }

    private static final class MemoryStorage implements LocalPlaybackHistory.Storage {
        String value = "";
        @Override public String read() { return value; }
        @Override public void write(String next) { value = next; }
    }
}
