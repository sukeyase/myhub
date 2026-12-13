package io.github.sukeyase.myhub.mobile;

import java.io.IOException;
import java.net.MalformedURLException;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/** A validated LAN endpoint. HTTPS always carries an exact leaf-certificate pin. */
final class LanEndpoint {
    private static final String OCTET = "(0|[1-9][0-9]{0,2})";
    private static final String PRIVATE_IPV4 = "((?:10|192|172)\\." + OCTET + "\\." + OCTET + "\\." + OCTET + ")";
    private static final Pattern HTTPS_ADDRESS = Pattern.compile(
            "(?i)^https://" + PRIVATE_IPV4 + ":([1-9][0-9]{0,4})/?#sha256=([a-f0-9]{64})$");
    private static final Pattern HTTP_ADDRESS = Pattern.compile(
            "(?i)^http://" + PRIVATE_IPV4 + ":([1-9][0-9]{0,4})/?$");
    private static final String SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

    enum Transport { HTTPS_PINNED, HTTP_LEGACY }

    final String host;
    final int port;
    final Transport transport;
    final String fingerprint;
    private final byte[] expectedFingerprint;

    private LanEndpoint(String host, int port, String fingerprint) {
        this.host = host;
        this.port = port;
        this.fingerprint = fingerprint;
        this.transport = fingerprint == null ? Transport.HTTP_LEGACY : Transport.HTTPS_PINNED;
        this.expectedFingerprint = fingerprint == null ? null : decodeFingerprint(fingerprint);
    }

    static LanEndpoint parse(String rawAddress) {
        if (rawAddress == null) return null;
        String value = rawAddress.trim();
        if (value.length() > 160) return null;

        Matcher secure = HTTPS_ADDRESS.matcher(value);
        if (secure.matches()) {
            String host = secure.group(1);
            int port = parsePort(secure.group(5));
            String fingerprint = secure.group(6).toLowerCase(java.util.Locale.ROOT);
            return port > 0 && isPrivateIPv4(host) ? new LanEndpoint(host, port, fingerprint) : null;
        }

        Matcher legacy = HTTP_ADDRESS.matcher(value);
        if (legacy.matches()) {
            String host = legacy.group(1);
            int port = parsePort(legacy.group(5));
            return port > 0 && isPrivateIPv4(host) ? new LanEndpoint(host, port, null) : null;
        }
        return null;
    }

    static boolean hasExplicitLegacyHttpScheme(String value) {
        return value != null && value.trim().regionMatches(true, 0, "http://", 0, 7);
    }

    boolean isLegacyHttp() {
        return transport == Transport.HTTP_LEGACY;
    }

    boolean isPinnedHttps() {
        return transport == Transport.HTTPS_PINNED;
    }

    String origin() {
        return (isPinnedHttps() ? "https://" : "http://") + host + ":" + port;
    }

    String pairingAddress() {
        return isPinnedHttps() ? origin() + "#sha256=" + fingerprint : origin();
    }

    URL url(String path) throws MalformedURLException {
        if (path == null || !path.startsWith("/") || path.startsWith("//") || path.indexOf('#') >= 0 ||
                path.indexOf('\\') >= 0) {
            throw new MalformedURLException("Invalid LAN request path");
        }
        return new URL(origin() + path);
    }

    SSLSocketFactory createPinnedSocketFactory() throws IOException {
        return createPinnedSocketFactory(null);
    }

