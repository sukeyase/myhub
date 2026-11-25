package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Private, bounded playback history. It contains stable IDs, display data and progress only. */
final class LocalPlaybackHistory {
    private static final String PREFERENCES = "local-playback-history";
    private static final String RECORDS_KEY = "records-v1";
    private static final int MAX_RECORDS = 60;
    private static final long MIN_WRITE_INTERVAL_MS = 4_000;
    private static final String SEPARATOR = "\t";

    private final Storage storage;
    private final Map<String, Record> records = new HashMap<>();
    private final Map<String, Long> lastSavedAt = new HashMap<>();

    LocalPlaybackHistory(Context context) {
        this(new PreferencesStorage(context.getApplicationContext()
                .getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)));
    }

    LocalPlaybackHistory(Storage storage) {
        this.storage = storage;
        read(storage.read());
    }

    synchronized List<Record> forLibrary(String libraryId) {
        if (!validOpaqueId(libraryId)) return Collections.emptyList();
        List<Record> result = new ArrayList<>();
        for (Record record : records.values()) {
            if (libraryId.equals(record.libraryId)) result.add(record);
        }
        result.sort(Comparator.comparingLong((Record record) -> record.updatedAtMs).reversed());
        return Collections.unmodifiableList(result);
    }

    synchronized List<Record> all() {
        List<Record> result = new ArrayList<>(records.values());
        result.sort(Comparator.comparingLong((Record record) -> record.updatedAtMs).reversed());
        return Collections.unmodifiableList(result);
    }

    synchronized Record find(String libraryId, String playbackId) {
        if (!validOpaqueId(libraryId) || !validOpaqueId(playbackId)) return null;
        return records.get(key(libraryId, playbackId));
    }

    /** Updates the in-memory checkpoint and persists at a bounded cadence or on forced events. */
    synchronized boolean remember(String libraryId, String playbackId, String title, String type,
                                  long positionMs, long durationMs, boolean completed,
                                  long nowMs, boolean force) {
        if (!validOpaqueId(libraryId) || !validOpaqueId(playbackId)
                || (!"audio".equals(type) && !"video".equals(type))) return false;
        String safeTitle = cleanTitle(title);
        if (safeTitle.isEmpty() || nowMs < 0) return false;
        long safeDuration = Math.max(0, durationMs);
        long safePosition = Math.max(0, positionMs);
        if (safeDuration > 0) safePosition = Math.min(safePosition, safeDuration);
        if (completed && safeDuration > 0) safePosition = safeDuration;

        String key = key(libraryId, playbackId);
        Record previous = records.get(key);
        long savedAt = lastSavedAt.containsKey(key) ? lastSavedAt.get(key) : Long.MIN_VALUE;
        boolean shouldPersist = force || previous == null || previous.completed != completed
                || nowMs - savedAt >= MIN_WRITE_INTERVAL_MS;
        Record next = new Record(libraryId, playbackId, safeTitle, type, safePosition,
                safeDuration, completed, nowMs);
        records.put(key, next);
        trim();
        if (!shouldPersist) return false;
        lastSavedAt.put(key, nowMs);
        persist();
        return true;
    }

    private void trim() {
        if (records.size() <= MAX_RECORDS) return;
        List<Record> ordered = new ArrayList<>(records.values());
        ordered.sort(Comparator.comparingLong((Record record) -> record.updatedAtMs).reversed());
        records.clear();
        lastSavedAt.clear();
        for (int index = 0; index < Math.min(MAX_RECORDS, ordered.size()); index++) {
            Record record = ordered.get(index);
            String key = key(record.libraryId, record.playbackId);
            records.put(key, record);
            lastSavedAt.put(key, record.updatedAtMs);
        }
    }

    private void read(String encoded) {
        if (encoded == null || encoded.isEmpty() || encoded.length() > 256 * 1024) return;
        for (String line : encoded.split("\\n")) {
            String[] fields = line.split(SEPARATOR, -1);
            if (fields.length != 8) continue;
            try {
                String libraryId = decode(fields[0]);
                String playbackId = decode(fields[1]);
                String title = decode(fields[2]);
                String type = decode(fields[3]);
                long positionMs = Long.parseLong(fields[4]);
                long durationMs = Long.parseLong(fields[5]);
                boolean completed = "1".equals(fields[6]);
                long updatedAtMs = Long.parseLong(fields[7]);
                String safeTitle = cleanTitle(title);
                if (!validOpaqueId(libraryId) || !validOpaqueId(playbackId)
                        || safeTitle.isEmpty() || (!"audio".equals(type) && !"video".equals(type))
                        || positionMs < 0 || durationMs < 0 || updatedAtMs < 0
                        || (!"0".equals(fields[6]) && !"1".equals(fields[6]))) continue;
                long safePosition = durationMs == 0 ? positionMs : Math.min(positionMs, durationMs);
                Record record = new Record(libraryId, playbackId, safeTitle, type,
                        safePosition, durationMs, completed, updatedAtMs);
                String key = key(libraryId, playbackId);
                Record existing = records.get(key);
                if (existing == null || record.updatedAtMs > existing.updatedAtMs) {
                    records.put(key, record);
                    lastSavedAt.put(key, updatedAtMs);
                }
            } catch (IllegalArgumentException ignored) {
                // Ignore malformed records and keep the rest of the private history usable.
            }
        }
        trim();
    }

    private void persist() {
        List<Record> ordered = new ArrayList<>(records.values());
        ordered.sort(Comparator.comparingLong((Record record) -> record.updatedAtMs).reversed());
        StringBuilder encoded = new StringBuilder();
        for (Record record : ordered) {
            if (encoded.length() > 0) encoded.append('\n');
            encoded.append(encode(record.libraryId)).append(SEPARATOR)
                    .append(encode(record.playbackId)).append(SEPARATOR)
                    .append(encode(record.title)).append(SEPARATOR)
                    .append(encode(record.type)).append(SEPARATOR)
                    .append(record.positionMs).append(SEPARATOR)
                    .append(record.durationMs).append(SEPARATOR)
                    .append(record.completed ? '1' : '0').append(SEPARATOR)
                    .append(record.updatedAtMs);
        }
        storage.write(encoded.toString());
    }

    static boolean validOpaqueId(String value) {
        return value != null && value.length() > 0 && value.length() <= 128
                && value.matches("[A-Za-z0-9_-]+");
    }

    private static String key(String libraryId, String playbackId) {
        return libraryId + ':' + playbackId;
    }

    private static String cleanTitle(String title) {
        if (title == null) return "";
        String value = title.trim();
        if (value.startsWith("/") || value.startsWith("\\\\")
                || value.matches("(?i)^[a-z]:[\\\\/].*")
                || value.regionMatches(true, 0, "file:", 0, 5)) return "";
        return value.length() <= 300 ? value : value.substring(0, 300);
    }

    private static String encode(String value) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String decode(String value) {
        return new String(Base64.getUrlDecoder().decode(value), StandardCharsets.UTF_8);
    }

    static final class Record {
        final String libraryId;
        final String playbackId;
        final String title;
        final String type;
        final long positionMs;
        final long durationMs;
        final boolean completed;
        final long updatedAtMs;

        Record(String libraryId, String playbackId, String title, String type,
               long positionMs, long durationMs, boolean completed, long updatedAtMs) {
            this.libraryId = libraryId;
            this.playbackId = playbackId;
            this.title = title;
            this.type = type;
            this.positionMs = positionMs;
            this.durationMs = durationMs;
            this.completed = completed;
            this.updatedAtMs = updatedAtMs;
        }
    }

    interface Storage {
        String read();
        void write(String value);
    }

    private static final class PreferencesStorage implements Storage {
        private final SharedPreferences preferences;

        PreferencesStorage(SharedPreferences preferences) {
            this.preferences = preferences;
        }

        @Override
        public String read() {
            return preferences.getString(RECORDS_KEY, "");
        }

        @Override
        public void write(String value) {
            preferences.edit().putString(RECORDS_KEY, value).apply();
        }
    }
}
