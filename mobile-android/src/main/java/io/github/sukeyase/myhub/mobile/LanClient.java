package io.github.sukeyase.myhub.mobile;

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
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class LanClient {
    private static final String OCTET = "(0|[1-9][0-9]{0,2})";
    private static final Pattern ADDRESS = Pattern.compile(
            "(?:http://)?" + OCTET + "\\." + OCTET + "\\." + OCTET + "\\." + OCTET
                    + ":([1-9][0-9]{0,4})/?",
            Pattern.CASE_INSENSITIVE);
    private static final int MAX_BODY_BYTES = 512 * 1024;
    private static final Pattern PAIRED_HANDLE = Pattern.compile("[A-Za-z0-9_-]{22}");

    static String normalizeAddress(String input) {
        Matcher match = ADDRESS.matcher(input.trim());
        if (!match.matches()) return null;

        int first = Integer.parseInt(match.group(1));
        int second = Integer.parseInt(match.group(2));
        int third = Integer.parseInt(match.group(3));
        int fourth = Integer.parseInt(match.group(4));
        int port = Integer.parseInt(match.group(5));
        if (second > 255 || third > 255 || fourth > 255 || port > 65535) return null;

        boolean privateAddress = first == 10
                || (first == 172 && second >= 16 && second <= 31)
                || (first == 192 && second == 168);
        if (!privateAddress) return null;

        return first + "." + second + "." + third + "." + fourth + ":" + port;
    }

    static Session pair(String address, String code) throws IOException, JSONException, ApiError {
        JSONObject payload = new JSONObject();
        payload.put("code", code);
        JSONObject response = request(address, "/api/pair", "POST", null, payload);
        String token = response.getString("token");
        if (!response.optBoolean("ok") || !token.matches("[A-Za-z0-9_-]{43}")) {
            throw new JSONException("Invalid pair response");
        }
        return new Session(address, token);
    }

    static Page library(Session session, String query, String type, int page)
            throws IOException, JSONException, ApiError {
        String path = "/api/library?page=" + page
                + "&q=" + URLEncoder.encode(query, "UTF-8")
                + "&type=" + URLEncoder.encode(type, "UTF-8");
        JSONObject response = request(session.address, path, "GET", session.token, null);
        return Page.read(response);
    }

    static void unpair(Session session) throws IOException, JSONException, ApiError {
        JSONObject response = request(session.address, "/api/unpair", "POST", session.token, null);
        if (!response.optBoolean("ok")) throw new JSONException("Invalid unpair response");
    }

    static Detail detail(Session session, String resourceId)
            throws IOException, JSONException, ApiError {
        if (!PAIRED_HANDLE.matcher(resourceId).matches()) {
            throw new JSONException("Invalid resource identifier");
        }
        JSONObject response = request(session.address, "/api/resource/" + resourceId,
                "GET", session.token, null);
        return Detail.read(response);
    }

    static byte[] cover(Session session, String coverId) throws IOException {
        if (!PAIRED_HANDLE.matcher(coverId).matches()) return null;
        HttpURLConnection connection =
                open(session.address, "/api/cover/" + coverId, "GET", session.token);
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

    private static HttpURLConnection open(String address, String path, String method, String token)
            throws IOException {
        URL url = new URL("http://" + address + path);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection(Proxy.NO_PROXY);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(4000);
        connection.setReadTimeout(4000);
        connection.setRequestMethod(method);
        if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
        return connection;
    }

    private static JSONObject request(
            String address, String path, String method, String token, JSONObject payload
    ) throws IOException, JSONException, ApiError {
        HttpURLConnection connection = open(address, path, method, token);
        connection.setRequestProperty("Accept", "application/json");

        try {
            if ("POST".equals(method)) {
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
        private final String token;

        private Session(String address, String token) {
            this.address = address;
            this.token = token;
        }
    }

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

        private Resource(String name, String type, List<String> tags, String coverId,
                         String resourceId) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.coverId = coverId;
            this.resourceId = resourceId;
        }

        private static Resource read(JSONObject object) throws JSONException {
            String coverId = readHandle(object, "coverId");
            String resourceId = readHandle(object, "resourceId");
            return new Resource(object.getString("name"), object.getString("type"),
                    readTags(object), coverId, resourceId == null ? "" : resourceId);
        }
    }

    static final class Detail {
        final String name;
        final String type;
        final List<String> tags;
        final String description;
        final String websiteUrl;

        private Detail(String name, String type, List<String> tags, String description,
                       String websiteUrl) {
            this.name = name;
            this.type = type;
            this.tags = tags;
            this.description = description;
            this.websiteUrl = websiteUrl;
        }

        static Detail summary(Resource resource) {
            return new Detail(resource.name, resource.type, resource.tags, "", "");
        }

        private static Detail read(JSONObject object) throws JSONException {
            String type = object.getString("type");
            String url = "website".equals(type) ? safeWebsiteUrl(readText(object, "websiteUrl")) : "";
            return new Detail(object.getString("name"), type, readTags(object),
                    readText(object, "description"), url);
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

        private Page(List<Resource> items, int total, int number, int pageSize, String themePack) {
            this.items = Collections.unmodifiableList(items);
            this.total = total;
            this.number = number;
            this.pageCount = total == 0 ? 1 : (total - 1) / pageSize + 1;
            this.themePack = themePack;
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
            String theme = readText(object, "themePack");
            if (!"a".equals(theme) && !"b".equals(theme) && !"d".equals(theme)) theme = "";
            return new Page(items, total, page, pageSize, theme);
        }
    }
}
