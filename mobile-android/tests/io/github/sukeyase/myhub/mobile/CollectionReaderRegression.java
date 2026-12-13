package io.github.sukeyase.myhub.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Synthetic LAN response checks for collection capabilities and opaque collection DTOs. */
public final class CollectionReaderRegression {
    private static final String FOLDER = "AAAAAAAAAAAAAAAAAAAAAA";
    private static final String GROUP = "BBBBBBBBBBBBBBBBBBBBBB";
    private static final String PARENT = "CCCCCCCCCCCCCCCCCCCCCC";
    private static final String COVER = "DDDDDDDDDDDDDDDDDDDDDD";
    private static final String RESOURCE = "EEEEEEEEEEEEEEEEEEEEEE";

    public static void main(String[] args) throws Exception {
        readsRootFolderAndGroupSummaries();
        readsOptionalGalleryMetadataAndAlbumOrder();
        readerRequiresNegotiatedPinnedHttpsAndOpaqueHandles();
        readsOrderedGroupMembersAndUnavailablePlaceholders();
        readsFolderChildrenAndCoverHandles();
        readsOptionalCapabilitiesWithoutBreakingOlderHosts();
        rejectsRawOrMismatchedCollectionHandles();
        rendersSummaryCountsAndDesktopMemberRoles();
        System.out.println("Collection regressions passed: reader capabilities/handles/covers, summary separators and localized member roles.");
    }

    private static void readsRootFolderAndGroupSummaries() throws Exception {
        JSONArray items = new JSONArray()
                .put(summary("folder", "", FOLDER, COVER,
                        new JSONObject().put("folders", 2).put("resources", 7)))
                .put(summary("group", "", GROUP, null,
                        new JSONObject().put("members", 3).put("roles",
                                new JSONObject().put("main", 2).put("cover", 1))));
        LanClient.CollectionPage page = LanClient.readCollectionsResponse(page(items, 2, 1, 50));
        assertEquals("", page.kind, "root collection kind");
        assertEquals(2, page.items.size(), "root item count");
        assertEquals("未命名文件夹", page.items.get(0).title, "folder fallback title");
        assertEquals("未命名资源组", page.items.get(1).title, "group fallback title");
        assertEquals(FOLDER, page.items.get(0).collectionId, "folder handle");
        assertEquals(COVER, page.items.get(0).coverId, "active child cover handle");
        assertEquals(Integer.valueOf(7), page.items.get(0).counts.resources, "folder resource count");
        assertEquals(Integer.valueOf(3), page.items.get(1).counts.members, "group member count");
        assertEquals(Integer.valueOf(2), page.items.get(1).counts.roles.get("main"), "role count map");
    }

    private static void readsOptionalGalleryMetadataAndAlbumOrder() throws Exception {
        JSONObject legacy = summary("group", "Legacy", GROUP, null, null);
        JSONObject gallery = summary("group", "Published work", FOLDER, null, null)
                .put("creatorName", "作者")
                .put("mediaCounts", new JSONObject().put("still", 4).put("gif", 1).put("video", 0));
        JSONObject root = page(new JSONArray().put(legacy).put(gallery), 2, 1, 50)
                .put("creators", new JSONArray().put("作者").put("作者"));
        LanClient.CollectionPage parsed = LanClient.readCollectionsResponse(root);
        assertEquals(1, parsed.creators.size(), "creator filters are deduplicated");
        assertEquals("", parsed.items.get(0).creatorName, "old summary has no creator");
        assertEquals(null, parsed.items.get(0).counts.still, "old summary has absent gallery counts");
        assertEquals("作者", parsed.items.get(1).creatorName, "gallery creator");
        assertEquals(Integer.valueOf(4), parsed.items.get(1).counts.still, "still count");
        assertEquals(Integer.valueOf(1), parsed.items.get(1).counts.gif, "GIF count");
        assertEquals(Integer.valueOf(0), parsed.items.get(1).counts.video, "known zero is retained");

        JSONObject gif = new JSONObject().put("kind", "resource").put("status", "ready")
                .put("resource", resource("Animated").put("type", "singleImage").put("mediaKind", "gif"));
        JSONObject detail = page(new JSONArray().put(gif), 1, 1, 50)
                .put("kind", "group").put("collectionId", GROUP);
        assertEquals("gif", LanClient.readCollectionResponse(detail, GROUP).items.get(0).readerKind,
                "nested group media kind");

        JSONObject album = new JSONObject().put("pageCount", 2)
                .put("pages", new JSONArray().put(new JSONObject().put("index", 0))
                        .put(new JSONObject().put("index", 1)));
        assertEquals(2, LanClient.readAlbumPageCount(album), "album indexes are zero-based");
        album.put("pages", new JSONArray().put(new JSONObject().put("index", 1))
                .put(new JSONObject().put("index", 0)));
        try {
            LanClient.readAlbumPageCount(album);
            throw new AssertionError("Out-of-order album metadata was accepted");
        } catch (JSONException expected) {
            // Strict ordering keeps requested page numbers aligned with desktop metadata.
        }

        JSONObject novel = new JSONObject().put("name", "Novel").put("type", "novel")
                .put("tags", new JSONArray()).put("readerKind", "text").put("readingId", RESOURCE);
        assertEquals(RESOURCE, LanClient.readDetailResponse(novel, "").readingId, "stable novel identity");
        novel.put("readingId", "local-file.txt");
        assertEquals(null, LanClient.readDetailResponse(novel, "").readingId, "reject nonopaque identity");
    }

