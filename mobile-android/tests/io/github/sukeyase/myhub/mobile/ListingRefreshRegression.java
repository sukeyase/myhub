package io.github.sukeyase.myhub.mobile;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

final class ListingRefreshRegression {
    private final Object session = new Object();
    private final Object oldPage = new Object();
    private final Object newPage = new Object();
    private final ListingRefreshState<Object> state = new ListingRefreshState<>();
    private final ListingRefreshState.Key same = key(session, "music", "audio", 2, 10);

    public static void main(String[] args) throws Exception {
        ListingRefreshRegression cases = new ListingRefreshRegression();
        cases.retainsThroughTemporaryFailureAndRetry();
        cases.differentRequestsDiscardPreviousPage();
        cases.permanentFailureAndRevocationDiscardPreviousPage();
        cases.temporaryStatusesAreBounded();
        cases.detailRefreshRespectsRequestAndFavoriteOwnership();
        cases.detailRefreshKeepsContentOnlyForTemporaryFailure();
        cases.detailFavoriteInvalidatesConfirmedMembershipChanges();
        cases.compactSourceContract(Paths.get(args[0]));
        System.out.println("Listing and detail refresh: 7 behavioral scenarios and compact source contract passed.");
    }

    private void compactSourceContract(Path packageRoot) throws Exception {
        String audio = source(packageRoot, "MiniAudioBarView");
        check(audio.contains("progressRow.addView(seek, new LayoutParams(0, ui.dp(48), 1))"),
                "compact seek target is at least 48dp");
        check(audio.contains("progressPopup.showAsDropDown") && !audio.contains("ui.dp(32)"),
                "compact progress overlays the list instead of reserving a second row");
        String activity = source(packageRoot, "MainActivity");
        check(activity.contains("shortFeed ? 1 : feedColumns()")
                && activity.contains("new EqualHeightTileRow(ui, columns, GRID_GAP_DP)"),
                "compact rows and portrait cards share resource-index-based positioning");
        check(activity.contains("search.setImeOptions(EditorInfo.IME_ACTION_DONE)"),
                "keyboard Done is offered for search");
        String detail = source(packageRoot, "ResourceViews");
        check(detail.contains("actions.addView(playAudio") && detail.contains("actions.addView(favorite"),
                "audio and favorite actions share the detail action row");
    }

    private static String source(Path packageRoot, String name) throws Exception {
        return new String(Files.readAllBytes(packageRoot.resolve(name + ".java")), StandardCharsets.UTF_8);
    }

    private void detailRefreshRespectsRequestAndFavoriteOwnership() {
        check(DetailRefreshPolicy.canStart(session, false, false, false), "idle detail can refresh");
        check(!DetailRefreshPolicy.canStart(session, false, true, false), "no duplicate GET");
        check(!DetailRefreshPolicy.canStart(session, false, false, true), "wait for favorite acknowledgement");
        check(DetailRefreshPolicy.canStart(session, false, false, false), "refresh after favorite acknowledgement");
        check(!DetailRefreshPolicy.canStart(session, true, false, false), "disconnecting detail cannot refresh");
        check(!DetailRefreshPolicy.canStart(null, false, false, false), "revoked detail cannot refresh");
        check(DetailRefreshPolicy.isCurrent(session, session, false, 4, 4), "current detail accepts server state");
        check(!DetailRefreshPolicy.isCurrent(session, session, false, 5, 4), "navigation rejects old favorite state");
        check(!DetailRefreshPolicy.isCurrent(new Object(), session, false, 4, 4), "new session rejects old detail");
        check(!DetailRefreshPolicy.isCurrent(null, session, false, 4, 4), "revocation rejects old detail");
    }

    private void detailRefreshKeepsContentOnlyForTemporaryFailure() {
        check(DetailRefreshPolicy.keepPrevious(true, ListingRefreshState.isTemporaryStatus(429)), "rate limit retains detail");
        check(DetailRefreshPolicy.keepPrevious(true, ListingRefreshState.isTemporaryStatus(503)), "temporary server error retains detail");
        check(!DetailRefreshPolicy.keepPrevious(true, ListingRefreshState.isTemporaryStatus(403)), "forbidden clears fetched detail");
        check(!DetailRefreshPolicy.keepPrevious(true, ListingRefreshState.isTemporaryStatus(404)), "missing clears fetched detail");
        check(!DetailRefreshPolicy.keepPrevious(false, true), "initial load has no prior detail");
    }

