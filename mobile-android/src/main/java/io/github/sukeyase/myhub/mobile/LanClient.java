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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

final class LanClient {
    private static final int MAX_BODY_BYTES = 512 * 1024;
    private static final Pattern PAIRED_HANDLE = Pattern.compile("[A-Za-z0-9_-]{22}");
    private static final String RECENT_HANDLES_CAPABILITY = "recent-handles-v1";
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
        return new Session(endpoint, token, supportsRecentHandleAck(serverCapabilityNames));
    }

    static List<String> pairClientCapabilities() {
        return Collections.singletonList(RECENT_HANDLES_CAPABILITY);
    }

    static boolean supportsRecentHandleAck(Iterable<String> serverCapabilities) {
        if (serverCapabilities == null) return false;
        for (String capability : serverCapabilities) {
            if (RECENT_HANDLES_CAPABILITY.equals(capability)) return true;
        }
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

    static Home home(Session session) throws IOException, JSONException, ApiError {
        JSONObject response = request(session.endpoint, "/api/home", "GET", session.token, null);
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
                readThemePack(response));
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
        return Detail.read(response);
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
        if (endpoint == null) throw new IOException("LAN endpoint is unavailable");
        URL url = endpoint.url(path);
        HttpURLConnection connection;
        if (endpoint.isPinnedHttps()) {
            HttpsURLConnection secure = (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY);
            secure.setSSLSocketFactory(endpoint.createPinnedSocketFactory());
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
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int bytes;
        while ((bytes = stream.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            if (output.size() + bytes > MAX_BODY_BYTES || System.nanoTime() > deadline) {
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

        private Session(LanEndpoint endpoint, String token) {
            this(endpoint, token, false);
        }

        Session(LanEndpoint endpoint, String token, boolean recentHandleAckEnabled) {
            if (endpoint == null) throw new IllegalArgumentException("LAN endpoint is required");
            this.endpoint = endpoint;
            this.address = endpoint.origin();
            this.token = token;
            this.recentHandleAckEnabled = recentHandleAckEnabled;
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

        private Resource(String name, String type, List<String> tags, String coverId,
                         String resourceId, int durationSeconds) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.coverId = coverId;
            this.resourceId = resourceId;
            this.durationSeconds = durationSeconds;
        }

        private static Resource read(JSONObject object) throws JSONException {
            String coverId = readHandle(object, "coverId");
            String resourceId = readHandle(object, "resourceId");
            return new Resource(object.getString("name"), object.getString("type"),
                    readTags(object), coverId, resourceId == null ? "" : resourceId,
                    Math.max(0, object.optInt("durationSeconds", 0)));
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

        private Detail(String name, String type, List<String> tags, String description,
                       String websiteUrl, Boolean favorite, String mediaKind) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.description = description;
            this.websiteUrl = websiteUrl;
            this.favorite = favorite;
            this.mediaKind = mediaKind;
        }

        static Detail summary(Resource resource) {
            return new Detail(resource.name, resource.type, resource.tags, "", "", null, "");
        }

        private static Detail read(JSONObject object) throws JSONException {
            String type = object.getString("type");
            String url = "website".equals(type) ? safeWebsiteUrl(readText(object, "websiteUrl")) : "";
            Object favorite = object.opt("favorite");
            String kind = readText(object, "mediaKind");
            if (!"audio".equals(kind) && !"video".equals(kind)) kind = "";
            return new Detail(object.getString("name"), type, readTags(object),
                    readText(object, "description"), url,
                    favorite instanceof Boolean ? (Boolean) favorite : null, kind);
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

        private Page(List<Resource> items, int total, int number, int pageSize, String themePack,
                     boolean favoritesEnabled, boolean tagFilterEnabled, boolean similarEnabled,
                     boolean homeEnabled, boolean categoryFilterEnabled) {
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
                    Boolean.TRUE.equals(object.opt("categoryFilterEnabled")));
        }
    }

    static final class Home {
        final List<Resource> recommendations;
        final List<Category> categories;
        final String recommendationsStatus;
        final String themePack;

        private Home(List<Resource> recommendations, List<Category> categories,
                     String recommendationsStatus, String themePack) {
            this.recommendations = Collections.unmodifiableList(recommendations);
            this.categories = Collections.unmodifiableList(categories);
            this.recommendationsStatus = recommendationsStatus;
            this.themePack = themePack;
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
}
