package io.github.sukeyase.myhub.mobile;

public final class PlaybackResumeStateRegression {
    public static void main(String[] args) {
        Object session = new Object();
        Object replacedSession = new Object();
        PlaybackResumeState state = new PlaybackResumeState(session, "resource-a");
        state.rememberPosition(42_500, 90_000);
        state.rememberRate(1.5f);
        state.setResumeOnForeground(true);

        assertEquals(true, state.matches(session, "resource-a"), "same session and resource");
        assertEquals(42_500, state.positionFor(session, "resource-a", 90_000), "restored position");
        assertFloatEquals(1.5f, state.rateFor(session, "resource-a"), "restored rate");
        assertEquals(false, state.matches(session, "resource-b"), "different resource");
        assertEquals(false, state.matches(replacedSession, "resource-a"), "replaced session");
        assertEquals(0, state.positionFor(session, "resource-b", 90_000), "different resource position");
        assertFloatEquals(1f, state.rateFor(replacedSession, "resource-a"), "different session rate");

        assertEquals(true, state.takeResumeOnForeground(session, "resource-a"), "one foreground resume");
        assertEquals(false, state.takeResumeOnForeground(session, "resource-a"), "resume consumed once");

        state.markSuspended(true);
        state.markSuspended(false);
        assertEquals(true, state.takeResumeOnForeground(session, "resource-a"),
                "repeated detach preserves background resume intent");
        state.markSuspended(false);
        assertEquals(false, state.takeResumeOnForeground(session, "resource-a"),
                "manually paused playback stays paused in background");
        state.markSuspended(true);
        state.setResumeOnForeground(false);
        assertEquals(false, state.takeResumeOnForeground(session, "resource-a"),
                "explicit pause clears a pending automatic resume");

        state.rememberPosition(120_000, 90_000);
        assertEquals(90_000, state.positionFor(session, "resource-a", 90_000), "clamp to current duration");
        state.rememberPosition(-4, 90_000);
        assertEquals(0, state.positionFor(session, "resource-a", 90_000), "clamp negative position");

        state.setResumeOnForeground(true);
        state.markTerminal();
        assertEquals(false, state.takeResumeOnForeground(session, "resource-a"),
                "terminal error prevents automatic resume");
        System.out.println("Playback resume state regressions passed: identity, position, rate, and resume policy.");
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(label + ": expected " + expected + ", got " + actual);
        }
    }

    private static void assertFloatEquals(float expected, float actual, String label) {
        if (Math.abs(expected - actual) > 0.0001f) {
            throw new AssertionError(label + ": expected " + expected + ", got " + actual);
        }
    }
}
