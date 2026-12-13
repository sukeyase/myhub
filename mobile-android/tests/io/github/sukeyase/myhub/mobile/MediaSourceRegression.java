package io.github.sukeyase.myhub.mobile;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.lang.reflect.Constructor;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;

/** Focused tests for the production Range-backed MediaSource, using an owned local HTTP fixture. */
public final class MediaSourceRegression {
    private static final int TOTAL_BYTES = 1_800_000;
    private static final String HANDLE = "abcdefghijklmnopqrstuv";

    public static void main(String[] args) throws Exception {
        verifiesBoundedRangesAndExactBytes();
        retriesTruncatedReadsFromTheSameOffset();
        sharesColdReadBudgetAcrossHeaderAndBody();
        keepsSizeSeekAndEofBehavior();
        doesNotRetryAuthenticationOrInvalidMedia();
        verifiesImageBodyRecovery();
        verifiesImageHeadRecovery();
        System.out.println("MediaSource regressions passed: bounded ranges, shared retry budgets, seek/EOF, terminal responses.");
    }

    private static void verifiesImageBodyRecovery() throws Exception {
        SSLException first = new SSLException("Synthetic first body failure");
        SSLException second = new SSLException("Synthetic second body failure");
        int[] retries = {0};
        byte[] expected = {2, 3};
        byte[] result = LanClient.recoverImageRead(() -> interruptedImageBody(first),
                () -> LanClient.readImageBody(new ByteArrayInputStream(expected), null),
                () -> true, stage -> retries[0]++);
        assertArrayEquals(expected, result, "retry replaces partial first image");
        assertEquals(1, retries[0], "one body retry");

        try {
            LanClient.recoverImageRead(() -> interruptedImageBody(first),
                    () -> interruptedImageBody(second), () -> true, stage -> retries[0]++);
            throw new AssertionError("Expected terminal body failure");
        } catch (SSLException error) {
            assertEquals(second, error, "second failure is propagated unchanged");
        }
        assertEquals(2, retries[0], "second image read attempt cannot retry");

        assertNoImageRetry(() -> interruptedImageBody(first), first, false);
        assertNoImageRetry(() -> { throw first; }, first, true);
        SSLException certificate = new SSLException("Synthetic certificate failure",
                new CertificateException());
        assertNoImageRetry(() -> interruptedImageBody(certificate), certificate, true);
        SSLHandshakeException handshake = new SSLHandshakeException("Synthetic handshake failure");
        assertNoImageRetry(() -> interruptedImageBody(handshake), handshake, true);
        SSLException wrappedInterrupt = new SSLException("Synthetic read interrupt",
                new InterruptedIOException());
        assertNoImageRetry(() -> interruptedImageBody(wrappedInterrupt), wrappedInterrupt, true);
        try {
            Thread.currentThread().interrupt();
            assertNoImageRetry(() -> LanClient.readImageBody(new InputStream() {
                @Override public int read() throws IOException { throw first; }
            }, null), first, true);
        } finally {
            Thread.interrupted();
        }
        System.out.println("Image body recovery passed: one retry, terminal failure, session, interrupt and TLS exclusions.");
    }

