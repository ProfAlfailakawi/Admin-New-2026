package kw.edu.alturath.admin;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The server's reading (src/lib/adminWidget.ts) and the words said about it, the same as apple/ios/App/Shared/AdminGlance.swift:
 * counts and times only. No Android types, so the unit tests run it.
 */
final class AdminGlance {
    static final long LONG_AFTER_MS = 10 * 60_000L;
    static final long LATE_AFTER_MS = 30 * 60_000L;
    private static final long KUWAIT_MS = 3 * 3600_000L;
    private static final long DAY_MS = 86_400_000L;

    enum Heat {
        CLEAR("خالص"), NEW("جديد"), LONG("طال"), LATE("متأخر");

        final String word;
        Heat(String word) { this.word = word; }
    }

    static final class Wait {
        final boolean order;
        /** Milliseconds; 0 when unknown. */
        final long since;

        Wait(boolean order, long since) {
            this.order = order;
            this.since = since;
        }
    }

    boolean admin;
    String day = "";
    int pending;
    /** Null for a partner. */
    Integer support;
    final List<Wait> waiting = new ArrayList<>();
    int today;
    /** The same weekday in the four weeks before, oldest first; null until the history reaches that far. */
    int[] past;
    Integer usual;
    String link = "";
    long alertAt;

    static AdminGlance parse(JSONObject reading) {
        if (reading == null || !reading.has("pending")) return null;
        AdminGlance g = new AdminGlance();
        g.admin = "admin".equals(reading.optString("role"));
        g.day = reading.optString("day");
        g.pending = Math.max(0, reading.optInt("pending"));
        if (g.admin && reading.has("support")) g.support = Math.max(0, reading.optInt("support"));
        JSONArray list = reading.optJSONArray("waiting");
        for (int i = 0; list != null && i < list.length() && g.waiting.size() < 6; i++) {
            JSONObject w = list.optJSONObject(i);
            if (w == null) continue;
            boolean order = "order".equals(w.optString("kind"));
            if (order || g.admin) g.waiting.add(new Wait(order, w.optLong("since") * 1000));
        }
        g.today = Math.max(0, reading.optInt("today"));
        JSONArray past = reading.optJSONArray("past");
        if (past != null && past.length() == 4) {
            g.past = new int[4];
            for (int i = 0; i < 4; i++) g.past[i] = Math.max(0, past.optInt(i));
        }
        if (reading.has("usual")) g.usual = reading.optInt("usual");
        if (g.admin) {
            g.link = reading.optString("link");
            g.alertAt = reading.optLong("alertAt") * 1000;
        }
        return g;
    }

    int total() {
        return pending + (support == null ? 0 : support);
    }

    /** The longest wait of one kind, or of both when {@code order} is null; 0 when unknown. */
    long oldest(Boolean order) {
        long at = 0;
        for (Wait w : waiting) if (w.since > 0 && (order == null || w.order == order) && (at == 0 || w.since < at)) at = w.since;
        return at;
    }

    static Heat heat(int count, long since, long now) {
        if (count <= 0) return Heat.CLEAR;
        if (since <= 0) return Heat.NEW;
        long waited = now - since;
        return waited >= LATE_AFTER_MS ? Heat.LATE : waited >= LONG_AFTER_MS ? Heat.LONG : Heat.NEW;
    }

    /** The instants at which a face changes by the clock alone: a wait turning long or late, and Kuwait's midnight. */
    long[] moments(long now) {
        long[] out = new long[waiting.size() * 2 + 1];
        int n = 0;
        for (Wait w : waiting) {
            if (w.since <= 0) continue;
            out[n++] = w.since + LONG_AFTER_MS;
            out[n++] = w.since + LATE_AFTER_MS;
        }
        out[n] = (Math.floorDiv(now + KUWAIT_MS, DAY_MS) + 1) * DAY_MS - KUWAIT_MS;
        return out;
    }

    static String kuwaitDay(long at) {
        java.util.Calendar c = kuwait(at);
        return String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1,
            c.get(java.util.Calendar.DAY_OF_MONTH));
    }

    private static java.util.Calendar kuwait(long at) {
        java.util.Calendar c = new java.util.GregorianCalendar(java.util.TimeZone.getTimeZone("GMT+03:00"), Locale.ROOT);
        c.setTimeInMillis(at);
        return c;
    }

    /** Null once Kuwait's day has turned: yesterday's count is never shown as today's. */
    Integer todayCount(long now) {
        return day.equals(kuwaitDay(now)) ? today : null;
    }

    /** «4:12 م», «أمس 4:12 م», «قبل 3 أيام»: an absolute time never goes stale between two drawings. */
    static String clock(long at, long now) {
        java.util.Calendar c = kuwait(at);
        int hour = c.get(java.util.Calendar.HOUR_OF_DAY), minute = c.get(java.util.Calendar.MINUTE);
        String time = (hour % 12 == 0 ? 12 : hour % 12) + ":" + (minute < 10 ? "0" : "") + minute + " " + (hour < 12 ? "ص" : "م");
        long days = Math.floorDiv(now + KUWAIT_MS, DAY_MS) - Math.floorDiv(at + KUWAIT_MS, DAY_MS);
        if (days <= 0) return time;
        if (days == 1) return "أمس " + time;
        if (days == 2) return "قبل يومين";
        return days <= 10 ? "قبل " + days + " أيام" : "قبل " + days + " يوماً";
    }

    static String weekday(long at) {
        return new String[] {"الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"}[kuwait(at).get(java.util.Calendar.DAY_OF_WEEK) - 1];
    }

    String compare(int count, long now) {
        if (usual == null) return "طلب من الموقع";
        String on = weekday(now);
        if (count > usual) return "فوق المعتاد ليوم " + on + " (" + usual + ")";
        // The day is not over: fewer is «so far», never a verdict.
        return count == usual ? "مثل المعتاد ليوم " + on : "المعتاد ليوم " + on + ": " + usual;
    }

    enum Health { GOOD, NEEDS_YOU, UNKNOWN }

    Health health() {
        if (!admin || "ok".equals(link)) return Health.GOOD;
        return "scan".equals(link) || "down".equals(link) ? Health.NEEDS_YOU : Health.UNKNOWN;
    }

    static String linkWords(String link) {
        return "ok".equals(link) ? "متصل" : "scan".equals(link) ? "يحتاج ربط" : "down".equals(link) ? "منقطع" : "لم يُقرأ";
    }
}
