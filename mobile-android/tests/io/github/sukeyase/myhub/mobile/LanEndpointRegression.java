package io.github.sukeyase.myhub.mobile;

import java.io.FileInputStream;
import java.net.URL;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.SSLSocketFactory;

/** Pure-Java regression checks for strict LAN pairing input and per-endpoint TLS pin validation. */
public final class LanEndpointRegression {
    private static final String HOST = "192.168.1.20";
    private static final int PORT = 5566;

    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected certificate path and pin");
        String fingerprint = args[1].toLowerCase(Locale.ROOT);
        strictAddressGrammarRejectsImplicitHttpAndUnpinnedHttps(fingerprint);
        pinnedEndpointKeepsPinOutOfNetworkUrls(fingerprint);
        certificatePinAndIpSanAreBothRequired(args[0], fingerprint);
        System.out.println("LAN endpoint regressions passed: strict schemes, pinned HTTPS, IP SAN and pin mismatch.");
    }

    private static void strictAddressGrammarRejectsImplicitHttpAndUnpinnedHttps(String fingerprint) throws Exception {
        LanEndpoint secure = LanEndpoint.parse(" HTTPS://" + HOST + ":" + PORT +
                "#sha256=" + fingerprint.toUpperCase(Locale.ROOT) + " ");
        assertNotNull(secure, "normalized pinned HTTPS input");
        assertTrue(secure.isPinnedHttps(), "HTTPS is the only secure mode");
        assertEquals(fingerprint, secure.fingerprint, "pins are normalized before storage");

        LanEndpoint oldDesktop = LanEndpoint.parse("http://" + HOST + ":" + PORT + "/");
        assertNotNull(oldDesktop, "explicit old-desktop HTTP input");
        assertTrue(oldDesktop.isLegacyHttp(), "HTTP is classified as explicit legacy mode");
        assertEquals("http", oldDesktop.url("/api/pair").getProtocol(), "legacy HTTP is used only after explicit input");
        assertEquals("http://" + HOST + ":" + PORT, oldDesktop.pairingAddress(),
                "legacy address remains explicit and is not rewritten to HTTPS or silently pinned");
        assertTrue(LanEndpoint.hasExplicitLegacyHttpScheme("HTTP://" + HOST + ":" + PORT),
                "legacy UI hint detects an explicit scheme");

        for (String invalid : new String[] {
                HOST + ":" + PORT,
                "https://" + HOST + ":" + PORT,
                "https://" + HOST + ":" + PORT + "#pin=" + fingerprint,
                "http://" + HOST + ":" + PORT + "#sha256=" + fingerprint,
                "http://user@" + HOST + ":" + PORT,
                "https://" + HOST + ":" + PORT + "/api/pair#sha256=" + fingerprint,
                "https://8.8.8.8:" + PORT + "#sha256=" + fingerprint,
                "http://127.0.0.1:" + PORT,
                "http://192.168.1.20:65536",
                "https://192.168.1.020:" + PORT + "#sha256=" + fingerprint,
                "ftp://" + HOST + ":" + PORT,
        }) {
            assertNull(LanEndpoint.parse(invalid), "invalid pairing address: " + invalid);
        }
    }

    private static void pinnedEndpointKeepsPinOutOfNetworkUrls(String fingerprint) throws Exception {
        LanEndpoint endpoint = LanEndpoint.parse("https://" + HOST + ":" + PORT + "#sha256=" + fingerprint);
        SSLSocketFactory defaultSocketFactory = HttpsURLConnection.getDefaultSSLSocketFactory();
        HostnameVerifier defaultHostnameVerifier = HttpsURLConnection.getDefaultHostnameVerifier();
        URL request = endpoint.url("/api/pair");
        assertEquals("https", request.getProtocol(), "secure endpoint protocol");
        assertEquals(HOST, request.getHost(), "TLS hostname remains the selected IP");
        assertEquals(PORT, request.getPort(), "selected port is retained");
        assertEquals("/api/pair", request.getFile(), "path is kept without pairing metadata");
        assertEquals("https://" + HOST + ":" + PORT + "#sha256=" + fingerprint,
                endpoint.pairingAddress(), "copy form retains the pin");
        assertTrue(endpoint.createPinnedSocketFactory() != null, "pinning factory is per endpoint");
        assertTrue(defaultSocketFactory == HttpsURLConnection.getDefaultSSLSocketFactory(),
                "creating a pinning factory does not alter global TLS trust");
        assertTrue(defaultHostnameVerifier == HttpsURLConnection.getDefaultHostnameVerifier(),
                "default endpoint hostname verification remains enabled");

        try {
            endpoint.url("//attacker.invalid/path");
            throw new AssertionError("relative authority must not replace the pinned host");
        } catch (java.net.MalformedURLException expected) {
            // Expected.
        }
    }

    private static void certificatePinAndIpSanAreBothRequired(String certificatePath, String fingerprint)
            throws Exception {
        X509Certificate certificate;
        try (FileInputStream stream = new FileInputStream(certificatePath)) {
            certificate = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(stream);
        }

        LanEndpoint.validateServerCertificate(new X509Certificate[] { certificate }, HOST, decode(fingerprint));
        expectCertificateFailure(() -> LanEndpoint.validateServerCertificate(
                new X509Certificate[] { certificate }, "192.168.1.21", decode(fingerprint)),
                "certificate pin cannot authorize a different local endpoint host");
        byte[] wrongPin = decode(fingerprint);
        wrongPin[0] ^= 1;
        expectCertificateFailure(() -> LanEndpoint.validateServerCertificate(
                new X509Certificate[] { certificate }, HOST, wrongPin),
                "a certificate with the wrong pin is rejected");
        expectCertificateFailure(() -> LanEndpoint.validateServerCertificate(
                new X509Certificate[] { certificate, certificate }, HOST, decode(fingerprint)),
                "unexpected certificate chains are rejected");
    }

    private static byte[] decode(String hex) {
        if (hex.length() != 64) throw new IllegalArgumentException("Expected SHA-256 pin");
        byte[] bytes = new byte[32];
        for (int index = 0; index < bytes.length; index++) {
            bytes[index] = (byte) Integer.parseInt(hex.substring(index * 2, index * 2 + 2), 16);
        }
        return bytes;
    }

    private static void expectCertificateFailure(CheckedAction action, String message) throws Exception {
        try {
            action.run();
            throw new AssertionError(message + " should fail");
        } catch (java.security.cert.CertificateException expected) {
            // Expected.
        }
    }

    private static void assertNotNull(Object value, String message) {
        if (value == null) throw new AssertionError(message + " should not be null");
    }

    private static void assertNull(Object value, String message) {
        if (value != null) throw new AssertionError(message + " should be rejected");
    }

    private static void assertTrue(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static void assertEquals(Object expected, Object actual, String message) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(message + " expected " + expected + " but got " + actual);
        }
    }

    private interface CheckedAction { void run() throws Exception; }
}
