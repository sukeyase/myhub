package org.json;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/** Small in-memory JSON object seam used by LAN response contract tests. */
public class JSONObject {
    public static final Object NULL = new Object() {
        @Override public String toString() { return "null"; }
    };

    private final Map<String, Object> values = new LinkedHashMap<>();

    public JSONObject() {
    }

    public JSONObject(String ignored) throws JSONException {
        throw new JSONException("String parsing is not used by the response contract harness");
    }

    public JSONObject put(String key, Object value) throws JSONException {
        if (key == null) throw new JSONException("Null key");
        values.put(key, value == null ? NULL : value);
        return this;
    }

    public Object opt(String key) { return values.get(key); }
    public boolean has(String key) { return values.containsKey(key); }

    public String getString(String key) throws JSONException {
        Object value = values.get(key);
        if (!(value instanceof String)) throw new JSONException("Missing string " + key);
        return (String) value;
    }

    public int getInt(String key) throws JSONException {
        Object value = values.get(key);
        if (!(value instanceof Number)) throw new JSONException("Missing number " + key);
        return ((Number) value).intValue();
    }

    public long getLong(String key) throws JSONException {
        Object value = values.get(key);
        if (!(value instanceof Number)) throw new JSONException("Missing number " + key);
        return ((Number) value).longValue();
    }

    public JSONArray getJSONArray(String key) throws JSONException {
        Object value = values.get(key);
        if (!(value instanceof JSONArray)) throw new JSONException("Missing array " + key);
        return (JSONArray) value;
    }

    public JSONObject getJSONObject(String key) throws JSONException {
        Object value = values.get(key);
        if (!(value instanceof JSONObject)) throw new JSONException("Missing object " + key);
        return (JSONObject) value;
    }

    public JSONObject optJSONObject(String key) {
        Object value = values.get(key);
        return value instanceof JSONObject ? (JSONObject) value : null;
    }

    public JSONArray optJSONArray(String key) {
        Object value = values.get(key);
        return value instanceof JSONArray ? (JSONArray) value : null;
    }

    public boolean optBoolean(String key) {
        Object value = values.get(key);
        return value instanceof Boolean && (Boolean) value;
    }

    public int optInt(String key, int fallback) {
        Object value = values.get(key);
        return value instanceof Number ? ((Number) value).intValue() : fallback;
    }

    public long optLong(String key, long fallback) {
        Object value = values.get(key);
        return value instanceof Number ? ((Number) value).longValue() : fallback;
    }

    public String optString(String key) {
        Object value = values.get(key);
        return value instanceof String ? (String) value : "";
    }

    public Iterator<String> keys() { return values.keySet().iterator(); }

    @Override public String toString() { return values.toString(); }
    public String toString(int indentFactor) { return toString(); }
}
