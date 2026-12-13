package io.github.sukeyase.myhub.mobile;

final class DetailRefreshPolicy {
    private DetailRefreshPolicy() {}

    static boolean canStart(Object session, boolean disconnecting, boolean loading, boolean savingFavorite) {
        return session != null && !disconnecting && !loading && !savingFavorite;
    }

    static boolean isCurrent(Object session, Object requestedSession, boolean disconnecting,
                             long currentRequest, long request) {
        return session != null && session == requestedSession && !disconnecting && currentRequest == request;
    }

    static boolean favoriteMembershipChanged(Boolean previous, Boolean fetched, boolean listed) {
        if (fetched == null) return false;
        return (previous != null && !previous.equals(fetched)) || (!fetched && listed);
    }

    static boolean keepPrevious(boolean refresh, boolean temporary) {
        return refresh && temporary;
    }
}
