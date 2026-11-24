package org.json;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/** Small in-memory JSON array seam used by LAN response contract tests. */
public class JSONArray {
    private final List<Object> values = new ArrayList<>();

    public JSONArray() {
    }

    public JSONArray(Collection<?> items) {
        values.addAll(items);
    }

    public JSONArray put(Object value) {
        values.add(value == null ? JSONObject.NULL : value);
        return this;
    }

    public int length() { return values.size(); }

    public JSONObject getJSONObject(int index) throws JSONException {
        if (index < 0 || index >= values.size() || !(values.get(index) instanceof JSONObject)) {
            throw new JSONException("Missing object at " + index);
        }
        return (JSONObject) values.get(index);
    }

    public String getString(int index) throws JSONException {
        if (index < 0 || index >= values.size() || !(values.get(index) instanceof String)) {
            throw new JSONException("Missing string at " + index);
        }
        return (String) values.get(index);
    }

    public String optString(int index) {
        if (index < 0 || index >= values.size()) return "";
        Object value = values.get(index);
        return value instanceof String ? (String) value : "";
    }

    @Override public String toString() {
        List<String> items = new ArrayList<>(values.size());
        for (Object value : values) items.add(String.valueOf(value));
        return "[" + String.join(", ", items) + "]";
    }
}
