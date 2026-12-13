package kw.edu.alturath.admin;

import java.util.Map;
import kw.edu.livekit.LiveFcm;

/** Typed, bounded app projection of the data-only FCM contract. Free text is never accepted. */
final class AdminLiveFcmState {
    final String action, kind, key, role, phase;
    final int pending, support, level, others;
    final long expiresAtMillis, sinceSeconds;
    final boolean alert;

    private AdminLiveFcmState(String action, String kind, String key, String role, String phase,
            int pending, int support, int level, int others, long expiresAtMillis, long sinceSeconds, boolean alert) {
        this.action = action; this.kind = kind; this.key = key; this.role = role; this.phase = phase;
        this.pending = pending; this.support = support; this.level = level; this.others = others;
        this.expiresAtMillis = expiresAtMillis; this.sinceSeconds = sinceSeconds; this.alert = alert;
    }

    static AdminLiveFcmState parse(Map<String, String> data, long nowMillis) {
        LiveFcm.Event event = LiveFcm.parse(data, nowMillis);
        if (event == null || !("queue".equals(event.kind) || "bridge".equals(event.kind))) return null;
        String role = data.get("liveRole");
        if (!("admin".equals(role) || "partner".equals(role))) return null;
        if ("bridge".equals(event.kind) && !"admin".equals(role)) return null;
        String phase = data.get("livePhase");
        if (!("queue".equals(phase) || "clear".equals(phase))) return null;
        Integer pending = bounded(data.get("livePending"), 0, 1_000_000);
        Integer level = bounded(data.get("liveLevel"), 0, 2);
        Integer others = bounded(data.get("liveOthers"), 0, 100);
        Integer support = "partner".equals(role) ? bounded(data.get("liveSupport"), -1, -1) : bounded(data.get("liveSupport"), 0, 1_000_000);
        if (pending == null || level == null || support == null || others == null) return null;
        long since = 0;
        if (data.containsKey("liveSince")) {
            Integer value = bounded(data.get("liveSince"), 1, Integer.MAX_VALUE);
            if (value == null) return null;
            since = value;
        }
        return new AdminLiveFcmState(event.action, event.kind, event.key, role, phase, pending, support, level, others,
            event.expiresAtMillis, since, "1".equals(data.get("liveAlert")));
    }

    private static Integer bounded(String raw, int min, int max) {
        if (raw == null || !raw.matches("-?[0-9]{1,10}")) return null;
        try {
            int number = Integer.parseInt(raw);
            return number >= min && number <= max ? number : null;
        } catch (NumberFormatException invalid) { return null; }
    }
}
