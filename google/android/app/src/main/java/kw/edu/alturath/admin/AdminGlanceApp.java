package kw.edu.alturath.admin;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import kw.edu.glancekit.GlanceApp;
import kw.edu.glancekit.GlanceLimits;
import kw.edu.glancekit.GlanceState;
import kw.edu.glancekit.GlanceWidgetProvider;
import org.json.JSONObject;

/**
 * This app's half of GlanceKit: «دفتر المراقبة», the widgets the iPhone shows (ما ينتظرك، طلبات اليوم، صحة النظام).
 * A tap only opens the app.
 */
public final class AdminGlanceApp implements GlanceApp {
    private static final int WIDE_DP = 220;
    private static final int SHORT_DP = 140;
    private static final int TALL_DP = 210;
    private static final int[] ENTRY = {R.id.gw_entry0, R.id.gw_entry1, R.id.gw_entry2, R.id.gw_entry3, R.id.gw_entry4, R.id.gw_entry5};
    private static final int[] LABEL = {R.id.gw_label0, R.id.gw_label1, R.id.gw_label2, R.id.gw_label3, R.id.gw_label4, R.id.gw_label5};
    private static final int[][] VALUE = {
        {R.id.gw_ok0, R.id.gw_long0, R.id.gw_late0}, {R.id.gw_ok1, R.id.gw_long1, R.id.gw_late1},
        {R.id.gw_ok2, R.id.gw_long2, R.id.gw_late2}, {R.id.gw_ok3, R.id.gw_long3, R.id.gw_late3},
        {R.id.gw_ok4, R.id.gw_long4, R.id.gw_late4}, {R.id.gw_ok5, R.id.gw_long5, R.id.gw_late5}};

    @Override public String baseUrl() { return "https://" + MainActivity.APP_LINK_HOST; }
    @Override public String apiPath() { return "/api/widget"; }
    @Override public GlanceLimits limits() { return new GlanceLimits(45, 180); }
    /** A count of zero is a claim too: every reading ages, as on iPhone. */
    @Override public boolean isActive(JSONObject reading) { return true; }

    @Override
    public long[] moments(JSONObject reading, long now) {
        AdminGlance g = AdminGlance.parse(reading);
        return g == null ? new long[0] : g.moments(now);
    }

    @Override
    @SuppressWarnings("unchecked")
    public Class<? extends GlanceWidgetProvider>[] providers() {
        return new Class[] {AdminQueueWidget.class, AdminTodayWidget.class, AdminHealthWidget.class};
    }

    @Override
    public RemoteViews render(Context context, Class<? extends GlanceWidgetProvider> provider, int widthDp, int heightDp, GlanceState state) {
        long now = System.currentTimeMillis();
        AdminGlance g = AdminGlance.parse(state.reading);
        String title = provider == AdminTodayWidget.class ? "طلبات اليوم" : provider == AdminHealthWidget.class ? "صحة النظام" : "ما ينتظرك";
        if (state.locked || g == null) return calm(context, title, state);
        boolean old = state.kind == GlanceState.Kind.OLD;
        boolean wide = widthDp >= WIDE_DP, low = heightDp > 0 && heightDp < SHORT_DP;
        RemoteViews views;
        String said;
        if (provider == AdminTodayWidget.class) {
            views = layout(context, wide ? (old ? R.layout.widget_admin_today_wide_old : R.layout.widget_admin_today_wide)
                : (old ? R.layout.widget_admin_today_old : R.layout.widget_admin_today));
            said = today(context, views, g, wide, low, now);
        } else if (provider == AdminHealthWidget.class) {
            views = layout(context, old ? R.layout.widget_admin_health_old : R.layout.widget_admin_health);
            said = health(context, views, g, low, now);
        } else if (wide && heightDp >= TALL_DP) {
            views = layout(context, old ? R.layout.widget_admin_queue_tall_old : R.layout.widget_admin_queue_tall);
            said = tall(context, views, g, now);
        } else if (wide && g.support != null) {
            views = layout(context, old ? R.layout.widget_admin_queue_wide_old : R.layout.widget_admin_queue_wide);
            said = columns(context, views, g, low, now);
        } else {
            views = layout(context, old ? R.layout.widget_admin_queue_old : R.layout.widget_admin_queue);
            said = small(context, views, g, low, now);
        }
        views.setTextViewText(R.id.gw_title, title);
        ruler(views);
        if (low) compact(context, views, provider != AdminHealthWidget.class);
        // Android may deliver late, so a face always says when it was read.
        String time = "آخر تحديث " + AdminGlance.clock(state.checkedAt, now);
        views.setTextViewText(R.id.gw_time, time);
        views.setContentDescription(android.R.id.background, title + "، " + said + ". " + time);
        views.setOnClickPendingIntent(android.R.id.background, open(context));
        return views;
    }