    private static void verifiesImageHeadRecovery() throws Exception {
        SSLException head = new SSLException("Synthetic response head failure");
        assertNoImageRetry(() -> failedImageHead(head, false), head, true);
        assertNoImageRetry(() -> failedImageHead(head, true), head, false);
        SSLException certificate = new SSLException("Synthetic certificate failure", new CertificateException());
        assertNoImageRetry(() -> failedImageHead(certificate, false), certificate, true);
        assertNoImageRetry(() -> failedImageHead(certificate, true), certificate, true);
        SSLHandshakeException handshake = new SSLHandshakeException("Synthetic handshake failure");
        assertNoImageRetry(() -> failedImageHead(handshake, true), handshake, true);
        SSLException wrappedInterrupt = new SSLException("Synthetic read interrupt", new InterruptedIOException());
        assertNoImageRetry(() -> failedImageHead(wrappedInterrupt, true), wrappedInterrupt, true);
        try {
            Thread.currentThread().interrupt();
            assertNoImageRetry(() -> failedImageHead(head, true), head, true);
        } finally {
            Thread.interrupted();
        }

        List<LanClient.ImageReadStage> retries = new ArrayList<>();
        byte[] expected = {2, 3};
        byte[] result = LanClient.recoverImageRead(() -> failedImageHead(head, true),
                () -> expected, () -> true, retries::add);
        assertArrayEquals(expected, result, "verified head failure recovers once");
        assertEquals(Collections.singletonList(LanClient.ImageReadStage.HEAD), retries, "head recovery stage");

        SSLException body = new SSLException("Synthetic body failure");
        try {
            LanClient.recoverImageRead(() -> failedImageHead(head, true),
                    () -> interruptedImageBody(body), () -> true, retries::add);
            throw new AssertionError("Expected body failure on the replacement GET");
        } catch (SSLException error) {
            assertEquals(body, error, "body failure after head recovery is terminal");
        }
        assertEquals(Arrays.asList(LanClient.ImageReadStage.HEAD, LanClient.ImageReadStage.HEAD),
                retries, "head and body share one retry budget");
        System.out.println("Image head recovery passed: current pin evidence, TLS and interrupt exclusions, shared budget.");
    }

    private static byte[] failedImageHead(SSLException error, boolean verified) throws IOException {
        LanClient.readImageResponseCode(() -> { throw error; }, () -> verified, null);
        throw new AssertionError("Expected simulated response head failure");
    }

    private static byte[] interruptedImageBody(SSLException error) throws IOException {
        return LanClient.readImageBody(new InputStream() {
            private boolean partial;

            @Override public int read(byte[] buffer, int offset, int count) throws IOException {
                if (partial) throw error;
                partial = true;
                buffer[offset] = 1;
                return 1;
            }

            @Override public int read() throws IOException { throw error; }
        }, null);
    }

    private static void assertNoImageRetry(LanClient.ImageRequest request, SSLException expected,
                                           boolean current) throws Exception {
        try {
            LanClient.recoverImageRead(request,
                    () -> { throw new AssertionError("Unexpected replacement image GET"); },
                    () -> current, stage -> { throw new AssertionError("Unexpected image retry"); });
            throw new AssertionError("Expected original image failure");
        } catch (SSLException error) {
            assertEquals(expected, error, "first failure is propagated unchanged");
        }
    }

