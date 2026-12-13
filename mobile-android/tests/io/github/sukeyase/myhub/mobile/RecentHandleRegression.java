package io.github.sukeyase.myhub.mobile;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Pure-Java contract tests for negotiated, latest-only recent-handle acknowledgements. */
public final class RecentHandleRegression {
    private static final String TOKEN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    private static final List<String> BASE_SIX = Arrays.asList(
            "abcdefghijklmnopqrstuv", "bcdefghijklmnopqrstuv1", "cdefghijklmnopqrstuv12",
            "defghijklmnopqrstuv123", "efghijklmnopqrstuv1234", "fghijklmnopqrstuv12345");
    private static final String ABANDONED_SEVENTH = "ghijklmnopqrstuv123456";

    public static void main(String[] args) {
        capabilityNegotiationKeepsOldDesktopsCompatible();
        queueSendsTheNewestAcceptedSnapshotAfterOutOfOrderCompletions();
        failedLatestSnapshotGetsOneLaterRetryOpportunity();
        sessionResetDropsPendingAcknowledgements();
        System.out.println("Recent-handle regressions passed: optional negotiation, accepted ordering, retry and session reset.");
    }

    private static void capabilityNegotiationKeepsOldDesktopsCompatible() {
        assertEquals(Arrays.asList("recent-handles-v1", "playback-sync-v1", "visual-reader-v1"),
                LanClient.pairClientCapabilities(), "client advertises optional capabilities");
        assertFalse(LanClient.supportsRecentHandleAck(null), "old server without capabilities");
        assertFalse(LanClient.supportsRecentHandleAck(Collections.emptyList()),
                "old server response with no capability list");
        assertFalse(LanClient.supportsRecentHandleAck(Collections.singletonList("unknown")),
                "unrelated server capability");
        assertTrue(LanClient.supportsRecentHandleAck(Collections.singletonList("recent-handles-v1")),
                "server explicitly advertises recent acknowledgements");
        assertFalse(LanClient.supportsPlaybackSync(Collections.singletonList("unknown")),
                "unknown capability does not enable playback sync");
        assertTrue(LanClient.supportsPlaybackSync(Collections.singletonList("playback-sync-v1")),
                "server explicitly advertises playback sync");

        LanClient.Session legacy = new LanClient.Session(
                LanEndpoint.parse("http://192.168.1.20:5566"), TOKEN, false);
        LanClient.RecentHandleQueue queue = new LanClient.RecentHandleQueue();
        queue.reset(legacy);
        assertNull(queue.accept(legacy, BASE_SIX), "legacy session never submits an ACK");
    }

    private static void queueSendsTheNewestAcceptedSnapshotAfterOutOfOrderCompletions() {
        LanClient.Session session = session(true);
        LanClient.RecentHandleQueue queue = new LanClient.RecentHandleQueue();
        queue.reset(session);

        LanClient.RecentHandleSnapshot first = queue.accept(session, BASE_SIX);
        assertEquals(1L, first.revision, "initial visible recent snapshot revision");

        // This simulates an opened detail whose response arrived after the user left it.
        // MobileModel must not call accept() for it; the seventh handle therefore never enters the ACK list.
        assertFalse(BASE_SIX.contains(ABANDONED_SEVENTH), "fixture seventh handle is not initially visible");
        List<String> latestVisible = new ArrayList<>(BASE_SIX);
        latestVisible.remove(1);
        latestVisible.add(0, BASE_SIX.get(1));
        assertNull(queue.accept(session, latestVisible), "latest accepted list waits while the first ACK is in flight");

        LanClient.RecentHandleSnapshot newer = queue.completed(first);
        assertEquals(2L, newer.revision, "new accepted list has a greater revision");
        assertEquals(latestVisible, newer.resourceIds, "newest-first accepted list replaces the old snapshot");
        assertFalse(newer.resourceIds.contains(ABANDONED_SEVENTH),
                "abandoned detail cannot displace one of the six visible recents");
        assertNull(queue.completed(newer), "newest successful snapshot settles the queue");
    }

    private static void failedLatestSnapshotGetsOneLaterRetryOpportunity() {
        LanClient.Session session = session(true);
        LanClient.RecentHandleQueue queue = new LanClient.RecentHandleQueue();
        queue.reset(session);
        LanClient.RecentHandleSnapshot failed = queue.accept(session,
                Collections.singletonList(BASE_SIX.get(0)));

        assertNull(queue.failed(failed), "failed latest snapshot stays pending without immediate retry");
        LanClient.RecentHandleSnapshot resend = queue.retryOpportunity(session);
        assertSame(failed, resend, "next successful LAN request can resend the latest snapshot");
        assertEquals(1L, resend.revision, "retry reuses the original revision after a lost response");
        assertNull(queue.completed(resend), "successful retry clears pending state");

        LanClient.RecentHandleSnapshot raced = queue.accept(session,
                Collections.singletonList(BASE_SIX.get(1)));
        assertNull(queue.retryOpportunity(session), "retry opportunity during the request is recorded");
        assertSame(raced, queue.failed(raced), "overlapping retry opportunity is honored after failure");
        assertNull(queue.completed(raced), "overlap retry settles");

        LanClient.RecentHandleSnapshot old = queue.accept(session,
                Collections.singletonList(BASE_SIX.get(2)));
        assertNull(queue.accept(session, Collections.singletonList(BASE_SIX.get(3))),
                "a newer list waits for the active request");
        LanClient.RecentHandleSnapshot latest = queue.failed(old);
        assertEquals(4L, latest.revision, "latest accepted revision is sent after the prior request fails");
        assertEquals(Collections.singletonList(BASE_SIX.get(3)), latest.resourceIds,
                "stale response completion cannot overwrite the newest snapshot");
    }

    private static void sessionResetDropsPendingAcknowledgements() {
        LanClient.Session firstSession = session(true);
        LanClient.Session replacementSession = session(true);
        LanClient.RecentHandleQueue queue = new LanClient.RecentHandleQueue();
        queue.reset(firstSession);
        LanClient.RecentHandleSnapshot inFlight = queue.accept(firstSession,
                Collections.singletonList(BASE_SIX.get(0)));

        queue.reset(null); // unpair or session revocation
        assertNull(queue.retryOpportunity(firstSession), "old session cannot retry after unpair");
        assertNull(queue.failed(inFlight), "late old-session response cannot mutate a cleared queue");
        queue.reset(replacementSession); // pairing against a replacement active profile
        assertNull(queue.retryOpportunity(firstSession), "old profile cannot retry in the replacement session");
        assertNull(queue.retryOpportunity(replacementSession), "replacement session inherits no old snapshot");
    }

    private static LanClient.Session session(boolean ackEnabled) {
        return new LanClient.Session(LanEndpoint.parse("http://192.168.1.20:5566"), TOKEN, ackEnabled);
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(label + ": expected " + expected + " but was " + actual);
        }
    }

    private static void assertTrue(boolean value, String label) {
        if (!value) throw new AssertionError(label + ": expected true");
    }

    private static void assertFalse(boolean value, String label) {
        if (value) throw new AssertionError(label + ": expected false");
    }

    private static void assertNull(Object value, String label) {
        if (value != null) throw new AssertionError(label + ": expected null but was " + value);
    }

    private static void assertSame(Object expected, Object actual, String label) {
        if (expected != actual) throw new AssertionError(label + ": expected same object instance");
    }
}
