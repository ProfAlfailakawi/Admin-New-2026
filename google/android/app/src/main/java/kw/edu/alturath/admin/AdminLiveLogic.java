package kw.edu.alturath.admin;

/**
 * Pure decisions for the «ما ينتظر» ongoing notification (Android's counterpart of the iPhone Live Activity).
 * No Android types, so the unit tests run it. Counts and a waiting time only: no name, number or amount.
 */
final class AdminLiveLogic {

    private AdminLiveLogic() {}

    /** Swift's reference date (2001-01-01), which the server's `since` counts from. */
    private static final long SWIFT_EPOCH_SECONDS = 978_307_200L;

    static final String TITLE_CLEAR = "لا شيء بانتظارك الآن";

    /** Arabic words, Latin digits. The same sentences as the iPhone card. */
    static String headline(int total) {
        if (total <= 0) return TITLE_CLEAR;
        if (total == 1) return "شيء واحد بانتظارك";
        if (total == 2) return "شيئان بانتظارك";
        return total <= 10 ? total + " أشياء بانتظارك" : total + " شيئًا بانتظارك";
    }

    static String headline(int total, String moment) {
        return "bridge".equals(moment) ? "الرد الآلي متوقف" : headline(total);
    }

    /** `support` below zero means a partner, who has no inbox. */
    static String line(int pending, int support) {
        String orders = "طلبات تنتظر الدفع: " + pending;
        return support < 0 ? orders : orders + "، محادثات تحتاج موظفًا: " + support;
    }

    static String line(int pending, int support, int others, String moment) {
        String line = "bridge".equals(moment) ? "واتساب يحتاج إعادة ربط" : line(pending, support);
        return others > 0 ? line + " · و" + others + " غيرها" : line;
    }

    /** 0 when the server sent no waiting time. */
    static long sinceMillis(long since) {
        return since <= 0 ? 0 : (since + SWIFT_EPOCH_SECONDS) * 1000L;
    }

    /** One sound, only when more is waiting than the last time it was shown. */
    static boolean alerts(int previousTotal, int total) {
        return total > previousTotal;
    }

    /** The claim action: the manager only, while a conversation waits, and only where the system can ask to unlock. */
    static boolean offersClaim(String role, int support, int sdk) {
        return "admin".equals(role) && support > 0 && sdk >= 31;
    }

    /** Only the page's own word counts: an empty answer is a page that has not loaded. */
    static boolean signedOut(String answer) {
        return "signed-out".equals(answer);
    }

    /** The account the page names: "" when signed out or in the demo. */
    static String account(String uid) {
        return uid == null || uid.equals("demo") || uid.equals("null") ? "" : uid;
    }
}