    private static void readerRequiresNegotiatedPinnedHttpsAndOpaqueHandles() throws Exception {
        LanEndpoint insecure = LanEndpoint.parse("http://192.168.1.20:5566");
        LanEndpoint pinned = LanEndpoint.parse("https://192.168.1.20:5566#sha256="
                + "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
        LanClient.Session oldServer = new LanClient.Session(pinned, "", false);
        LanClient.Session cleartext = new LanClient.Session(insecure, "", false, false, "library", true);
        LanClient.Session active = new LanClient.Session(pinned, "", false, false, "library", true);
        assertFalse(oldServer.visualReaderEnabled, "reader is hidden on old hosts");
        assertFalse(cleartext.visualReaderEnabled, "reader requires pinned HTTPS");
        assertTrue(active.visualReaderEnabled, "reader is enabled on capable HTTPS hosts");
        assertEquals("library", active.libraryId, "novel progress can work independently of playback sync");
        try {
            LanClient.readerImage(active, "../resource", -1);
            throw new AssertionError("Nonopaque visual handle was accepted");
        } catch (JSONException expected) {
            // Reader routing rejects invalid handles before the transport is invoked.
        }
    }

    private static void readsOrderedGroupMembersAndUnavailablePlaceholders() throws Exception {
        JSONObject members = new JSONObject()
                .put("kind", "resource").put("status", "ready")
                .put("role", "lead").put("sortOrder", 0)
                .put("resource", resource("Primary clip"));
        JSONObject missing = new JSONObject().put("kind", "resource")
                .put("status", "missing").put("role", "support").put("sortOrder", 1);
        JSONObject invalid = new JSONObject().put("kind", "resource")
                .put("status", "invalid").put("role", "cover").put("sortOrder", 2);
        JSONObject detail = new JSONObject().put("kind", "group").put("title", "Highlights")
                .put("collectionId", GROUP).put("pageId", "custom-category")
                .put("parentId", PARENT).put("coverId", COVER)
                .put("counts", new JSONObject().put("members", 3)
                        .put("roles", new JSONObject().put("lead", 1).put("support", 1).put("cover", 1)))
                .put("items", new JSONArray().put(members).put(missing).put(invalid))
                .put("total", 3).put("page", 1).put("pageSize", 60);
        LanClient.CollectionPage page = LanClient.readCollectionResponse(detail, GROUP);
        assertEquals("group", page.kind, "group detail kind");
        assertEquals(PARENT, page.parentId, "opaque parent id");
        assertEquals("ready", page.items.get(0).status, "ready member status");
        assertEquals(RESOURCE, page.items.get(0).resource.resourceId, "existing resource DTO handle");
        assertEquals(COVER, page.items.get(0).resource.coverId, "ready member cover handle");
        assertEquals("lead", page.items.get(0).role, "ready member role");
        assertEquals("missing", page.items.get(1).status, "missing member status");
        assertEquals(null, page.items.get(1).resource, "missing member has no resource payload");
        assertEquals("support", page.items.get(1).role, "missing member role retained");
        assertEquals("invalid", page.items.get(2).status, "invalid member status");
    }

    private static void readsFolderChildrenAndCoverHandles() throws Exception {
        JSONObject nested = summary("group", "Collection", GROUP, COVER,
                new JSONObject().put("members", 1));
        JSONObject child = new JSONObject().put("kind", "resource").put("status", "ready")
                .put("resource", resource("Folder item"));
        JSONObject detail = new JSONObject().put("kind", "folder").put("title", "Videos")
                .put("collectionId", FOLDER).put("pageId", "system-category")
                .put("counts", new JSONObject().put("folders", 1).put("resources", 1))
                .put("items", new JSONArray().put(nested).put(child))
                .put("total", 2).put("page", 1).put("pageSize", 40);
        LanClient.CollectionPage page = LanClient.readCollectionResponse(detail, FOLDER);
        assertEquals("folder", page.kind, "folder detail kind");
        assertEquals(GROUP, page.items.get(0).collectionId, "nested collection handle");
        assertEquals(COVER, page.items.get(0).coverId, "nested cover handle");
        assertEquals("video", page.items.get(1).type, "folder resource type");
        assertEquals("ready", page.items.get(1).status, "folder resource status");
    }

    private static void readsOptionalCapabilitiesWithoutBreakingOlderHosts() throws Exception {
        JSONObject home = new JSONObject().put("recommendations", new JSONArray())
                .put("categories", new JSONArray()).put("recommendationsStatus", "ready");
        LanClient.Home legacy = LanClient.readHomeResponse(home);
        assertFalse(legacy.folderBrowseEnabled, "legacy home hides folders");
        assertFalse(legacy.mediaGroupsEnabled, "legacy home hides groups");

        home.put("folderBrowseEnabled", true).put("mediaGroupsEnabled", false);
        LanClient.Home current = LanClient.readHomeResponse(home);
        assertTrue(current.folderBrowseEnabled, "folder capability flag");
        assertFalse(current.mediaGroupsEnabled, "group capability flag");

        JSONObject library = page(new JSONArray(), 0, 1, 60)
                .put("folderBrowseEnabled", false).put("mediaGroupsEnabled", true);
        LanClient.Page page = LanClient.readLibraryResponse(library);
        assertFalse(page.folderBrowseEnabled, "library folder capability flag");
        assertTrue(page.mediaGroupsEnabled, "library group capability flag");
    }

    private static void rejectsRawOrMismatchedCollectionHandles() throws Exception {
        JSONArray items = new JSONArray().put(summary("folder", "Bad", "raw/path", null,
                new JSONObject()));
        expectJsonFailure(() -> LanClient.readCollectionsResponse(page(items, 1, 1, 20)),
                "raw path cannot enter a collection card");
        expectJsonFailure(() -> LanClient.readCollectionResponse(
                new JSONObject().put("kind", "folder").put("title", "Folder")
                        .put("collectionId", GROUP).put("counts", new JSONObject())
                        .put("items", new JSONArray()).put("total", 0).put("page", 1).put("pageSize", 20),
                FOLDER), "response cannot substitute another collection handle");
    }

    private static void rendersSummaryCountsAndDesktopMemberRoles() {
        String summary = CollectionDisplayText.combineSummary(
                "共 1 项", "0 个文件夹 · 1 项资源");
        assertEquals("共 1 项 · 0 个文件夹 · 1 项资源", summary,
                "ready folder summary has a single separator and keeps zero counts");
        assertEquals("0 个文件夹 · 1 项资源",
                CollectionDisplayText.combineSummary("", "0 个文件夹 · 1 项资源"),
                "bare card counts have no leading separator");
        assertEquals("角色：主资源", CollectionDisplayText.roleLabel("main"), "main role label");
        assertEquals("角色：封面", CollectionDisplayText.roleLabel("cover"), "cover role label");
        assertEquals("角色：替代视频", CollectionDisplayText.roleLabel("alternateVideo"),
                "alternate video role label");
        assertEquals("角色：图库", CollectionDisplayText.roleLabel("gallery"), "gallery role label");
        assertEquals("角色：字幕", CollectionDisplayText.roleLabel("subtitle"), "subtitle role label");
        assertEquals("角色：音轨", CollectionDisplayText.roleLabel("audioTrack"), "audio track role label");
        assertEquals("角色：附件", CollectionDisplayText.roleLabel("attachment"), "attachment role label");
        assertEquals("成员", CollectionDisplayText.roleLabel("futureRole"),
                "unknown role must not expose an internal identifier");
        assertEquals("", CollectionDisplayText.roleLabel("  "), "empty roles stay hidden");
    }

    private static JSONObject resource(String name) throws JSONException {
        return new JSONObject().put("name", name).put("type", "video")
                .put("tags", new JSONArray()).put("coverId", COVER)
                .put("resourceId", RESOURCE).put("durationSeconds", 17);
    }

    private static JSONObject summary(String kind, String title, String id, String cover,
                                      JSONObject counts) throws JSONException {
        JSONObject value = new JSONObject().put("kind", kind).put("title", title)
                .put("pageId", "page").put("collectionId", id).put("counts", counts);
        if (cover != null) value.put("coverId", cover);
        return value;
    }

    private static JSONObject page(JSONArray items, int total, int number, int pageSize)
            throws JSONException {
        return new JSONObject().put("items", items).put("total", total)
                .put("page", number).put("pageSize", pageSize);
    }

    private static void expectJsonFailure(CheckedAction action, String label) throws Exception {
        try {
            action.run();
            throw new AssertionError(label + " should fail");
        } catch (JSONException expected) {
            // Expected.
        }
    }

    private static void assertTrue(boolean value, String label) {
        if (!value) throw new AssertionError(label + ": expected true");
    }

    private static void assertFalse(boolean value, String label) {
        if (value) throw new AssertionError(label + ": expected false");
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(label + ": expected " + expected + " but got " + actual);
        }
    }

    private interface CheckedAction { void run() throws Exception; }
}