    private static RemoteViews layout(Context context, int layout) {
        return new RemoteViews(context.getPackageName(), layout);
    }

    private static void ruler(RemoteViews views) {
        views.setImageViewResource(R.id.gw_ruler, R.drawable.gw_ruler);
    }

    /** The shortest widget gives up the ruler and some air, so the time of an old reading still shows. */
    private static void compact(Context context, RemoteViews views, boolean numbered) {
        float d = context.getResources().getDisplayMetrics().density;
        views.setViewVisibility(R.id.gw_ruler, View.GONE);
        views.setViewPadding(android.R.id.background, (int) (12 * d), (int) (6 * d), (int) (12 * d), (int) (4 * d));
        if (numbered) views.setTextViewTextSize(R.id.gw_number, android.util.TypedValue.COMPLEX_UNIT_SP, 28);
    }

    /** Signed out, too old, or on a lock screen: a quiet sentence and no numbers. */
    private static RemoteViews calm(Context context, String title, GlanceState state) {
        RemoteViews views = layout(context, R.layout.widget_admin_calm);
        views.setTextViewText(R.id.gw_title, title);
        ruler(views);
        views.setTextViewText(R.id.gw_words, state.kind == GlanceState.Kind.EXPIRED ? "افتح التطبيق لقراءة جديدة" : "افتح إدارة التراث");
        views.setOnClickPendingIntent(android.R.id.background, open(context));
        return views;
    }

    /** One of three tinted stamps, so the heat's colour follows day and night. The word always goes with it. */
    private static void stamp(Context context, RemoteViews views, int ok, int longer, int late, String word, int tone) {
        int[] ids = {ok, longer, late};
        for (int i = 0; i < ids.length; i++) views.setViewVisibility(ids[i], i == tone ? View.VISIBLE : View.GONE);
        views.setImageViewBitmap(ids[tone], AdminInk.stamp(context, word));
        views.setContentDescription(ids[tone], word);
    }

    static int tone(AdminGlance.Heat heat) {
        return heat == AdminGlance.Heat.LATE ? 2 : heat == AdminGlance.Heat.LONG ? 1 : 0;
    }

    private static void tally(Context context, RemoteViews views, int id, int count, int limit, boolean shown) {
        views.setViewVisibility(id, shown && count > 0 ? View.VISIBLE : View.GONE);
        if (shown && count > 0) views.setImageViewBitmap(id, AdminInk.tally(context, count, limit, 130));
    }

    private static String since(AdminGlance g, long now) {
        if (g.total() == 0) return "لا شيء ينتظر";
        long oldest = g.oldest(null);
        return oldest > 0 ? "الأقدم " + AdminGlance.clock(oldest, now) : "بانتظارك";
    }

    private static String small(Context context, RemoteViews views, AdminGlance g, boolean low, long now) {
        AdminGlance.Heat heat = AdminGlance.heat(g.total(), g.oldest(null), now);
        views.setTextViewText(R.id.gw_number, String.valueOf(g.total()));
        stamp(context, views, R.id.gw_stamp_ok, R.id.gw_stamp_long, R.id.gw_stamp_late, heat.word, tone(heat));
        tally(context, views, R.id.gw_tally, g.total(), 20, !low);
        views.setTextViewText(R.id.gw_note, since(g, now));
        return g.total() + " " + heat.word + "، " + since(g, now);
    }

    private static String columns(Context context, RemoteViews views, AdminGlance g, boolean low, long now) {
        AdminGlance.Heat orders = AdminGlance.heat(g.pending, g.oldest(true), now);
        AdminGlance.Heat chats = AdminGlance.heat(g.support, g.oldest(false), now);
        views.setTextViewText(R.id.gw_number, String.valueOf(g.pending));
        views.setTextViewText(R.id.gw_number2, String.valueOf(g.support));
        stamp(context, views, R.id.gw_stamp_ok, R.id.gw_stamp_long, R.id.gw_stamp_late, orders.word, tone(orders));
        stamp(context, views, R.id.gw_stamp2_ok, R.id.gw_stamp2_long, R.id.gw_stamp2_late, chats.word, tone(chats));
        tally(context, views, R.id.gw_tally, g.pending, 15, !low);
        tally(context, views, R.id.gw_tally2, g.support, 15, !low);
        views.setTextViewText(R.id.gw_note, since(g, now));
        return "طلبات تنتظر الدفع " + g.pending + " " + orders.word + "، محادثات تحتاج رداً " + g.support + " " + chats.word;
    }

