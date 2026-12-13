package io.github.sukeyase.myhub.mobile;

import android.media.MediaDataSource;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;

final class LanClient {
    private static final String VISUAL_READER_CAPABILITY = "visual-reader-v1";
    private static final int MAX_IMAGE_BYTES = 20 * 1024 * 1024;
    private static final int MAX_BODY_BYTES = 512 * 1024;
    private static final Pattern PAIRED_HANDLE = Pattern.compile("[A-Za-z0-9_-]{22}");
    private static final String RECENT_HANDLES_CAPABILITY = "recent-handles-v1";
    private static final String PLAYBACK_SYNC_CAPABILITY = "playback-sync-v1";
    private static final Pattern PLAYBACK_ID = Pattern.compile("[A-Za-z0-9_-]{1,128}");
    private static final long MAX_SAFE_REVISION = 9_007_199_254_740_991L;

    static LanEndpoint normalizeAddress(String input) {
        return LanEndpoint.parse(input);
    }

    static Session pair(LanEndpoint endpoint, String code) throws IOException, JSONException, ApiError {
        if (endpoint == null) throw new JSONException("Invalid LAN endpoint");
        JSONObject payload = new JSONObject();
        payload.put("code", code);
        JSONArray clientCapabilities = new JSONArray();
        for (String capability : pairClientCapabilities()) clientCapabilities.put(capability);
        payload.put("clientCapabilities", clientCapabilities);
        JSONObject response = request(endpoint, "/api/pair", "POST", null, payload);
        String token = response.getString("token");
        if (!response.optBoolean("ok") || !token.matches("[A-Za-z0-9_-]{43}")) {
            throw new JSONException("Invalid pair response");
        }
        List<String> serverCapabilityNames = new ArrayList<>();
        JSONArray serverCapabilities = response.optJSONArray("serverCapabilities");
        if (serverCapabilities != null) {
            for (int index = 0; index < serverCapabilities.length(); index++) {
                serverCapabilityNames.add(serverCapabilities.optString(index));
            }
        }
        boolean playbackSyncEnabled = supportsPlaybackSync(serverCapabilityNames);
        String libraryId = readText(response, "libraryId");
        if (playbackSyncEnabled && !isPlaybackId(libraryId)) {
            throw new JSONException("Invalid playback library identity");
        }
        return new Session(endpoint, token, supportsRecentHandleAck(serverCapabilityNames),
                playbackSyncEnabled, libraryId, supports(serverCapabilityNames, VISUAL_READER_CAPABILITY));
    }

    static List<String> pairClientCapabilities() {
        return java.util.Arrays.asList(RECENT_HANDLES_CAPABILITY, PLAYBACK_SYNC_CAPABILITY, VISUAL_READER_CAPABILITY);
    }

    static boolean supportsRecentHandleAck(Iterable<String> serverCapabilities) {
        return supports(serverCapabilities, RECENT_HANDLES_CAPABILITY);
    }

    static boolean supportsPlaybackSync(Iterable<String> serverCapabilities) {
        return supports(serverCapabilities, PLAYBACK_SYNC_CAPABILITY);
    }

    private static boolean supports(Iterable<String> serverCapabilities, String expected) {
        if (serverCapabilities == null) return false;
        for (String capability : serverCapabilities) if (expected.equals(capability)) return true;
        return false;
    }

    static Page library(Session session, String query, String type, int page, boolean favorites,
                        String tag, String category)
            throws IOException, JSONException, ApiError {
        String path = "/api/library?page=" + page
                + "&q=" + URLEncoder.encode(query, "UTF-8")
                + "&type=" + URLEncoder.encode(type, "UTF-8");
        if (favorites) path += "&favorite=1";
        if (!tag.isEmpty()) path += "&tag=" + URLEncoder.encode(tag, "UTF-8");
        if (!category.isEmpty()) path += "&category=" + URLEncoder.encode(category, "UTF-8");
        JSONObject response = request(session.endpoint, path, "GET", session.token, null);
        return Page.read(response);
    }

    static Page readLibraryResponse(JSONObject response) throws JSONException {
        return Page.read(response);
    }

    static Home home(Session session) throws IOException, JSONException, ApiError {
        JSONObject response = request(session.endpoint, "/api/home", "GET", session.token, null);
        return readHomeResponse(response);
    }

    static Home readHomeResponse(JSONObject response) throws JSONException {
        JSONArray recommended = response.getJSONArray("recommendations");
        List<Resource> recommendations = new ArrayList<>(recommended.length());
        for (int index = 0; index < recommended.length(); index++) {
            Resource item = Resource.read(recommended.getJSONObject(index));
            if (!item.resourceId.isEmpty()) recommendations.add(item);
        }
        JSONArray categoryData = response.getJSONArray("categories");
        List<Category> categories = new ArrayList<>(categoryData.length());
        for (int index = 0; index < categoryData.length(); index++) {
            JSONObject row = categoryData.getJSONObject(index);
            String id = row.getString("id");
            String title = row.getString("title");
            String kind = row.getString("kind");
            int count = row.getInt("count");
            if (id.isEmpty() || title.trim().isEmpty() || count < 0
                    || (!"system".equals(kind) && !"custom".equals(kind))) {
                throw new JSONException("Invalid category");
            }
            categories.add(new Category(id, title, count, kind, readText(row, "type")));
        }
        return new Home(recommendations, categories, response.getString("recommendationsStatus"),
                readThemePack(response), readOptionalBoolean(response, "folderBrowseEnabled"),
                readOptionalBoolean(response, "mediaGroupsEnabled"));
    }

    static CollectionPage collections(Session session, String category, int page)
            throws IOException, JSONException, ApiError {
        return collections(session, category, page, "");
    }

    static CollectionPage collections(Session session, String category, int page, String creator)
            throws IOException, JSONException, ApiError {
        if (page < 1) throw new JSONException("Invalid collection page");
        String categoryFilter = category == null ? "" : category;
        if (categoryFilter.length() > 512) throw new JSONException("Invalid collection category");
        String path = "/api/collections?category=" + URLEncoder.encode(categoryFilter, "UTF-8")
                + "&page=" + page;
        if (session.visualReaderEnabled && !creator.isEmpty()) {
            path += "&creator=" + URLEncoder.encode(creator, "UTF-8");
        }
        return CollectionPage.readRoot(request(session.endpoint, path, "GET", session.token, null));
    }

    static CollectionPage collection(Session session, String collectionId, int page)
            throws IOException, JSONException, ApiError {
        return collection(session, collectionId, page, "");
    }

    static CollectionPage collection(Session session, String collectionId, int page, String media)
            throws IOException, JSONException, ApiError {
        if (!PAIRED_HANDLE.matcher(collectionId == null ? "" : collectionId).matches() || page < 1) {
            throw new JSONException("Invalid collection identifier");
        }
        String path = "/api/collection/" + collectionId + "?page=" + page;
        if (session.visualReaderEnabled && !media.isEmpty()) {
            if (!java.util.Arrays.asList("images", "gif", "video").contains(media)) {
                throw new JSONException("Invalid collection media filter");
            }
            path += "&media=" + media;
        }
        return CollectionPage.readDetails(request(session.endpoint, path,
                "GET", session.token, null), collectionId);
    }

    static CollectionPage readCollectionsResponse(JSONObject response) throws JSONException {
        return CollectionPage.readRoot(response);
    }

    static CollectionPage readCollectionResponse(JSONObject response, String collectionId)
            throws JSONException {
        return CollectionPage.readDetails(response, collectionId);
    }

    static void unpair(Session session) throws IOException, JSONException, ApiError {
        JSONObject response = request(session.endpoint, "/api/unpair", "POST", session.token, null);
        if (!response.optBoolean("ok")) throw new JSONException("Invalid unpair response");
    }

