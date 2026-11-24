package org.json;

/** Minimal checked exception for the pure-Java LAN parser regression harness. */
public class JSONException extends Exception {
    public JSONException(String message) {
        super(message);
    }
}
