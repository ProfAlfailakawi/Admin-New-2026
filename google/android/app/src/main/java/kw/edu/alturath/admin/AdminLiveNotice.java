package kw.edu.alturath.admin;

import android.Manifest;
import android.app.PendingIntent;
import android.app.Notification;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import kw.edu.livekit.LiveCalmStore;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.UUID;
import org.json.JSONObject;

/**
 * «ما ينتظر» as an ongoing notification. FCM supplies server-authored starts and updates while the app is closed;
 * JobScheduler remains the free periodic recovery path and may be delayed by Doze.
 */
final class AdminLiveNotice {

    private static final String TAG = "AdminLive";
    private static final String PREFS = "admin.live";
    private static final String CHANNEL = "admin_live";
    private static final String ALERTS = "admin_live_alerts";
    private static final int ID = 4301;
    private static final int JOB_ID = 4302;
    private static final long ENROLL_AGAIN_MS = 7L * 24 * 3600 * 1000;

    private AdminLiveNotice() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** This install's random id and key, made on first use and replaced after a sign-out. */
    static synchronized String[] device(Context context) {
        SharedPreferences p = prefs(context);
        String id = p.getString("deviceId", ""), key = p.getString("deviceKey", "");
        if (id.isEmpty() || key.isEmpty()) {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            StringBuilder hex = new StringBuilder();
            for (byte b : bytes) hex.append(String.format(java.util.Locale.ROOT, "%02x", b));
            id = UUID.randomUUID().toString();
            key = hex.toString();
            p.edit().putString("deviceId", id).putString("deviceKey", key).apply();
        }
        return new String[] {id, key};
    }

    static boolean needsEnrollment(Context context, String account) {
        SharedPreferences p = prefs(context);
        return !account.equals(p.getString("account", "")) || System.currentTimeMillis() - p.getLong("enrolledAt", 0) > ENROLL_AGAIN_MS;
    }

    static boolean needsOtherDevice(Context context, String account) {
        String known = prefs(context).getString("account", "");
        return !known.isEmpty() && !known.equals(account);
    }

    static void enrolling(Context context, String account) {
        prefs(context).edit().putString("account", account).putLong("enrolledAt", System.currentTimeMillis()).apply();
    }

    /** Opened by the person: show it again even if unchanged (swiped away, or the phone restarted). */
    static void reshow(Context context) { prefs(context).edit().remove("hash").apply(); }

    static boolean signedIn(Context context) { return !prefs(context).getString("account", "").isEmpty(); }

    /** Signed out or another account: the notification goes and the server forgets this phone. */
    static void forget(Context context) {
        if (!signedIn(context)) return;
        String[] device = device(context);
        clear(context);
        prefs(context).edit().clear().apply();
        new Thread(() -> {
            try { post("/api/admin-live/unenroll", body(device)); } catch (Exception error) { Log.w(TAG, "unenroll: " + error); }
        }).start();
    }