    static void acknowledgeRecent(RecentHandleSnapshot snapshot)
            throws IOException, JSONException, ApiError {
        if (snapshot == null || snapshot.session == null || !snapshot.session.recentHandleAckEnabled ||
                snapshot.resourceIds.size() > 6) {
            throw new JSONException("Invalid recent handle snapshot");
        }
        JSONObject payload = new JSONObject();
        payload.put("revision", snapshot.revision);
        JSONArray resourceIds = new JSONArray();
        for (String resourceId : snapshot.resourceIds) {
            if (!PAIRED_HANDLE.matcher(resourceId).matches()) {
                throw new JSONException("Invalid recent resource handle");
            }
            resourceIds.put(resourceId);
        }
        payload.put("resourceIds", resourceIds);
        JSONObject response = request(snapshot.session.endpoint, "/api/recent", "POST",
                snapshot.session.token, payload);
        if (!response.optBoolean("ok") || response.optLong("revision", -1) != snapshot.revision) {
            throw new JSONException("Invalid recent handle response");
        }
    }

    static Detail detail(Session session, String resourceId)
            throws IOException, JSONException, ApiError {
        JSONObject response = request(session.endpoint, resourcePath(resourceId),
                "GET", session.token, null);
        return readDetailResponse(response, session.libraryId);
    }

    static Detail readDetailResponse(JSONObject response, String sessionLibraryId) throws JSONException {
        return Detail.read(response, sessionLibraryId);
    }

