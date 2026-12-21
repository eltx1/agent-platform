package net.lordai.mobile;

import java.util.regex.Pattern;

/** Bridge envelope checks only. Lord's server verifies the signed claims and consumes the nonce. */
final class GoogleLoginPolicy {
    private static final Pattern CLIENT = Pattern.compile("[0-9]{5,24}(?:-[A-Za-z0-9_-]{8,160})?\\.apps\\.googleusercontent\\.com");
    private static final Pattern NONCE = Pattern.compile("login_[a-zA-Z0-9_-]{43}|link_[a-f0-9]{64}");
    private static final Pattern JWT = Pattern.compile("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");
    static boolean accepts(String client, String nonce) {
        return client != null && nonce != null && CLIENT.matcher(client).matches() && NONCE.matcher(nonce).matches();
    }
    static boolean formed(String jwt) {
        return jwt != null && jwt.length() <= 12000 && JWT.matcher(jwt).matches();
    }

    // UI-thread only. Object identity prevents an old picker callback after a
    // reload or account change from consuming a newer request on the same URL.
    private String document;
    private Object active;
    Object begin(String url) {
        if (active != null || url == null) return null;
        document = url;
        active = new Object();
        return active;
    }
    boolean moved(String url) { return active != null && !document.equals(url); }
    boolean current(Object turn) { return turn != null && active == turn; }
    boolean finish(Object turn, String url) {
        if (!current(turn)) return false;
        boolean current = !moved(url);
        reset();
        return current;
    }
    void reset() { active = null; document = null; }
}