    private void detailFavoriteInvalidatesConfirmedMembershipChanges() {
        check(DetailRefreshPolicy.favoriteMembershipChanged(true, false, true),
                "desktop unfavorite invalidates the cached row");
        check(DetailRefreshPolicy.favoriteMembershipChanged(false, true, false),
                "desktop favorite invalidates a cached page even without the row");
        check(DetailRefreshPolicy.favoriteMembershipChanged(null, false, true),
                "first detail load can disprove cached membership");
        check(DetailRefreshPolicy.favoriteMembershipChanged(false, false, true),
                "cached membership is independently disproven by the current detail");
        check(!DetailRefreshPolicy.favoriteMembershipChanged(null, null, true),
                "unknown result cannot disprove membership");
        check(!DetailRefreshPolicy.favoriteMembershipChanged(true, null, true),
                "absent capability is not a confirmed membership change");
        check(!DetailRefreshPolicy.favoriteMembershipChanged(true, true, true),
                "unchanged favorite does not reload the page");
        check(!DetailRefreshPolicy.favoriteMembershipChanged(null, false, false),
                "unknown previous state without a cached row does not reload");
    }

    private void retainsThroughTemporaryFailureAndRetry() {
        seed();
        long refresh = state.begin(key(session, "music", "audio", 2, 10), true);
        check(state.isCurrent(refresh) && state.page == oldPage, "refresh shows the same page");
        check("正在刷新资源…".equals(state.feedbackMessage()), "refresh progress");
        state.fail("稍后重试", true);
        check(!state.isCurrent(refresh) && state.page == oldPage, "failure keeps results and allows retry");
        check(state.feedbackMessage().contains("仍显示上次结果"), "failure identifies retained results");
        long retry = state.begin(same, true);
        check(state.isCurrent(retry) && !state.isCurrent(refresh), "retry has its own request token");
        check(state.page == oldPage && state.error.isEmpty(), "retry keeps results and clears the error");
        state.succeed(same, newPage);
        check(state.page == newPage && !state.loading && state.feedbackMessage().isEmpty(),
                "successful retry replaces the page and clears feedback");
    }

    private void differentRequestsDiscardPreviousPage() {
        ListingRefreshState.Key[] changed = {
                key(new Object(), "music", "audio", 2, 10),
                key(session, "video", "audio", 2, 10),
                key(session, "music", "video", 2, 10),
                key(session, "music", "audio", 1, 10),
                key(session, "music", "audio", 2, 11)
        };
        for (ListingRefreshState.Key request : changed) {
            seed();
            state.begin(request, true);
            check(state.page == null, "changed session, query, type, page or revision clears previous results");
            state.fail("稍后重试", true);
            check("稍后重试".equals(state.feedbackMessage()), "no retained-results claim when no page is visible");
        }
        seed();
        state.begin(same, false);
        check(state.page == null, "ordinary navigation does not retain a page");
    }

    private void permanentFailureAndRevocationDiscardPreviousPage() {
        seed();
        state.begin(same, true);
        state.fail("无权访问", false);
        check(state.page == null && "无权访问".equals(state.feedbackMessage()), "permanent failure clears data");
        seed();
        long refresh = state.begin(same, true);
        state.clearResult();
        check(!state.isCurrent(refresh) && state.page == null && state.feedbackMessage().isEmpty(),
                "revocation invalidates pending updates and clears data");
        seed();
        state.begin(same, true);
        state.discardPage();
        check(state.loading && state.page == null, "favorite mutation can clear results while a request drains");
    }

    private void temporaryStatusesAreBounded() {
        for (int status : new int[]{408, 429, 500, 503, 599}) {
            check(ListingRefreshState.isTemporaryStatus(status), "temporary status " + status);
        }
        for (int status : new int[]{400, 401, 403, 404, 410, 600}) {
            check(!ListingRefreshState.isTemporaryStatus(status), "permanent status " + status);
        }
    }

    private void seed() {
        state.begin(same, false);
        state.succeed(same, oldPage);
    }

    private static ListingRefreshState.Key key(Object session, String query, String type, int page, long revision) {
        return new ListingRefreshState.Key(session, query, type, page, revision);
    }

    private static void check(boolean condition, String description) {
        if (!condition) throw new AssertionError(description);
    }
}