    SSLSocketFactory createPinnedSocketFactory(Runnable verified) throws IOException {
        if (!isPinnedHttps()) throw new IllegalStateException("HTTPS requires a certificate pin");
        try {
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, new TrustManager[] { new PinnedTrustManager(host, expectedFingerprint, verified) },
                    new SecureRandom());
            return context.getSocketFactory();
        } catch (NoSuchAlgorithmException | java.security.KeyManagementException error) {
            throw new IOException("Pinned TLS is unavailable", error);
        }
    }

    static boolean isSecureVerificationFailure(IOException error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof SSLHandshakeException || current instanceof SSLPeerUnverifiedException ||
                    current instanceof CertificateException) return true;
        }
        return false;
    }

    static void validateServerCertificate(X509Certificate[] chain, String endpointHost,
            byte[] expectedFingerprint) throws CertificateException {
        if (chain == null || chain.length != 1 || endpointHost == null || expectedFingerprint == null ||
                expectedFingerprint.length != 32) {
            throw new PinVerificationException("Unexpected TLS certificate chain");
        }
        X509Certificate certificate = chain[0];
        try {
            certificate.checkValidity();
            if (certificate.getBasicConstraints() != -1 || !hasIpSubjectAlternativeName(certificate, endpointHost) ||
                    !hasServerAuthenticationUsage(certificate) ||
                    !MessageDigest.isEqual(certificateFingerprint(certificate), expectedFingerprint)) {
                throw new PinVerificationException("TLS certificate does not match the pinned endpoint");
            }
            if (!certificate.getSubjectX500Principal().equals(certificate.getIssuerX500Principal())) {
                throw new PinVerificationException("Pinned LAN certificate must be self-signed");
            }
            certificate.verify(certificate.getPublicKey());
        } catch (PinVerificationException error) {
            throw error;
        } catch (Exception error) {
            throw new PinVerificationException("Pinned LAN certificate validation failed", error);
        }
    }

    private static boolean hasIpSubjectAlternativeName(X509Certificate certificate, String expectedHost)
            throws Exception {
        Collection<List<?>> names = certificate.getSubjectAlternativeNames();
        if (names == null) return false;
        for (List<?> name : names) {
            if (name.size() < 2 || !(name.get(0) instanceof Integer) || ((Integer) name.get(0)) != 7) continue;
            Object value = name.get(1);
            if (value instanceof byte[]) {
                if (expectedHost.equals(java.net.InetAddress.getByAddress((byte[]) value).getHostAddress())) return true;
            } else if (expectedHost.equals(value)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasServerAuthenticationUsage(X509Certificate certificate) throws Exception {
        boolean[] usage = certificate.getKeyUsage();
        if (usage == null || usage.length == 0 || !usage[0]) return false;
        List<String> extendedUsage = certificate.getExtendedKeyUsage();
        return extendedUsage != null && extendedUsage.contains(SERVER_AUTH);
    }

    private static byte[] certificateFingerprint(X509Certificate certificate) throws NoSuchAlgorithmException,
            CertificateException {
        return MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
    }

    private static byte[] decodeFingerprint(String fingerprint) {
        byte[] decoded = new byte[fingerprint.length() / 2];
        for (int index = 0; index < decoded.length; index++) {
            decoded[index] = (byte) Integer.parseInt(fingerprint.substring(index * 2, index * 2 + 2), 16);
        }
        return decoded;
    }

    private static int parsePort(String value) {
        try {
            int port = Integer.parseInt(value);
            return port >= 1 && port <= 65535 ? port : -1;
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    private static boolean isPrivateIPv4(String address) {
        String[] parts = address.split("\\.");
        if (parts.length != 4) return false;
        int[] octets = new int[4];
        try {
            for (int index = 0; index < parts.length; index++) {
                octets[index] = Integer.parseInt(parts[index]);
                if (octets[index] < 0 || octets[index] > 255) return false;
            }
        } catch (NumberFormatException ignored) {
            return false;
        }
        return octets[0] == 10 || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) ||
                (octets[0] == 192 && octets[1] == 168);
    }

    private static final class PinnedTrustManager implements X509TrustManager {
        private final String endpointHost;
        private final byte[] expectedFingerprint;
        private final Runnable verified;

        private PinnedTrustManager(String endpointHost, byte[] expectedFingerprint, Runnable verified) {
            this.endpointHost = endpointHost;
            this.expectedFingerprint = expectedFingerprint.clone();
            this.verified = verified;
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new PinVerificationException("Client certificates are not used by myhub LAN pairing");
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            validateServerCertificate(chain, endpointHost, expectedFingerprint);
            if (verified != null) verified.run();
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    private static final class PinVerificationException extends CertificateException {
        private PinVerificationException(String message) {
            super(message);
        }

        private PinVerificationException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