    private static String tall(Context context, RemoteViews views, AdminGlance g, long now) {
        AdminGlance.Heat heat = AdminGlance.heat(g.total(), g.oldest(null), now);
        String split = "طلبات " + g.pending + (g.support == null ? "" : " · محادثات " + g.support);
        views.setTextViewText(R.id.gw_number, String.valueOf(g.total()));
        views.setTextViewText(R.id.gw_split, split);
        stamp(context, views, R.id.gw_stamp_ok, R.id.gw_stamp_long, R.id.gw_stamp_late, heat.word, tone(heat));
        tally(context, views, R.id.gw_tally, g.total(), 25, true);
        views.setViewVisibility(R.id.gw_note, g.waiting.isEmpty() ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.gw_note, g.total() == 0 ? "الدفتر خالص: لا شيء ينتظر" : "التفاصيل داخل التطبيق");
        for (int i = 0; i < ENTRY.length; i++) {
            boolean shown = i < g.waiting.size();
            views.setViewVisibility(ENTRY[i], shown ? View.VISIBLE : View.GONE);
            if (!shown) continue;
            AdminGlance.Wait wait = g.waiting.get(i);
            AdminGlance.Heat h = AdminGlance.heat(1, wait.since, now);
            views.setTextViewText(LABEL[i], wait.order ? "طلب موقع" : "محادثة");
            for (int t = 0; t < 3; t++) views.setViewVisibility(VALUE[i][t], t == tone(h) ? View.VISIBLE : View.GONE);
            views.setTextViewText(VALUE[i][tone(h)], wait.since > 0 ? h.word + " · " + AdminGlance.clock(wait.since, now) : h.word);
        }
        return g.total() + " " + heat.word + "، " + split;
    }

    private static String today(Context context, RemoteViews views, AdminGlance g, boolean wide, boolean low, long now) {
        Integer count = g.todayCount(now);
        String words = count == null ? "يوم جديد، لم يُقرأ بعد" : g.compare(count, now);
        views.setTextViewText(R.id.gw_note, words);
        views.setViewVisibility(R.id.gw_number, count == null ? View.GONE : View.VISIBLE);
        if (count != null) views.setTextViewText(R.id.gw_number, String.valueOf((int) count));
        if (wide) {
            boolean chart = count != null && g.past != null && !low;
            views.setViewVisibility(R.id.gw_chart, chart ? View.VISIBLE : View.GONE);
            if (chart) {
                views.setImageViewBitmap(R.id.gw_past, AdminInk.columns(context, g.past, count, false));
                views.setImageViewBitmap(R.id.gw_now, AdminInk.columns(context, g.past, count, true));
                views.setContentDescription(R.id.gw_chart, "الأسابيع الأربعة الماضية " + g.past[0] + "، " + g.past[1] + "، " + g.past[2]
                    + "، " + g.past[3] + "، واليوم " + count);
            }
        } else {
            tally(context, views, R.id.gw_tally, count == null ? 0 : count, 20, !low);
        }
        return count == null ? words : count + " " + words;
    }

    private static String health(Context context, RemoteViews views, AdminGlance g, boolean low, long now) {
        AdminGlance.Health health = g.health();
        String word = health == AdminGlance.Health.GOOD ? "سليم" : health == AdminGlance.Health.NEEDS_YOU ? "تدخّل" : "غير معروف";
        int tone = health == AdminGlance.Health.GOOD ? 0 : health == AdminGlance.Health.NEEDS_YOU ? 2 : 1;
        stamp(context, views, R.id.gw_stamp_ok, R.id.gw_stamp_long, R.id.gw_stamp_late, word, tone);
        String alert = g.alertAt > 0 ? AdminGlance.clock(g.alertAt, now) : "لا يوجد";
        views.setViewVisibility(R.id.gw_entry0, g.admin ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.gw_label0, "واتساب");
        for (int t = 0; t < 3; t++) views.setViewVisibility(VALUE[0][t], t == tone ? View.VISIBLE : View.GONE);
        views.setTextViewText(VALUE[0][tone], AdminGlance.linkWords(g.link));
        views.setViewVisibility(R.id.gw_entry1, !g.admin || !low ? View.VISIBLE : View.GONE);
        for (int id : new int[] {R.id.gw_stamp_ok, R.id.gw_stamp_long, R.id.gw_stamp_late}) if (low) views.setViewPadding(id, 0, 0, 0, 0);
        views.setTextViewText(R.id.gw_label1, "آخر تنبيه");
        views.setTextViewText(R.id.gw_ok1, g.admin ? alert : "طلبات الموقع");
        return word + (g.admin ? "، واتساب " + AdminGlance.linkWords(g.link) + "، آخر تنبيه " + alert : "");
    }

    /** Just the app. Nothing is changed by a tap. */
    private static PendingIntent open(Context context) {
        Intent intent = new Intent(context, MainActivity.class).setAction(Intent.ACTION_MAIN);
        return PendingIntent.getActivity(context, 40, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
