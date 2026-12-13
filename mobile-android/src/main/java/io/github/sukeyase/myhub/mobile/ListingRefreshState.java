package io.github.sukeyase.myhub.mobile;

import java.util.Objects;

class ListingRefreshState<P> {
    P page;
    boolean loading;
    String error = "";
    private Key loadedKey;
    private long request;

    static final class Key {
        private final Object session;
        private final String query;
        private final String type;
        private final int number;
        private final long revision;

        Key(Object session, String query, String type, int number, long revision) {
            this.session = session;
            this.query = query;
            this.type = type;
            this.number = number;
            this.revision = revision;
        }

        boolean matches(Key other) {
            return other != null && session == other.session && number == other.number
                    && revision == other.revision && Objects.equals(query, other.query)
                    && Objects.equals(type, other.type);
        }
    }

    long begin(Key key, boolean manual) {
        if (!manual || !key.matches(loadedKey)) discardPage();
        loading = true;
        error = "";
        return ++request;
    }

    boolean isCurrent(long token) {
        return loading && request == token;
    }

    void succeed(Key key, P result) {
        page = result;
        loadedKey = key;
        loading = false;
        error = "";
    }

    void fail(String message, boolean temporary) {
        if (!temporary) discardPage();
        loading = false;
        error = message;
    }

    String feedbackMessage() {
        if (loading) return page == null ? "正在读取资源…" : "正在刷新资源…";
        if (error.isEmpty() || page == null) return error;
        return "刷新失败，仍显示上次结果。" + error;
    }

    void discardPage() {
        page = null;
        loadedKey = null;
    }

    void clearResult() {
        discardPage();
        loading = false;
        error = "";
        request++;
    }

    static boolean isTemporaryStatus(int status) {
        return status == 408 || status == 429 || (status >= 500 && status <= 599);
    }
}