    static PlaybackHistory playbackHistory(Session session)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        JSONObject response = request(session.endpoint, "/api/playback", "GET", session.token, null);
        return readPlaybackHistoryResponse(response, session);
    }

    static PlaybackHistory readPlaybackHistoryResponse(JSONObject response, Session session)
            throws JSONException {
        requirePlaybackSync(session);
        if (!response.optBoolean("ok") || !session.libraryId.equals(readText(response, "libraryId"))) {
            throw new JSONException("Invalid playback history response");
        }
        JSONArray array = response.getJSONArray("recent");
        if (array.length() > 60) throw new JSONException("Playback history is too large");
        List<PlaybackRecent> items = new ArrayList<>(array.length());
        Set<String> seen = new HashSet<>();
        for (int index = 0; index < array.length(); index++) {
            JSONObject row = array.getJSONObject(index);
            Resource resource = Resource.read(row.getJSONObject("resource"));
            PlaybackProgress progress = readPlaybackProgress(row);
            if (resource.resourceId.isEmpty()
                    || (!"audio".equals(resource.type) && !"video".equals(resource.type))) continue;
            if (seen.add(resource.resourceId)) items.add(new PlaybackRecent(resource, progress));
        }
        return new PlaybackHistory(session.libraryId, items);
    }

    static Resource resolvePlayback(Session session, String playbackId)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        if (!isPlaybackId(playbackId)) throw new JSONException("Invalid playback identity");
        JSONObject response = request(session.endpoint,
                "/api/playback/resolve/" + playbackId, "GET", session.token, null);
        return readPlaybackResolutionResponse(response);
    }

    static Resource readPlaybackResolutionResponse(JSONObject response) throws JSONException {
        if (!response.optBoolean("ok")) throw new JSONException("Invalid playback resolution response");
        Resource resource = Resource.read(response.getJSONObject("resource"));
        if (resource.resourceId.isEmpty()
                || (!"audio".equals(resource.type) && !"video".equals(resource.type))) {
            throw new JSONException("Invalid playback resource");
        }
        return resource;
    }

    static PlaybackProgress readPlayback(Session session, String resourceId)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        JSONObject payload = new JSONObject();
        payload.put("action", "read");
        JSONObject response = request(session.endpoint,
                playbackPath(resourceId), "POST", session.token, payload);
        return readPlaybackResponse(response);
    }

    static PlaybackProgress readPlaybackResponse(JSONObject response) throws JSONException {
        if (!response.optBoolean("ok")) throw new JSONException("Invalid playback read response");
        Object value = response.opt("progress");
        if (value == null || value == JSONObject.NULL) return null;
        if (!(value instanceof JSONObject)) throw new JSONException("Invalid playback progress");
        return readPlaybackProgress((JSONObject) value);
    }

    static PlaybackBegin beginPlayback(Session session, String resourceId)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        JSONObject payload = new JSONObject();
        payload.put("action", "begin");
        JSONObject response = request(session.endpoint,
                playbackPath(resourceId), "POST", session.token, payload);
        return readPlaybackBeginResponse(response);
    }

    static PlaybackBegin readPlaybackBeginResponse(JSONObject response) throws JSONException {
        String lease = readText(response, "lease");
        if (!response.optBoolean("ok") || !isPlaybackId(lease)) {
            throw new JSONException("Invalid playback lease response");
        }
        return new PlaybackBegin(lease);
    }

    static void savePlaybackPosition(Session session, String resourceId, String lease, long sequence,
                                    long positionMs, long durationMs, boolean completed)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        if (!isPlaybackId(lease) || sequence <= 0 || positionMs < 0 || durationMs < 0) {
            throw new JSONException("Invalid playback checkpoint");
        }
        JSONObject payload = new JSONObject();
        payload.put("action", "position");
        payload.put("lease", lease);
        payload.put("sequence", sequence);
        payload.put("positionMs", positionMs);
        payload.put("durationMs", durationMs);
        payload.put("completed", completed);
        JSONObject response = request(session.endpoint,
                playbackPath(resourceId), "POST", session.token, payload);
        if (!response.optBoolean("ok")) throw new JSONException("Invalid playback checkpoint response");
    }

    static void closePlayback(Session session, String resourceId, String lease)
            throws IOException, JSONException, ApiError {
        requirePlaybackSync(session);
        if (!isPlaybackId(lease)) throw new JSONException("Invalid playback lease");
        JSONObject payload = new JSONObject();
        payload.put("action", "close");
        payload.put("lease", lease);
        JSONObject response = request(session.endpoint,
                playbackPath(resourceId), "POST", session.token, payload);
        if (!response.optBoolean("ok")) throw new JSONException("Invalid playback close response");
    }

    private static void requirePlaybackSync(Session session) throws JSONException {
        if (session == null || !session.playbackSyncEnabled || !isPlaybackId(session.libraryId)) {
            throw new JSONException("This session does not support playback sync");
        }
    }

    private static boolean isPlaybackId(String value) {
        return value != null && PLAYBACK_ID.matcher(value).matches();
    }

    private static PlaybackProgress readPlaybackProgress(JSONObject object) throws JSONException {
        Object position = object.opt("positionMs");
        Object duration = object.opt("durationMs");
        Object completedValue = object.opt("completed");
        Object updatedAt = object.opt("updatedAtMs");
        if (!(position instanceof Number) || !(duration instanceof Number)
                || !(completedValue instanceof Boolean) || !(updatedAt instanceof Number)) {
            throw new JSONException("Invalid playback progress");
        }
        long positionMs = ((Number) position).longValue();
        long durationMs = ((Number) duration).longValue();
        long updatedAtMs = ((Number) updatedAt).longValue();
        if (positionMs < 0 || durationMs < 0 || updatedAtMs < 0) {
            throw new JSONException("Negative playback progress");
        }
        return new PlaybackProgress(positionMs, durationMs, (Boolean) completedValue, updatedAtMs);
    }

    static List<Resource> similar(Session session, String resourceId)
            throws IOException, JSONException, ApiError {
        JSONObject response = request(session.endpoint, resourcePath(resourceId) + "/similar",
                "GET", session.token, null);
        JSONArray array = response.getJSONArray("items");
        List<Resource> items = new ArrayList<>(Math.min(array.length(), 6));
        for (int index = 0; index < array.length() && index < 6; index++) {
            Resource item = Resource.read(array.getJSONObject(index));
            if (!item.resourceId.isEmpty() && !item.resourceId.equals(resourceId)) items.add(item);
        }
        return Collections.unmodifiableList(items);
    }

    static boolean setFavorite(Session session, String resourceId, boolean favorite)
            throws IOException, JSONException, ApiError {
        JSONObject payload = new JSONObject();
        payload.put("favorite", favorite);
        JSONObject response = request(session.endpoint, resourcePath(resourceId) + "/favorite",
                "PUT", session.token, payload);
        Object saved = response.opt("favorite");
        if (!(saved instanceof Boolean)) throw new JSONException("Invalid favorite response");
        return (Boolean) saved;
    }

    static MediaSource media(Session session, String resourceId, String kind) throws JSONException {
        return new MediaSource(session, resourcePath(resourceId) + "/media", kind);
    }

    private static String resourcePath(String resourceId) throws JSONException {
        if (!PAIRED_HANDLE.matcher(resourceId).matches()) {
            throw new JSONException("Invalid resource identifier");
        }
        return "/api/resource/" + resourceId;
    }

    private static String playbackPath(String resourceId) throws JSONException {
        if (!PAIRED_HANDLE.matcher(resourceId).matches()) {
            throw new JSONException("Invalid resource identifier");
        }
        return "/api/resources/" + resourceId + "/playback";
    }

    private static String readerPath(Session session, String kind, String handle) throws JSONException {
        if (session == null || !session.visualReaderEnabled
                || !PAIRED_HANDLE.matcher(handle == null ? "" : handle).matches()) {
            throw new JSONException("Invalid reader request");
        }
        return "/api/" + kind + "/" + handle;
    }

    static int albumPageCount(Session session, String handle) throws IOException, JSONException, ApiError {
        String path = readerPath(session, "album", handle);
        JSONObject response = request(session.endpoint, path, "GET", session.token, null);
        return readAlbumPageCount(response);
    }

    static int readAlbumPageCount(JSONObject response) throws JSONException {
        int count = readRequiredCount(response, "pageCount");
        JSONArray pages = response.getJSONArray("pages");
        if (count == 0 || count != pages.length()) throw new JSONException("Invalid album size");
        for (int index = 0; index < count; index++) {
            if (readRequiredCount(pages.getJSONObject(index), "index") != index) {
                throw new JSONException("Invalid album order");
            }
        }
        return count;
    }

    static JSONObject textChunk(Session session, String handle, int offset)
            throws IOException, JSONException, ApiError {
        if (offset < 0) throw new JSONException("Invalid text offset");
        String path = readerPath(session, "text", handle) + "?offset=" + offset;
        return request(session.endpoint, path, "GET", session.token, null);
    }

    static byte[] readerImage(Session session, String handle, int albumPage)
            throws IOException, JSONException, ApiError {
        try {
            return readerImage(session, handle, albumPage, null);
        } catch (ImageReadFailure failure) {
            throw failure.error;
        }
    }

    interface ImageObserver {
        void opened();
        void pinVerified();
        void responseFailed(IOException error);
        void response(int status);
        void reading();
        void streamOpened();
        void read(int count);
        void readFailed(int count);
    }

    interface ImageRequest { byte[] get() throws Exception; }
    interface ImageResponseCode { int get() throws IOException; }

    enum ImageReadStage { HEAD, BODY }

    static byte[] recoverImageRead(ImageRequest first, ImageRequest retry,
                                   java.util.function.BooleanSupplier current,
                                   java.util.function.Consumer<ImageReadStage> retrying)
            throws Exception {
        try {
            return first.get();
        } catch (ImageReadFailure failure) {
            if (!canRetryImageRead(failure.error) || !current.getAsBoolean()) throw failure.error;
            if (retrying != null) retrying.accept(failure.stage);
        }
        try {
            return retry.get();
        } catch (ImageReadFailure failure) {
            throw failure.error;
        }
    }

    private static boolean canRetryImageRead(SSLException error) {
        if (Thread.currentThread().isInterrupted() || LanEndpoint.isSecureVerificationFailure(error)) {
            return false;
        }
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof InterruptedIOException || cause instanceof InterruptedException) return false;
        }
        return true;
    }

    private static final class ImageReadFailure extends IOException {
        final SSLException error;
        final ImageReadStage stage;
        final int bytesRead;

        ImageReadFailure(SSLException error, ImageReadStage stage, int bytesRead) {
            super(error);
            this.error = error;
            this.stage = stage;
            this.bytesRead = bytesRead;
        }
    }

    static byte[] readerImage(Session session, String handle, int albumPage,
                              ImageObserver observer)
            throws IOException, JSONException, ApiError {
        String path = albumPage < 0 ? readerPath(session, "image", handle)
                : readerPath(session, "album", handle) + "/page/" + albumPage;
        java.util.concurrent.atomic.AtomicBoolean pinVerified = new java.util.concurrent.atomic.AtomicBoolean();
        HttpURLConnection connection = open(session.endpoint, path, "GET", session.token, () -> {
            pinVerified.set(true);
            if (observer != null) observer.pinVerified();
        });
        connection.setRequestProperty("Accept", "image/*");
        connection.setRequestProperty("Accept-Encoding", "identity");
        try {
            if (observer != null) observer.opened();
            int status = readImageResponseCode(connection::getResponseCode, pinVerified::get, observer);
            if (observer != null) observer.response(status);
            if (status != 200) throw new ApiError(status, "");
            String contentType = connection.getContentType();
            String mime = contentType == null ? "" : contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
            if (!java.util.Arrays.asList("image/png", "image/jpeg", "image/gif", "image/webp",
                    "image/bmp", "image/avif", "image/x-ms-bmp", "image/x-icon",
                    "image/vnd.microsoft.icon").contains(mime)
                    || connection.getContentLengthLong() > MAX_IMAGE_BYTES) {
                throw new IOException("Invalid image response");
            }
            if (observer != null) observer.reading();
            try (InputStream stream = connection.getInputStream()) {
                if (observer != null) observer.streamOpened();
                byte[] bytes = readImageBody(stream, observer);
                if (observer != null) observer.read(bytes.length);
                return bytes;
            }
        } finally {
            connection.disconnect();
        }
    }

    static int readImageResponseCode(ImageResponseCode responseCode,
                                     java.util.function.BooleanSupplier pinVerified,
                                     ImageObserver observer) throws IOException {
        try {
            return responseCode.get();
        } catch (IOException error) {
            if (observer != null) observer.responseFailed(error);
            if (error instanceof SSLException && pinVerified.getAsBoolean()) {
                throw new ImageReadFailure((SSLException) error, ImageReadStage.HEAD, 0);
            }
            throw error;
        }
    }

    static byte[] readImageBody(InputStream stream, ImageObserver observer) throws IOException {
        try {
            return readBytes(stream, MAX_IMAGE_BYTES, true);
        } catch (ImageReadFailure failure) {
            if (observer != null) observer.readFailed(failure.bytesRead);
            throw failure;
        }
    }

    static byte[] cover(Session session, String coverId) throws IOException {
        if (!PAIRED_HANDLE.matcher(coverId).matches()) return null;
        HttpURLConnection connection =
                open(session.endpoint, "/api/cover/" + coverId, "GET", session.token);
        connection.setRequestProperty("Accept", "image/png");
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setConnectTimeout(2500);
        connection.setReadTimeout(2500);
        try {
            if (connection.getResponseCode() != 200
                    || connection.getContentLengthLong() > MAX_BODY_BYTES) return null;
            String contentType = connection.getContentType();
            if (contentType == null
                    || !contentType.split(";", 2)[0].trim().equalsIgnoreCase("image/png")) {
                return null;
            }
            try (InputStream stream = connection.getInputStream()) {
                return readBytes(stream);
            }
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(LanEndpoint endpoint, String path, String method, String token)
            throws IOException {
        return open(endpoint, path, method, token, null);
    }

    private static HttpURLConnection open(LanEndpoint endpoint, String path, String method, String token,
                                          Runnable pinVerified) throws IOException {
        if (endpoint == null) throw new IOException("LAN endpoint is unavailable");
        URL url = endpoint.url(path);
        HttpURLConnection connection;
        if (endpoint.isPinnedHttps()) {
            HttpsURLConnection secure = (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY);
            secure.setSSLSocketFactory(endpoint.createPinnedSocketFactory(pinVerified));
            connection = secure;
        } else if (endpoint.isLegacyHttp()) {
            connection = (HttpURLConnection) url.openConnection(Proxy.NO_PROXY);
        } else {
            throw new IOException("Unsupported LAN transport");
        }
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setRequestProperty("Connection", "close");
        connection.setConnectTimeout(4000);
        connection.setReadTimeout(4000);
        connection.setRequestMethod(method);
        if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
        return connection;
    }

    private static JSONObject request(
            LanEndpoint endpoint, String path, String method, String token, JSONObject payload
    ) throws IOException, JSONException, ApiError {
        HttpURLConnection connection = open(endpoint, path, method, token);
        connection.setRequestProperty("Accept", "application/json");

        try {
            if ("POST".equals(method) || payload != null) {
                byte[] bytes = payload == null ? new byte[0]
                        : payload.toString().getBytes(StandardCharsets.UTF_8);
                if (payload != null) {
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                }
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setDoOutput(true);
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(bytes);
                }
            }

            int status = connection.getResponseCode();
            if (status == 401) throw new ApiError(status, "UNAUTHORIZED");
            if (status >= 200 && status < 300) {
                if (status == 204) return new JSONObject();
                try (InputStream stream = connection.getInputStream()) {
                    return new JSONObject(readBody(stream));
                }
            }

            String errorCode = "";
            if (status >= 400) {
                try (InputStream stream = connection.getErrorStream()) {
                    if (stream != null) {
                        errorCode = new JSONObject(readBody(stream)).optString("error");
                    }
                } catch (IOException | JSONException ignored) {
                    // The HTTP status still describes the failure when the error body is unreadable.
                }
            }
            throw new ApiError(status, errorCode);
        } finally {
            connection.disconnect();
        }
    }

    private static String readBody(InputStream stream) throws IOException {
        return new String(readBytes(stream), StandardCharsets.UTF_8);
    }

    private static byte[] readBytes(InputStream stream) throws IOException {
        return readBytes(stream, MAX_BODY_BYTES);
    }

    private static byte[] readBytes(InputStream stream, int maximum) throws IOException {
        return readBytes(stream, maximum, false);
    }

    private static byte[] readBytes(InputStream stream, int maximum, boolean imageBody) throws IOException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        while (true) {
            int bytes;
            try {
                bytes = stream.read(buffer);
            } catch (SSLException error) {
                if (imageBody) throw new ImageReadFailure(error, ImageReadStage.BODY, output.size());
                throw error;
            }
            if (bytes < 0) break;
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            if (output.size() + bytes > maximum || System.nanoTime() > deadline) {
                throw new IOException("Response exceeded the size or time limit");
            }
            output.write(buffer, 0, bytes);
        }
        return output.toByteArray();
    }

    static final class Session {
        final String address;
        final LanEndpoint endpoint;
        private final String token;
        final boolean recentHandleAckEnabled;
        final boolean playbackSyncEnabled;
        final boolean visualReaderEnabled;
        final String libraryId;

        private Session(LanEndpoint endpoint, String token) {
            this(endpoint, token, false);
        }

        Session(LanEndpoint endpoint, String token, boolean recentHandleAckEnabled) {
            this(endpoint, token, recentHandleAckEnabled, false, "");
        }

        Session(LanEndpoint endpoint, String token, boolean recentHandleAckEnabled,
                boolean playbackSyncEnabled, String libraryId) {
            this(endpoint, token, recentHandleAckEnabled, playbackSyncEnabled, libraryId, false);
        }

        Session(LanEndpoint endpoint, String token, boolean recentHandleAckEnabled,
                boolean playbackSyncEnabled, String libraryId, boolean visualReaderEnabled) {
            if (endpoint == null) throw new IllegalArgumentException("LAN endpoint is required");
            this.endpoint = endpoint;
            this.address = endpoint.origin();
            this.token = token;
            this.recentHandleAckEnabled = recentHandleAckEnabled;
            this.playbackSyncEnabled = playbackSyncEnabled && isPlaybackId(libraryId);
            this.visualReaderEnabled = visualReaderEnabled && endpoint.isPinnedHttps();
            this.libraryId = (this.playbackSyncEnabled || this.visualReaderEnabled) && isPlaybackId(libraryId)
                    ? libraryId : "";
        }
    }

    static final class PlaybackProgress {
        final long positionMs;
        final long durationMs;
        final boolean completed;
        final long updatedAtMs;

        PlaybackProgress(long positionMs, long durationMs, boolean completed, long updatedAtMs) {
            this.positionMs = positionMs;
            this.durationMs = durationMs;
            this.completed = completed;
            this.updatedAtMs = updatedAtMs;
        }
    }

    static final class PlaybackBegin {
        final String lease;

        PlaybackBegin(String lease) {
            this.lease = lease;
        }
    }

    static final class PlaybackRecent {
        final Resource resource;
        final PlaybackProgress progress;

        PlaybackRecent(Resource resource, PlaybackProgress progress) {
            this.resource = resource;
            this.progress = progress;
        }
    }

    static final class PlaybackHistory {
        final String libraryId;
        final List<PlaybackRecent> items;

        PlaybackHistory(String libraryId, List<PlaybackRecent> items) {
            this.libraryId = libraryId;
            this.items = Collections.unmodifiableList(new ArrayList<>(items));
        }
    }

    static final class PlaybackIdentity {
        final String libraryId;
        final String playbackId;

        PlaybackIdentity(String libraryId, String playbackId) {
            this.libraryId = libraryId;
            this.playbackId = playbackId;
        }
    }

    static final class RecentHandleSnapshot {
        final Session session;
        final long revision;
        final List<String> resourceIds;

        private RecentHandleSnapshot(Session session, long revision, List<String> resourceIds) {
            this.session = session;
            this.revision = revision;
            this.resourceIds = Collections.unmodifiableList(new ArrayList<>(resourceIds));
        }
    }

    /** Main-thread state for a latest-only acknowledgement queue. */
    static final class RecentHandleQueue {
        private Session session;
        private long revision;
        private RecentHandleSnapshot pending;
        private boolean inFlight;
        private boolean retryRequested;

        void reset(Session activeSession) {
            session = activeSession;
            revision = 0;
            pending = null;
            inFlight = false;
            retryRequested = false;
        }

        RecentHandleSnapshot accept(Session activeSession, List<String> resourceIds) {
            if (activeSession == null || activeSession != session || !activeSession.recentHandleAckEnabled ||
                    resourceIds == null || resourceIds.size() > 6 || revision >= MAX_SAFE_REVISION) {
                return null;
            }
            Set<String> unique = new HashSet<>();
            for (String resourceId : resourceIds) {
                if (resourceId == null || !PAIRED_HANDLE.matcher(resourceId).matches() || !unique.add(resourceId)) {
                    return null;
                }
            }
            pending = new RecentHandleSnapshot(activeSession, ++revision, resourceIds);
            return beginPending();
        }

        RecentHandleSnapshot retryOpportunity(Session activeSession) {
            if (activeSession != session || pending == null) return null;
            if (inFlight) {
                retryRequested = true;
                return null;
            }
            return beginPending();
        }

        RecentHandleSnapshot completed(RecentHandleSnapshot sent) {
            return finish(sent, false);
        }

        RecentHandleSnapshot failed(RecentHandleSnapshot sent) {
            return finish(sent, true);
        }

        private RecentHandleSnapshot finish(RecentHandleSnapshot sent, boolean failed) {
            if (sent == null || sent.session != session) return null;
            inFlight = false;
            if (!failed && pending != null && pending.revision == sent.revision) pending = null;
            boolean hasNewerSnapshot = pending != null && pending.revision > sent.revision;
            boolean retryWasRequested = failed && retryRequested && pending != null;
            retryRequested = false;
            if (hasNewerSnapshot || retryWasRequested) return beginPending();
            return null;
        }

        private RecentHandleSnapshot beginPending() {
            if (pending == null || inFlight) return null;
            inFlight = true;
            retryRequested = false;
            return pending;
        }
    }

    static final class MediaSource extends MediaDataSource {
        private static final int CHUNK_SIZE = 512 * 1024;
        private static final int MAX_CACHED_CHUNKS = 3;
        private static final int MAX_READ_ATTEMPTS = 3;
        private final Session session;
        private final String path;
        private final String kind;
        private RequestBudget coldBlockBudget;
        // Extractors can alternate between metadata and samples at different offsets.
        private final LinkedHashMap<Long, byte[]> chunks =
                new LinkedHashMap<>(MAX_CACHED_CHUNKS, 1f, true);
        private volatile boolean closed;
        private volatile HttpURLConnection active;
        volatile int httpStatus;
        volatile MediaFailure failure = MediaFailure.NONE;
        private long length = -1;
        private InputStream stream;
        private long streamOffset = -1;
        private long streamEnd = -1;

        private MediaSource(Session session, String path, String kind) {
            this.session = session;
            this.path = path;
            this.kind = kind;
        }

        @Override
        public synchronized long getSize() throws IOException {
            if (closed) throw new InterruptedIOException();
            if (length < 0) {
                if (coldBlockBudget == null || !coldBlockBudget.hasRemaining()) {
                    coldBlockBudget = new RequestBudget();
                }
                openStreamWithRetry(0, CHUNK_SIZE, coldBlockBudget);
            }
            return length;
        }

        @Override
        public synchronized int readAt(long position, byte[] buffer, int offset, int size)
                throws IOException {
            if (size == 0) return 0;
            long total = getSize();
            if (position < 0 || position >= total) return -1;
            long firstStart = position - position % CHUNK_SIZE;
            if (firstStart != 0 && streamOffset == 0) {
                disconnect();
                coldBlockBudget = null;
            }
            int requested = (int) Math.min(size, total - position);
            int copied = 0;
            while (copied < requested) {
                long start = position - position % CHUNK_SIZE;
                byte[] chunk = chunks.get(start);
                if (chunk == null) {
                    if (chunks.size() == MAX_CACHED_CHUNKS) {
                        chunks.remove(chunks.keySet().iterator().next());
                    }
                    int count = (int) Math.min(CHUNK_SIZE, total - start);
                    RequestBudget budget = budgetForRange(start);
                    chunk = readChunk(start, count, budget);
                    chunks.put(start, chunk);
                    if (start == 0) coldBlockBudget = null;
                }
                int index = (int) (position - start);
                int count = Math.min(requested - copied, chunk.length - index);
                System.arraycopy(chunk, index, buffer, offset + copied, count);
                position += count;
                copied += count;
            }
            return copied;
        }

        private RequestBudget budgetForRange(long start) {
            if (start != 0) return new RequestBudget();
            if (coldBlockBudget == null
                    || (!coldBlockBudget.hasRemaining() && streamOffset != 0)) {
                coldBlockBudget = new RequestBudget();
            }
            return coldBlockBudget;
        }

        private byte[] readChunk(long start, int count, RequestBudget budget) throws IOException {
            byte[] buffer = new byte[count];
            IOException lastError = null;
            while (true) {
                try {
                    if (streamOffset != start || streamEnd != start + count) {
                        if (!budget.consume()) {
                            throw lastError == null
                                    ? new IOException("Media read retry budget exhausted") : lastError;
                        }
                        openStream(start, start + count - 1L);
                    }
                    fillChunk(buffer);
                    disconnect();
                    failure = MediaFailure.NONE;
                    return buffer;
                } catch (IOException error) {
                    lastError = error;
                    disconnect();
                    if (closed) {
                        failure = MediaFailure.CANCELLED;
                        throw error;
                    }
                    if (failure == MediaFailure.NONE) failure = MediaFailure.NETWORK;
                    if (failure != MediaFailure.NETWORK || !budget.hasRemaining()) {
                        throw error;
                    }
                    waitBeforeRetry(budget.attemptsUsed() - 1);
                }
            }
        }

        private void fillChunk(byte[] buffer) throws IOException {
            int offset = 0;
            while (offset < buffer.length) {
                if (closed) throw new InterruptedIOException();
                int received = stream.read(buffer, offset, buffer.length - offset);
                if (received < 0) throw new IOException("Incomplete media response");
                offset += received;
            }
        }

        private void openStreamWithRetry(long start, int count, RequestBudget budget)
                throws IOException {
            IOException lastError = null;
            while (budget.consume()) {
                try {
                    openStream(start, start + count - 1L);
                    return;
                } catch (IOException error) {
                    lastError = error;
                    disconnect();
                    if (closed) {
                        failure = MediaFailure.CANCELLED;
                        throw error;
                    }
                    if (failure != MediaFailure.NETWORK || !budget.hasRemaining()) {
                        throw error;
                    }
                    waitBeforeRetry(budget.attemptsUsed() - 1);
                }
            }
            throw lastError == null ? new IOException("Media request failed") : lastError;
        }

        private void openStream(long start, long requestedEnd) throws IOException {
            disconnect();
            if (closed) {
                failure = MediaFailure.CANCELLED;
                throw new InterruptedIOException();
            }
            httpStatus = 0;
            failure = MediaFailure.NONE;
            HttpURLConnection connection = null;
            try {
                connection = open(session.endpoint, path, "GET", session.token);
                connection.setRequestProperty("Accept", kind + "/*");
                connection.setRequestProperty("Accept-Encoding", "identity");
                connection.setRequestProperty("Range", "bytes=" + start + "-" + requestedEnd);
                active = connection;
                if (closed) throw new InterruptedIOException();
                httpStatus = connection.getResponseCode();
                if (httpStatus == 401 || httpStatus == 403) {
                    throw new MediaRequestException(MediaFailure.SESSION_INVALID,
                            "Media session is no longer valid");
                }
                if (httpStatus == 404 || httpStatus == 410) {
                    throw new MediaRequestException(MediaFailure.RESOURCE_UNAVAILABLE,
                            "Media resource is no longer available");
                }
                if (httpStatus == 408 || httpStatus == 429 || httpStatus >= 500) {
                    throw new MediaRequestException(MediaFailure.NETWORK,
                            "Media server temporarily unavailable");
                }
                if (httpStatus != HttpURLConnection.HTTP_PARTIAL) {
                    throw new MediaRequestException(MediaFailure.INVALID_MEDIA,
                            "Unexpected media response");
                }
                String type = connection.getContentType();
                String mediaType = type == null ? "" : type.split(";", 2)[0].trim();
                if (!mediaType.toLowerCase(Locale.ROOT).startsWith(kind + "/")) {
                    throw new MediaRequestException(MediaFailure.INVALID_MEDIA,
                            "Unexpected media content type");
                }
                Matcher rangeMatch = CONTENT_RANGE.matcher(
                        connection.getHeaderField("Content-Range") == null ? ""
                                : connection.getHeaderField("Content-Range").trim());
                if (!rangeMatch.matches()) {
                    throw new MediaRequestException(MediaFailure.INVALID_MEDIA,
                            "Invalid media range");
                }
                long rangeStart = parseRangeNumber(rangeMatch.group(1));
                long rangeEnd = parseRangeNumber(rangeMatch.group(2));
                long size = parseRangeNumber(rangeMatch.group(3));
                long expectedEnd = Math.min(requestedEnd, size - 1);
                long expectedBytes = expectedEnd - start + 1;
                if (size <= 0 || rangeStart != start || rangeEnd != expectedEnd
                        || rangeEnd < rangeStart || expectedBytes <= 0
                        || connection.getContentLengthLong() != expectedBytes
                        || (length >= 0 && length != size)) {
                    throw new MediaRequestException(MediaFailure.INVALID_MEDIA,
                            "Invalid media range length");
                }
                stream = connection.getInputStream();
                streamOffset = start;
                streamEnd = rangeEnd + 1;
                length = size;
            } catch (IOException error) {
                if (error instanceof MediaRequestException) {
                    failure = ((MediaRequestException) error).failure;
                } else if (closed) {
                    failure = MediaFailure.CANCELLED;
                } else {
                    failure = MediaFailure.NETWORK;
                }
                if (connection != null) disconnect();
                throw error;
            }
        }

        private static long parseRangeNumber(String value) throws IOException {
            try {
                return Long.parseLong(value);
            } catch (NumberFormatException error) {
                throw new MediaRequestException(MediaFailure.INVALID_MEDIA,
                        "Invalid media range number");
            }
        }

        private void waitBeforeRetry(int attempt) throws IOException {
            if (closed || Thread.currentThread().isInterrupted()) {
                failure = MediaFailure.CANCELLED;
                throw new InterruptedIOException();
            }
            try {
                Thread.sleep(attempt == 0 ? 120 : 300);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                failure = MediaFailure.CANCELLED;
                InterruptedIOException interrupted = new InterruptedIOException();
                interrupted.initCause(error);
                throw interrupted;
            }
        }

        private void disconnect() {
            HttpURLConnection connection = active;
            active = null;
            stream = null;
            streamOffset = -1;
            streamEnd = -1;
            if (connection != null) connection.disconnect();
        }

        @Override
        public void close() {
            closed = true;
            failure = MediaFailure.CANCELLED;
            HttpURLConnection connection = active;
            if (connection != null) connection.disconnect();
        }

        private static final class RequestBudget {
            private int attempts;

            boolean consume() {
                if (attempts >= MAX_READ_ATTEMPTS) return false;
                attempts++;
                return true;
            }

            boolean hasRemaining() {
                return attempts < MAX_READ_ATTEMPTS;
            }

            int attemptsUsed() {
                return attempts;
            }
        }
    }

    enum MediaFailure {
        NONE,
        NETWORK,
        SESSION_INVALID,
        RESOURCE_UNAVAILABLE,
        INVALID_MEDIA,
        CANCELLED
    }

    private static final class MediaRequestException extends IOException {
        final MediaFailure failure;

        MediaRequestException(MediaFailure failure, String message) {
            super(message);
            this.failure = failure;
        }
    }

    private static final Pattern CONTENT_RANGE = Pattern.compile(
            "bytes ([0-9]+)-([0-9]+)/([0-9]+)", Pattern.CASE_INSENSITIVE);

    static final class ApiError extends Exception {
        final int status;
        final String code;

        private ApiError(int status, String code) {
            this.status = status;
            this.code = code;
        }
    }

    static final class Resource {
        final String name;
        final String type;
        final List<String> tags;
        final String coverId;
        final String resourceId;
        final int durationSeconds;
        final String readerKind;

        private Resource(String name, String type, List<String> tags, String coverId,
                         String resourceId, int durationSeconds, String readerKind) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.coverId = coverId;
            this.resourceId = resourceId;
            this.durationSeconds = durationSeconds;
            this.readerKind = readerKind;
        }

        private static Resource read(JSONObject object) throws JSONException {
            String coverId = readHandle(object, "coverId");
            String resourceId = readHandle(object, "resourceId");
            return new Resource(object.getString("name"), object.getString("type"),
                    readTags(object), coverId, resourceId == null ? "" : resourceId,
                    Math.max(0, object.optInt("durationSeconds", 0)), readReaderKind(object, "mediaKind"));
        }
    }

    static final class Detail {
        final String name;
        final String type;
        final List<String> tags;
        final String description;
        final String websiteUrl;
        final Boolean favorite;
        final String mediaKind;
        final PlaybackIdentity playbackIdentity;
        final String readerKind;
        final String readingId;

        private Detail(String name, String type, List<String> tags, String description,
                       String websiteUrl, Boolean favorite, String mediaKind,
                       PlaybackIdentity playbackIdentity, String readerKind, String readingId) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.description = description;
            this.websiteUrl = websiteUrl;
            this.favorite = favorite;
            this.mediaKind = mediaKind;
            this.playbackIdentity = playbackIdentity;
            this.readerKind = readerKind;
            this.readingId = readingId;
        }

        static Detail summary(Resource resource) {
            return new Detail(resource.name, resource.type, resource.tags, "", "", null, "", null, "", null);
        }

        private static Detail read(JSONObject object, String sessionLibraryId) throws JSONException {
            String type = object.getString("type");
            String url = "website".equals(type) ? safeWebsiteUrl(readText(object, "websiteUrl")) : "";
            Object favorite = object.opt("favorite");
            String kind = readText(object, "mediaKind");
            if (!"audio".equals(kind) && !"video".equals(kind)) kind = "";
            PlaybackIdentity identity = null;
            JSONObject identityObject = object.optJSONObject("playbackIdentity");
            if (identityObject != null) {
                String libraryId = readText(identityObject, "libraryId");
                String playbackId = readText(identityObject, "playbackId");
                if (isPlaybackId(libraryId) && libraryId.equals(sessionLibraryId)
                        && isPlaybackId(playbackId) && ("audio".equals(kind) || "video".equals(kind))) {
                    identity = new PlaybackIdentity(libraryId, playbackId);
                }
            }
            return new Detail(object.getString("name"), type, readTags(object),
                    readText(object, "description"), url,
                    favorite instanceof Boolean ? (Boolean) favorite : null, kind, identity, readReaderKind(object, "readerKind"),
                    readHandle(object, "readingId"));
        }
    }

    private static String readReaderKind(JSONObject object, String key) {
        String value = readText(object, key);
        switch (value) {
            case "image":
            case "gif":
            case "album":
            case "text":
                return value;
            default:
                return "";
        }
    }

    private static List<String> readTags(JSONObject object) throws JSONException {
        JSONArray items = object.getJSONArray("tags");
        List<String> tags = new ArrayList<>(items.length());
        for (int index = 0; index < items.length(); index++) {
            tags.add(items.getString(index));
        }
        return Collections.unmodifiableList(tags);
    }

    private static String readText(JSONObject object, String key) {
        Object value = object.opt(key);
        return value instanceof String ? (String) value : "";
    }

    private static boolean readOptionalBoolean(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) return false;
        if (value instanceof Boolean) return (Boolean) value;
        throw new JSONException("Invalid " + key + " capability");
    }

    private static String readThemePack(JSONObject object) {
        String theme = readText(object, "themePack");
        return "a".equals(theme) || "b".equals(theme) || "d".equals(theme) ? theme : "";
    }

    private static String readHandle(JSONObject object, String key) {
        String value = readText(object, key);
        return PAIRED_HANDLE.matcher(value).matches() ? value : null;
    }

    private static String safeWebsiteUrl(String value) {
        try {
            URI address = new URI(value);
            String scheme = address.getScheme();
            if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                    && address.getHost() != null && address.getRawUserInfo() == null
                    && (address.getPort() == -1 || (address.getPort() > 0 && address.getPort() <= 65535))) {
                return address.toASCIIString();
            }
        } catch (URISyntaxException ignored) {
            // Invalid or unsupported URLs have no mobile open action.
        }
        return "";
    }

    static final class Page {
        final List<Resource> items;
        final int total;
        final int number;
        final int pageCount;
        final String themePack;
        final boolean favoritesEnabled;
        final boolean tagFilterEnabled;
        final boolean similarEnabled;
        final boolean homeEnabled;
        final boolean categoryFilterEnabled;
        final boolean folderBrowseEnabled;
        final boolean mediaGroupsEnabled;

        private Page(List<Resource> items, int total, int number, int pageSize, String themePack,
                     boolean favoritesEnabled, boolean tagFilterEnabled, boolean similarEnabled,
                     boolean homeEnabled, boolean categoryFilterEnabled,
                     boolean folderBrowseEnabled, boolean mediaGroupsEnabled) {
            this.items = Collections.unmodifiableList(items);
            this.total = total;
            this.number = number;
            this.pageCount = total == 0 ? 1 : (total - 1) / pageSize + 1;
            this.themePack = themePack;
            this.favoritesEnabled = favoritesEnabled;
            this.tagFilterEnabled = tagFilterEnabled;
            this.similarEnabled = similarEnabled;
            this.homeEnabled = homeEnabled;
            this.categoryFilterEnabled = categoryFilterEnabled;
            this.folderBrowseEnabled = folderBrowseEnabled;
            this.mediaGroupsEnabled = mediaGroupsEnabled;
        }

        private static Page read(JSONObject object) throws JSONException {
            int total = object.getInt("total");
            int pageSize = object.getInt("pageSize");
            int page = object.getInt("page");
            JSONArray array = object.getJSONArray("items");
            if (total < 0 || pageSize < 1 || page < 1 || array.length() > pageSize
                    || array.length() > total) {
                throw new JSONException("Invalid page response");
            }

            List<Resource> items = new ArrayList<>(array.length());
            for (int index = 0; index < array.length(); index++) {
                items.add(Resource.read(array.getJSONObject(index)));
            }
            return new Page(items, total, page, pageSize, readThemePack(object),
                    Boolean.TRUE.equals(object.opt("favoritesEnabled")),
                    Boolean.TRUE.equals(object.opt("tagFilterEnabled")),
                    Boolean.TRUE.equals(object.opt("similarEnabled")),
                    Boolean.TRUE.equals(object.opt("homeEnabled")),
                    Boolean.TRUE.equals(object.opt("categoryFilterEnabled")),
                    readOptionalBoolean(object, "folderBrowseEnabled"),
                    readOptionalBoolean(object, "mediaGroupsEnabled"));
        }
    }

    static final class Home {
        final List<Resource> recommendations;
        final List<Category> categories;
        final String recommendationsStatus;
        final String themePack;
        final boolean folderBrowseEnabled;
        final boolean mediaGroupsEnabled;

        private Home(List<Resource> recommendations, List<Category> categories,
                     String recommendationsStatus, String themePack,
                     boolean folderBrowseEnabled, boolean mediaGroupsEnabled) {
            this.recommendations = Collections.unmodifiableList(recommendations);
            this.categories = Collections.unmodifiableList(categories);
            this.recommendationsStatus = recommendationsStatus;
            this.themePack = themePack;
            this.folderBrowseEnabled = folderBrowseEnabled;
            this.mediaGroupsEnabled = mediaGroupsEnabled;
        }
    }

    static final class Category {
        final String id;
        final String title;
        final int count;
        final String kind;
        final String type;

        private Category(String id, String title, int count, String kind, String type) {
            this.id = id;
            this.title = title;
            this.count = count;
            this.kind = kind;
            this.type = type;
        }
    }

    static final class CollectionCounts {
        final Integer folders;
        final Integer resources;
        final Integer members;
        final java.util.Map<String, Integer> roles;
        final Integer still;
        final Integer gif;
        final Integer video;

        private CollectionCounts(Integer folders, Integer resources, Integer members,
                                 java.util.Map<String, Integer> roles, JSONObject media) throws JSONException {
            this.still = media == null ? null : readOptionalCount(media, "still");
            this.gif = media == null ? null : readOptionalCount(media, "gif");
            this.video = media == null ? null : readOptionalCount(media, "video");
            this.folders = folders;
            this.resources = resources;
            this.members = members;
            this.roles = Collections.unmodifiableMap(new LinkedHashMap<>(roles));
        }

        private static CollectionCounts read(JSONObject object, JSONObject media) throws JSONException {
            if (object == null) return new CollectionCounts(null, null, null,
                    Collections.<String, Integer>emptyMap(), media);
            Integer folders = readOptionalCount(object, "folders");
            Integer resources = readOptionalCount(object, "resources");
            Integer members = readOptionalCount(object, "members");
            java.util.Map<String, Integer> roles = new LinkedHashMap<>();
            Object rawRoles = object.opt("roles");
            if (rawRoles != null && rawRoles != JSONObject.NULL) {
                if (!(rawRoles instanceof JSONObject)) throw new JSONException("Invalid collection roles");
                JSONObject roleCounts = (JSONObject) rawRoles;
                Iterator<String> keys = roleCounts.keys();
                while (keys.hasNext()) {
                    String role = keys.next();
                    if (role.trim().isEmpty()) throw new JSONException("Invalid collection role");
                    Integer count = readRequiredCount(roleCounts, role);
                    roles.put(role, count);
                }
            }
            return new CollectionCounts(folders, resources, members, roles, media);
        }
    }

    static final class CollectionItem {
        final String kind;
        final String title;
        final String type;
        final String pageId;
        final String collectionId;
        final String coverId;
        final CollectionCounts counts;
        final String status;
        final Resource resource;
        final String role;
        final Integer sortOrder;
        final String creatorName;
        final String readerKind;

        private CollectionItem(String kind, String title, String type, String pageId,
                               String collectionId, String coverId, CollectionCounts counts,
                               String status, Resource resource, String role, Integer sortOrder,
                               String creatorName, String readerKind) {
            this.kind = kind;
            this.title = title;
            this.type = type;
            this.pageId = pageId;
            this.collectionId = collectionId;
            this.coverId = coverId;
            this.counts = counts;
            this.status = status;
            this.resource = resource;
            this.role = role;
            this.sortOrder = sortOrder;
            this.creatorName = creatorName;
            this.readerKind = readerKind;
        }

        private static CollectionItem readSummary(JSONObject object) throws JSONException {
            String kind = readRequiredString(object, "kind");
            if (!"folder".equals(kind) && !"group".equals(kind)) {
                throw new JSONException("Invalid collection summary kind");
            }
            String collectionId = readRequiredHandle(object, "collectionId");
            String title = readCollectionText(object, "title").trim();
            if (title.isEmpty()) title = "group".equals(kind) ? "未命名资源组" : "未命名文件夹";
            return new CollectionItem(kind, title, readCollectionText(object, "type"),
                    readCollectionText(object, "pageId"),
                    collectionId, readOptionalHandle(object, "coverId"),
                    readCollectionCounts(object), "", null, "", null,
                    readCollectionText(object, "creatorName"), "");
        }

        private static CollectionItem readChild(JSONObject object, String parentKind)
                throws JSONException {
            String kind = readRequiredString(object, "kind");
            if ("folder".equals(kind) || "group".equals(kind)) {
                return readSummary(object);
            }
            if (!"resource".equals(kind)) throw new JSONException("Invalid collection item kind");

            String status = readRequiredString(object, "status");
            String role = readCollectionText(object, "role").trim();
            Integer sortOrder = readOptionalCount(object, "sortOrder");
            Resource resource = null;
            if ("ready".equals(status)) {
                JSONObject resourceData = object.optJSONObject("resource");
                if (resourceData == null) throw new JSONException("Missing collection resource");
                resource = Resource.read(resourceData);
                if (resource.resourceId.isEmpty()) throw new JSONException("Invalid collection resource handle");
                if (!"folder".equals(parentKind) && !"group".equals(parentKind)) {
                    throw new JSONException("Invalid collection parent kind");
                }
            } else if ("missing".equals(status) || "invalid".equals(status)) {
                if (!"group".equals(parentKind) || object.has("resource")) {
                    throw new JSONException("Invalid unavailable collection resource");
                }
            } else {
                throw new JSONException("Invalid collection resource status");
            }
            String type = resource == null ? "" : resource.type;
            String title = resource == null ? "" : resource.name;
            String readerKind = readReaderKind(object, "mediaKind");
            if (readerKind.isEmpty() && resource != null) readerKind = resource.readerKind;
            return new CollectionItem(kind, title, type, "", "", null, null,
                    status, resource, role, sortOrder, "", readerKind);
        }
    }

    static final class CollectionPage {
        final String kind;
        final String title;
        final String type;
        final String pageId;
        final String collectionId;
        final String parentId;
        final String coverId;
        final CollectionCounts counts;
        final int total;
        final int number;
        final int pageSize;
        final List<CollectionItem> items;
        final List<String> creators;

        private CollectionPage(String kind, String title, String type, String pageId,
                               String collectionId, String parentId, String coverId,
                               CollectionCounts counts, int total, int number, int pageSize,
                               List<CollectionItem> items, List<String> creators) {
            this.kind = kind;
            this.title = title;
            this.type = type;
            this.pageId = pageId;
            this.collectionId = collectionId;
            this.parentId = parentId;
            this.coverId = coverId;
            this.counts = counts;
            this.total = total;
            this.number = number;
            this.pageSize = pageSize;
            this.items = Collections.unmodifiableList(new ArrayList<>(items));
            this.creators = Collections.unmodifiableList(new ArrayList<>(creators));
        }

        private static CollectionPage readRoot(JSONObject object) throws JSONException {
            PageNumbers numbers = readPageNumbers(object);
            JSONArray array = object.getJSONArray("items");
            validateCollectionPage(array, numbers);
            List<CollectionItem> items = new ArrayList<>(array.length());
            for (int index = 0; index < array.length(); index++) {
                items.add(CollectionItem.readSummary(array.getJSONObject(index)));
            }
            return new CollectionPage("", "", "", "", "", "", null,
                    readCollectionCounts(object), numbers.total,
                    numbers.page, numbers.pageSize, items, readCreators(object));
        }

        private static CollectionPage readDetails(JSONObject object, String requestedId)
                throws JSONException {
            String kind = readRequiredString(object, "kind");
            if (!"folder".equals(kind) && !"group".equals(kind)) {
                throw new JSONException("Invalid collection kind");
            }
            String collectionId = readRequiredHandle(object, "collectionId");
            if (!PAIRED_HANDLE.matcher(requestedId == null ? "" : requestedId).matches()
                    || !collectionId.equals(requestedId)) {
                throw new JSONException("Collection response handle mismatch");
            }
            String title = readCollectionText(object, "title").trim();
            if (title.isEmpty()) title = "group".equals(kind) ? "未命名资源组" : "未命名文件夹";
            String parentId = readOptionalHandle(object, "parentId");
            String coverId = readOptionalHandle(object, "coverId");
            CollectionCounts counts = readCollectionCounts(object);
            PageNumbers numbers = readPageNumbers(object);
            JSONArray array = object.getJSONArray("items");
            validateCollectionPage(array, numbers);
            List<CollectionItem> items = new ArrayList<>(array.length());
            for (int index = 0; index < array.length(); index++) {
                items.add(CollectionItem.readChild(array.getJSONObject(index), kind));
            }
            return new CollectionPage(kind, title, readCollectionText(object, "type"),
                    readCollectionText(object, "pageId"), collectionId, parentId, coverId,
                    counts, numbers.total, numbers.page, numbers.pageSize, items, Collections.emptyList());
        }
    }

    private static final class PageNumbers {
        final int total;
        final int page;
        final int pageSize;

        PageNumbers(int total, int page, int pageSize) {
            this.total = total;
            this.page = page;
            this.pageSize = pageSize;
        }
    }

    private static PageNumbers readPageNumbers(JSONObject object) throws JSONException {
        int total = readRequiredCount(object, "total");
        int page = readRequiredCount(object, "page");
        int pageSize = readRequiredCount(object, "pageSize");
        if (page < 1 || pageSize < 1) throw new JSONException("Invalid collection page numbers");
        return new PageNumbers(total, page, pageSize);
    }

    private static void validateCollectionPage(JSONArray array, PageNumbers numbers)
            throws JSONException {
        if (array.length() > numbers.pageSize || array.length() > numbers.total) {
            throw new JSONException("Invalid collection page size");
        }
    }

    private static String readRequiredString(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (!(value instanceof String) || ((String) value).trim().isEmpty()) {
            throw new JSONException("Invalid " + key);
        }
        return (String) value;
    }

    private static String readCollectionText(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) return "";
        if (!(value instanceof String)) throw new JSONException("Invalid " + key);
        return (String) value;
    }

    private static List<String> readCreators(JSONObject object) throws JSONException {
        JSONArray array = object.optJSONArray("creators");
        if (array == null) return Collections.emptyList();
        List<String> creators = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (int index = 0; index < array.length(); index++) {
            String creator = array.getString(index).trim();
            if (!creator.isEmpty() && creator.length() <= 512 && seen.add(creator)) creators.add(creator);
        }
        return creators;
    }

    private static CollectionCounts readCollectionCounts(JSONObject object) throws JSONException {
        Object value = object.opt("counts");
        if (value == null || value == JSONObject.NULL) return CollectionCounts.read(null, object.optJSONObject("mediaCounts"));
        if (!(value instanceof JSONObject)) throw new JSONException("Invalid collection counts");
        return CollectionCounts.read((JSONObject) value, object.optJSONObject("mediaCounts"));
    }

    private static String readRequiredHandle(JSONObject object, String key) throws JSONException {
        String value = readRequiredString(object, key);
        if (!PAIRED_HANDLE.matcher(value).matches()) throw new JSONException("Invalid " + key);
        return value;
    }

    private static String readOptionalHandle(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) return null;
        if (!(value instanceof String) || !PAIRED_HANDLE.matcher((String) value).matches()) {
            throw new JSONException("Invalid " + key);
        }
        return (String) value;
    }

    private static Integer readOptionalCount(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) return null;
        return checkedCount(value, key);
    }

    private static int readRequiredCount(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) throw new JSONException("Missing " + key);
        return checkedCount(value, key);
    }

    private static int checkedCount(Object value, String key) throws JSONException {
        if (!(value instanceof Number)) throw new JSONException("Invalid " + key);
        double numeric = ((Number) value).doubleValue();
        if (Double.isNaN(numeric) || Double.isInfinite(numeric) || numeric < 0
                || numeric > Integer.MAX_VALUE || numeric != Math.rint(numeric)) {
            throw new JSONException("Invalid " + key);
        }
        return (int) numeric;
    }
}