    private static void clear(Context context) {
        NotificationManagerCompat.from(context).cancel(ID);
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs != null) jobs.cancel(JOB_ID);
    }

    private static void schedule(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs == null || jobs.getPendingJob(JOB_ID) != null) return;
        jobs.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, AdminLiveJobService.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15 * 60 * 1000L)
            .build());
    }

    private static JSONObject body(String[] device) throws Exception {
        return new JSONObject().put("deviceId", device[0]).put("deviceKey", device[1]);
    }

    /** Blocking: call off the main thread. */
    static synchronized void claim(Context context) {
        if (!signedIn(context)) return;
        try {
            post("/api/admin-live/claim", body(device(context)));
        } catch (Exception error) {
            Log.w(TAG, "claim: " + error);
        }
        refresh(context);
    }

    /** Blocking: call off the main thread. */
    static synchronized boolean refresh(Context context) {
        if (!signedIn(context)) return false;
        SharedPreferences p = prefs(context);
        schedule(context);
        try {
            JSONObject answer = post("/api/admin-live/state", body(device(context)));
            if (!signedIn(context)) return false;
            if (answer == null) return false;
            if (answer.optInt("status") == 403) {
                // The server does not know this phone (yet, or any more): enrol again at the next opening.
                NotificationManagerCompat.from(context).cancel(ID);
                p.edit().remove("enrolledAt").remove("hash").remove("total").apply();
                return false;
            }
            JSONObject state = answer.optJSONObject("state");
            if (state == null) return false;
            String moment = state.optString("moment", "queue");
            boolean hasEvent = "bridge".equals(moment) || state.optInt("pending") + Math.max(0, state.optInt("support", -1)) > 0;
            String hash = answer.optString("hash");
            // Unchanged: leave it alone, also when the person swiped it away.
            if (hash.equals(p.getString("hash", ""))) return hasEvent;
            int pending = state.optInt("pending");
            int support = state.has("support") ? state.optInt("support") : -1;
            int total = pending + Math.max(0, support);
            int previous = p.getInt("total", 0);
            String previousHash = p.getString("hash", "");
            boolean hadEvent = p.getBoolean("eventActive", false);
            p.edit().putString("hash", hash).putInt("total", total).putBoolean("eventActive", hasEvent).apply();
            if (!hasEvent) {
                if (hadEvent || previous > 0) showClear(context);
                return false;
            }
            if (!new LiveCalmStore(context).isHidden(hash)) {
                show(context, answer.optString("role"), pending, support, state, hash,
                    AdminLiveLogic.alerts(previous, total) || ("bridge".equals(moment) && !hash.equals(previousHash)));
            }
            return true;
        } catch (Exception error) {
            // Offline or a bad answer: keep what is shown; the next run reads again.
            Log.w(TAG, "refresh failed: " + error);
            return false;
        }
    }

    /** The answer, {status: 403} when this phone is not enrolled, null for any other failure. */
    private static JSONObject post(String path, JSONObject body) throws Exception {
        URL url = new URL("https://" + MainActivity.APP_LINK_HOST + path);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = connection.getResponseCode();
            if (code == 403) return new JSONObject().put("status", 403);
            if (code != 200) return null;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[4096];
                for (int n; (n = in.read(buffer)) > 0; ) bytes.write(buffer, 0, n);
            }
            return new JSONObject(bytes.toString("UTF-8"));
        } finally {
            connection.disconnect();
        }
    }

    private static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT < 33
            || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private static NotificationCompat.Builder builder(Context context, String channel, String path) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        manager.createNotificationChannel(new NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
            .setName("ما ينتظر").build());
        manager.createNotificationChannel(new NotificationChannelCompat.Builder(ALERTS, NotificationManagerCompat.IMPORTANCE_DEFAULT)
            .setName("جديد بانتظارك").build());
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + MainActivity.APP_LINK_HOST + path), context, MainActivity.class);
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_admin_live)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setCategory(NotificationCompat.CATEGORY_STATUS);
    }

    private static void post(Context context, NotificationCompat.Builder builder) {
        try {
            NotificationManagerCompat.from(context).notify(ID, builder.build());
        } catch (SecurityException refused) {
            Log.w(TAG, "notification refused: " + refused);
        }
    }

    private static Notification publicVersion(Context context) {
        return new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_admin_live)
            .setContentTitle("إدارة التراث")
            .setContentText("لديك تحديث")
            .build();
    }

    private static void showClear(Context context) {
        if (!allowed(context)) return;
        post(context, builder(context, CHANNEL, "/").setContentTitle(AdminLiveLogic.TITLE_CLEAR)
            .setOnlyAlertOnce(true).setAutoCancel(true).setTimeoutAfter(5 * 60 * 1000L)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion(context)));
    }

    private static void show(Context context, String role, int pending, int support, JSONObject state, boolean alert) {
        show(context, role, pending, support, state, "", alert);
    }

    private static void show(Context context, String role, int pending, int support, JSONObject state, String eventKey, boolean alert) {
        if (!allowed(context)) return;
        String moment = state.optString("moment", "queue");
        int others = state.optInt("others", 0);
        String title = AdminLiveLogic.headline(pending + Math.max(0, support), moment);
        String line = AdminLiveLogic.line(pending, support, others, moment);
        String channel = alert ? ALERTS : CHANNEL;
        int level = state.optInt("level");
        long since = AdminLiveLogic.sinceMillis(state.optLong("since"));
        NotificationCompat.Builder card = builder(context, channel, "/")
            .setContentTitle(title)
            .setContentText(line)
            .setColor(level >= 2 ? 0xFFA2433D : level == 1 ? 0xFFE7A820 : 0xFF1F6B4F)
            .setOnlyAlertOnce(!alert)
            .setOngoing(true)
            .setTimeoutAfter(30 * 60 * 1000L)
            .setPublicVersion(publicVersion(context))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        if (!eventKey.isEmpty()) {
            Intent hide = new Intent(context, AdminLiveHideReceiver.class)
                .putExtra(AdminLiveHideReceiver.KIND, state.optString("moment", "queue"))
                .putExtra(AdminLiveHideReceiver.KEY, eventKey);
            PendingIntent hidePending = PendingIntent.getBroadcast(context, 4303, hide,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            card.addAction(new NotificationCompat.Action.Builder(0, "إخفاء", hidePending).build());
        }
        // Administrative queue updates remain system-rendered ongoing notifications.
        if (since > 0) card.setWhen(since).setShowWhen(true).setUsesChronometer(true);
        if (AdminLiveLogic.offersClaim(role, support, Build.VERSION.SDK_INT)) {
            PendingIntent claim = PendingIntent.getBroadcast(context, 1, new Intent(context, AdminLiveClaimReceiver.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            card.addAction(new NotificationCompat.Action.Builder(0, "استلمت المحادثة", claim).setAuthenticationRequired(true).build());
        }
        if (Build.VERSION.SDK_INT >= 36 && NotificationManagerCompat.from(context).canPostPromotedNotifications()) {
            card.setRequestPromotedOngoing(true).setShortCriticalText("انتظار");
        }
        post(context, card);
    }

    /** Render the server's data-only FCM state immediately; no network read is required in FirebaseMessagingService. */
    static void showFcm(Context context, java.util.Map<String, String> data) {
        if (!signedIn(context)) return;
        AdminLiveFcmState parsed = AdminLiveFcmState.parse(data, System.currentTimeMillis());
        if (parsed == null) return;
        LiveCalmStore calm = new LiveCalmStore(context);
        if (calm.isHidden(parsed.key)) return;
        if ("end".equals(parsed.action)) { showClear(context); return; }
        JSONObject state = new JSONObject();
        try {
            state.put("phase", parsed.phase);
            state.put("pending", parsed.pending);
            state.put("support", parsed.support);
            state.put("level", parsed.level);
            state.put("moment", parsed.kind);
            state.put("others", parsed.others);
            if (parsed.sinceSeconds > 0) state.put("since", parsed.sinceSeconds);
        } catch (org.json.JSONException invalid) { return; }
        show(context, parsed.role, parsed.pending, parsed.support, state, parsed.key, parsed.alert);
    }

    static void hideFcm(Context context, String kind, String key) {
        if (kind == null || key == null || key.isEmpty()) return;
        new LiveCalmStore(context).hide(kind, key);
        NotificationManagerCompat.from(context).cancel(ID);
        String[] credentials = device(context);
        if (credentials.length != 2) return;
        JSONObject body = new JSONObject();
        try {
            body.put("deviceId", credentials[0]).put("deviceKey", credentials[1])
                .put("liveKind", kind).put("liveKey", key);
        } catch (org.json.JSONException ignored) { return; }
        new Thread(() -> {
            try { post("/api/admin-live/fcm-dismiss", body); }
            catch (Exception error) { Log.w(TAG, "dismiss FCM card: " + error); }
        }).start();
    }
}