    private static void verifiesBoundedRangesAndExactBytes() throws Exception {
        byte[] expected = fixtureBytes();
        try (RangeServer server = new RangeServer(expected, 0, 206, "video/mp4")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                byte[] actual = new byte[expected.length];
                int read = source.readAt(0, actual, 0, actual.length);
                assertEquals(expected.length, read, "complete source read length");
                assertArrayEquals(expected, actual, "complete source bytes");
                List<String> ranges = server.ranges();
                assertEquals(4, ranges.size(), "number of bounded media requests");
                assertEquals("bytes=0-524287", ranges.get(0), "first range");
                assertEquals("bytes=524288-1048575", ranges.get(1), "second range");
                assertEquals("bytes=1048576-1572863", ranges.get(2), "third range");
                assertEquals("bytes=1572864-1799999", ranges.get(3), "last requested range");
            } finally {
                source.close();
            }
        }
    }

    private static void retriesTruncatedReadsFromTheSameOffset() throws Exception {
        byte[] expected = fixtureBytes();
        try (RangeServer server = new RangeServer(expected, 2, 206, "video/mp4")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                byte[] actual = new byte[1024];
                int read = source.readAt(173, actual, 0, actual.length);
                assertEquals(actual.length, read, "recovered source read length");
                assertArrayEquals(Arrays.copyOfRange(expected, 173, 173 + actual.length), actual,
                        "recovered source bytes");
                List<String> ranges = server.ranges();
                assertEquals(3, ranges.size(), "bounded attempts for two short reads");
                assertEquals("bytes=0-524287", ranges.get(0), "initial short range");
                assertEquals(ranges.get(0), ranges.get(1), "retry starts at the same range");
                assertEquals(ranges.get(0), ranges.get(2), "final retry starts at the same range");
                assertEquals(LanClient.MediaFailure.NONE, source.failure, "successful retry state");
            } finally {
                source.close();
            }
        }

        try (RangeServer server = new RangeServer(expected, 3, 206, "video/mp4")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                expectIOException(() -> source.readAt(0, new byte[32], 0, 32), "exhausted short reads");
                assertEquals(3, server.ranges().size(), "retry limit after persistent truncation");
                assertEquals(LanClient.MediaFailure.NETWORK, source.failure,
                        "short reads remain recoverable network failures");
            } finally {
                source.close();
            }
        }
    }

    private static void doesNotRetryAuthenticationOrInvalidMedia() throws Exception {
        byte[] expected = fixtureBytes();
        try (RangeServer server = new RangeServer(expected, 0, 401, "application/json")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                expectIOException(() -> source.readAt(0, new byte[32], 0, 32), "unauthorized media");
                assertEquals(1, server.ranges().size(), "authentication failures are not retried");
                assertEquals(LanClient.MediaFailure.SESSION_INVALID, source.failure,
                        "authentication failure classification");
            } finally {
                source.close();
            }
        }

        try (RangeServer server = new RangeServer(expected, 0, 206, "application/octet-stream")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                expectIOException(() -> source.readAt(0, new byte[32], 0, 32), "invalid media type");
                assertEquals(1, server.ranges().size(), "invalid media formats are not retried");
                assertEquals(LanClient.MediaFailure.INVALID_MEDIA, source.failure,
                        "invalid media classification");
            } finally {
                source.close();
            }
        }
    }

    private static void sharesColdReadBudgetAcrossHeaderAndBody() throws Exception {
        byte[] shortMedia = fixtureBytes(100);
        try (RangeServer server = new RangeServer(shortMedia,
                response(503, "video/mp4", 0),
                response(206, "video/mp4", 7),
                response(206, "video/mp4", -1))) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                byte[] actual = new byte[16];
                assertEquals(actual.length, source.readAt(0, actual, 0, actual.length),
                        "mixed transient and short-read recovery length");
                assertArrayEquals(Arrays.copyOf(shortMedia, actual.length), actual,
                        "mixed transient and short-read recovery bytes");
                assertEquals(3, server.ranges().size(),
                        "cold read shares one three-request budget across headers and body");
            } finally {
                source.close();
            }
        }

        try (RangeServer server = new RangeServer(shortMedia,
                response(503, "video/mp4", 0),
                response(503, "video/mp4", 0),
                response(206, "video/mp4", 7),
                response(206, "video/mp4", 7),
                response(206, "video/mp4", -1))) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                expectIOException(() -> source.readAt(0, new byte[16], 0, 16),
                        "cold read with two server failures and a short third response");
                assertEquals(3, server.ranges().size(), "first cold read stays within three requests");

                byte[] actual = new byte[16];
                assertEquals(actual.length, source.readAt(0, actual, 0, actual.length),
                        "explicit follow-up read starts a fresh bounded budget");
                assertArrayEquals(Arrays.copyOf(shortMedia, actual.length), actual,
                        "explicit follow-up read bytes");
                assertEquals(5, server.ranges().size(),
                        "a later read can recover without extending the failed read's budget");
            } finally {
                source.close();
            }
        }
    }

    private static void keepsSizeSeekAndEofBehavior() throws Exception {
        byte[] expected = fixtureBytes();
        try (RangeServer server = new RangeServer(expected, 0, 206, "video/mp4")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                assertEquals((long) expected.length, source.getSize(), "independent size request");
                assertEquals(1, server.ranges().size(), "size request reuses its first range");

                byte[] tail = new byte[16];
                long tailPosition = expected.length - tail.length;
                assertEquals(tail.length, source.readAt(tailPosition, tail, 0, tail.length),
                        "direct seek to the last block");
                assertArrayEquals(Arrays.copyOfRange(expected, (int) tailPosition, expected.length),
                        tail, "direct seek bytes");
                assertEquals(2, server.ranges().size(), "direct seek opens only its requested block");
                assertEquals("bytes=1572864-1799999", server.ranges().get(1), "last-block range");

                assertEquals(-1, source.readAt(expected.length, new byte[1], 0, 1), "EOF read");
                assertEquals(2, server.ranges().size(), "EOF does not open another range");
            } finally {
                source.close();
            }
        }

        byte[] shortMedia = fixtureBytes(100);
        try (RangeServer server = new RangeServer(shortMedia, 0, 206, "video/mp4")) {
            LanClient.MediaSource source = mediaSource(server.port());
            try {
                byte[] actual = new byte[16];
                assertEquals(actual.length, source.readAt(0, actual, 0, actual.length),
                        "short media cold read");
                assertArrayEquals(Arrays.copyOf(shortMedia, actual.length), actual,
                        "short media bytes");
                assertEquals(1, server.ranges().size(), "short media needs no redundant range request");
            } finally {
                source.close();
            }
        }
    }

    private static LanClient.MediaSource mediaSource(int port) throws Exception {
        // This test-only endpoint targets its owned loopback fixture; production parsing rejects loopback.
        Constructor<LanEndpoint> endpointConstructor = LanEndpoint.class
                .getDeclaredConstructor(String.class, int.class, String.class);
        endpointConstructor.setAccessible(true);
        LanEndpoint endpoint = endpointConstructor.newInstance("127.0.0.1", port, null);
        Constructor<LanClient.Session> constructor = LanClient.Session.class
                .getDeclaredConstructor(LanEndpoint.class, String.class);
        constructor.setAccessible(true);
        LanClient.Session session = constructor.newInstance(endpoint, "synthetic-token");
        return LanClient.media(session, HANDLE, "video");
    }

    private static byte[] fixtureBytes() {
        return fixtureBytes(TOTAL_BYTES);
    }

    private static byte[] fixtureBytes(int length) {
        byte[] bytes = new byte[length];
        for (int index = 0; index < bytes.length; index++) {
            bytes[index] = (byte) (index * 37 + index / 997);
        }
        return bytes;
    }

    private static void expectIOException(IoAction action, String label) throws Exception {
        try {
            action.run();
            throw new AssertionError(label + " should fail");
        } catch (IOException expected) {
            // Expected: the caller verifies retry count and classified failure separately.
        }
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(label + ": expected " + expected + ", got " + actual);
        }
    }

    private static void assertArrayEquals(byte[] expected, byte[] actual, String label) {
        if (!Arrays.equals(expected, actual)) throw new AssertionError(label + " differ");
    }

    private interface IoAction { void run() throws Exception; }

    private static PlannedResponse response(int status, String contentType, int bodyLimit) {
        return new PlannedResponse(status, contentType, bodyLimit);
    }

    private static final class RangeServer implements AutoCloseable {
        private final byte[] bytes;
        private final int truncateCount;
        private final int status;
        private final String contentType;
        private final List<PlannedResponse> responsePlan;
        private final ServerSocket listener;
        private final List<String> ranges = Collections.synchronizedList(new ArrayList<>());
        private final Thread worker;
        private volatile boolean closed;
        private int truncated;
        private int responseIndex;

        RangeServer(byte[] bytes, int truncateCount, int status, String contentType) throws IOException {
            this.bytes = bytes;
            this.truncateCount = truncateCount;
            this.status = status;
            this.contentType = contentType;
            responsePlan = Collections.emptyList();
            listener = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
            worker = startWorker();
        }

        RangeServer(byte[] bytes, PlannedResponse... plan) throws IOException {
            this.bytes = bytes;
            truncateCount = 0;
            status = 206;
            contentType = "video/mp4";
            responsePlan = Arrays.asList(plan);
            listener = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
            worker = startWorker();
        }

        private Thread startWorker() {
            Thread thread = new Thread(this::serve, "myhub-media-range-fixture");
            thread.setDaemon(true);
            thread.start();
            return thread;
        }

        int port() { return listener.getLocalPort(); }

        List<String> ranges() {
            synchronized (ranges) { return new ArrayList<>(ranges); }
        }

        private void serve() {
            while (!closed) {
                try (Socket socket = listener.accept()) {
                    socket.setSoTimeout(3000);
                    try {
                        handle(socket);
                    } catch (SocketException disconnectedByClient) {
                        // Replacing a validated but unread range closes its socket by design.
                    }
                } catch (IOException error) {
                    if (!closed) throw new RuntimeException("Local range fixture failed", error);
                }
            }
        }

        private void handle(Socket socket) throws IOException {
            BufferedReader reader = new BufferedReader(new InputStreamReader(
                    socket.getInputStream(), StandardCharsets.US_ASCII));
            String line = reader.readLine();
            if (line == null) return;
            String range = "";
            while (!(line = reader.readLine()).isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0 && "range".equalsIgnoreCase(line.substring(0, colon).trim())) {
                    range = line.substring(colon + 1).trim();
                }
            }
            ranges.add(range);
            PlannedResponse planned = nextResponse();
            if (planned.status != 206) {
                writeResponse(socket.getOutputStream(), planned.status, planned.contentType,
                        "", new byte[0], 0);
                return;
            }
            int equals = range.indexOf('=');
            int dash = range.indexOf('-', equals + 1);
            int start = Integer.parseInt(range.substring(equals + 1, dash));
            int requestedEnd = Integer.parseInt(range.substring(dash + 1));
            int end = Math.min(bytes.length - 1, requestedEnd);
            int bodyLength = end - start + 1;
            int sent = planned.bodyLimit < 0 ? bodyLength : Math.min(planned.bodyLimit, bodyLength);
            if (responsePlan.isEmpty()) {
                synchronized (this) {
                if (start == 0 && truncated < truncateCount) {
                    truncated++;
                    sent = Math.min(65_536, bodyLength);
                }
                }
            }
            byte[] body = Arrays.copyOfRange(bytes, start, start + sent);
            writeResponse(socket.getOutputStream(), 206, planned.contentType,
                    "bytes " + start + "-" + end + "/" + bytes.length, body, bodyLength);
        }

        private synchronized PlannedResponse nextResponse() {
            if (responseIndex < responsePlan.size()) return responsePlan.get(responseIndex++);
            responseIndex++;
            return new PlannedResponse(status, contentType, -1);
        }

        private static void writeResponse(OutputStream output, int status, String type,
                                          String contentRange, byte[] body, int declaredLength)
                throws IOException {
            String reason = status == 401 ? "Unauthorized" : status == 206 ? "Partial Content" : "Error";
            ByteArrayOutputStream headers = new ByteArrayOutputStream();
            headers.write(("HTTP/1.1 " + status + " " + reason + "\r\n"
                    + "Content-Type: " + type + "\r\n"
                    + (contentRange.isEmpty() ? "" : "Content-Range: " + contentRange + "\r\n")
                    + "Content-Length: " + declaredLength + "\r\n"
                    + "Connection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            output.write(headers.toByteArray());
            output.write(body);
            output.flush();
        }

        @Override public void close() throws Exception {
            closed = true;
            listener.close();
            worker.join(2000);
        }
    }

    private static final class PlannedResponse {
        final int status;
        final String contentType;
        final int bodyLimit;

        PlannedResponse(int status, String contentType, int bodyLimit) {
            this.status = status;
            this.contentType = contentType;
            this.bodyLimit = bodyLimit;
        }
    }
}
