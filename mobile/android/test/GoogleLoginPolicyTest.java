package net.lordai.mobile;

public final class GoogleLoginPolicyTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }
    public static void main(String[] args) {
        String client = "123456789012-a1bc2d3e4f.apps.googleusercontent.com";
        String login = "login_" + "a1-_".repeat(10) + "Az0";
        String link = "link_" + "ab10".repeat(16);
        check(GoogleLoginPolicy.accepts(client, login));
        check(GoogleLoginPolicy.accepts(client, link));
        for (String invalid : new String[] {client + ".invalid", "https://" + client, client + "\n", null})
            check(!GoogleLoginPolicy.accepts(invalid, login));
        for (String invalid : new String[] {login + "a", login.replace("login_", "link_"), link.replace("link_", "login_"),
                "link_" + "f".repeat(63) + "g", "login_", "", null})
            check(!GoogleLoginPolicy.accepts(client, invalid));
        check(GoogleLoginPolicy.formed("abc.def_g.hi-j"));
        for (String invalid : new String[] {null, "", "a..d", "a.b.c.d", "a.b.<", "a.b." + "c".repeat(12000)})
            check(!GoogleLoginPolicy.formed(invalid));

        GoogleLoginPolicy policy = new GoogleLoginPolicy();
        String page = "https://lordai.net/";
        check(policy.begin(null) == null);
        Object first = policy.begin(page);
        check(first != null && policy.current(first));
        check(policy.begin(page) == null);
        check(!policy.moved(page) && policy.moved(page + "#social") && policy.moved(null));
        check(!policy.finish(first, page + "#social") && !policy.current(first));
        Object second = policy.begin(page);
        policy.reset(); // a reload, logout, timeout or activity destruction
        Object third = policy.begin(page);
        check(!policy.finish(second, page) && !policy.current(second));
        check(policy.current(third) && policy.finish(third, page));
        check(!policy.finish(third, page) && !policy.finish(null, page));
    }
}
