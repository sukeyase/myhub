package io.github.sukeyase.myhub.mobile;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;

final class PairLink {
    final String endpoint;
    final String code;

    private PairLink(String endpoint, String code) {
        this.endpoint = endpoint;
        this.code = code;
    }

    static PairLink parse(String rawLink) {
        if (rawLink == null || rawLink.length() > 320) return null;
        try {
            URI uri = new URI(rawLink);
            if (!"myhub".equals(uri.getScheme()) || !"pair".equals(uri.getRawAuthority()) ||
                    !"".equals(uri.getRawPath()) || uri.getRawFragment() != null ||
                    uri.getRawQuery() == null) return null;
            String[] parameters = uri.getRawQuery().split("&", -1);
            if (parameters.length != 2) return null;
            String endpoint = null;
            String code = null;
            for (String parameter : parameters) {
                if (parameter.startsWith("endpoint=") && endpoint == null) {
                    endpoint = URLDecoder.decode(parameter.substring("endpoint=".length()), "UTF-8");
                } else if (parameter.startsWith("code=") && code == null) {
                    code = parameter.substring("code=".length());
                } else {
                    return null;
                }
            }
            LanEndpoint parsed = LanEndpoint.parse(endpoint);
            if (parsed == null || !parsed.isPinnedHttps() || !parsed.pairingAddress().equals(endpoint) ||
                    code == null || !code.matches("[0-9]{6}")) return null;
            return new PairLink(endpoint, code);
        } catch (URISyntaxException | IllegalArgumentException | UnsupportedEncodingException ignored) {
            return null;
        }
    }
}
