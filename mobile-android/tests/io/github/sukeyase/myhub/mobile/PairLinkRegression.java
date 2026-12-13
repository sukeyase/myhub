package io.github.sukeyase.myhub.mobile;

import java.net.URLEncoder;

public final class PairLinkRegression {
    public static void main(String[] args) throws Exception {
        String pin = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        String endpoint = "https://192.168.255.255:65535#sha256=" + pin;
        String encoded = URLEncoder.encode(endpoint, "UTF-8");
        String prefix = "myhub://pair?endpoint=";
        String link = prefix + encoded + "&code=012345";
        PairLink parsed = PairLink.parse(link);
        if (parsed == null || !endpoint.equals(parsed.endpoint) || !"012345".equals(parsed.code)) {
            throw new AssertionError("Pinned desktop link did not round-trip with leading zero");
        }
        if (PairLink.parse("myhub://pair?code=012345&endpoint=" + encoded) == null) {
            throw new AssertionError("Query parameter order should be irrelevant");
        }
        for (String invalid : new String[] {
                null, "", link + "#unexpected", link + "&code=111111", link + "&other=1",
                link.replace("code=", "endpoint="), link.replace("012345", "12345"),
                link.replace("&code=012345", "&code=%30012345"), link.replace("myhub:", "https:"),
                link.replace("//pair?", "//pair/?"), link.replace("//pair?", "//user@pair?"),
                link.replace("//pair?", "//pair:123?"), prefix + "%ZZ&code=012345",
                prefix + encoded.replace("https", "http") + "&code=012345",
                prefix + encoded.replace("192.168.", "192.167.") + "&code=012345",
                prefix + encoded.replace("%23", "%2523") + "&code=012345",
                prefix + encoded.replace("%23", "%2F%23") + "&code=012345",
                prefix + encoded.replace("%23", "%20%23") + "&code=012345",
                prefix + encoded.replace("65535", "65536") + "&code=012345",
                prefix + encoded.replace(pin, pin.toUpperCase(java.util.Locale.ROOT)) + "&code=012345"
        }) {
            if (PairLink.parse(invalid) != null) throw new AssertionError("Invalid link was accepted: " + invalid);
        }
        System.out.println("Pair link regression passed");
    }
}
