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
 * «ما ينتظر» as an ongoing notification. Android has no Live Activity and this app has no Firebase Cloud Messaging, so
 * the counts are read from the server when the app is opened or left and then about every 15 minutes by JobScheduler
 * (free; the system may delay it in Doze). Same counts and same rules as the iPhone card.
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
    static synchronized void refresh(Context context) {
        if (!signedIn(context)) return;
        SharedPreferences p = prefs(context);
        schedule(context);
        try {
            JSONObject answer = post("/api/admin-live/state", body(device(context)));
            if (!signedIn(context)) return;
            if (answer == null) return;
            if (answer.optInt("status") == 403) {
                // The server does not know this phone (yet, or any more): enrol again at the next opening.
                NotificationManagerCompat.from(context).cancel(ID);
                p.edit().remove("enrolledAt").remove("hash").remove("total").apply();
                return;
            }
            JSONObject state = answer.optJSONObject("state");
            if (state == null) return;
            String hash = answer.optString("hash");
            // Unchanged: leave it alone, also when the person swiped it away.
            if (hash.equals(p.getString("hash", ""))) return;
            int pending = state.optInt("pending");
            int support = state.has("support") ? state.optInt("support") : -1;
            int total = pending + Math.max(0, support);
            int previous = p.getInt("total", 0);
            p.edit().putString("hash", hash).putInt("total", total).apply();
            if (total == 0) {
                if (previous > 0) showClear(context);
                return;
            }
            show(context, answer.optString("role"), pending, support, state, AdminLiveLogic.alerts(previous, total));
        } catch (Exception error) {
            // Offline or a bad answer: keep what is shown; the next run reads again.
            Log.w(TAG, "refresh failed: " + error);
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
            .setSmallIcon(R.mipmap.ic_launcher_foreground)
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
            .setSmallIcon(R.mipmap.ic_launcher_foreground)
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
        if (!allowed(context)) return;
        String title = AdminLiveLogic.headline(pending + Math.max(0, support));
        String line = AdminLiveLogic.line(pending, support);
        String channel = alert ? ALERTS : CHANNEL;
        int level = state.optInt("level");
        long since = AdminLiveLogic.sinceMillis(state.optLong("since"));
        NotificationCompat.Builder card = builder(context, channel, "/")
            .setContentTitle(title)
            .setContentText(line)
            .setColor(level >= 2 ? 0xFFA2433D : level == 1 ? 0xFFE7A820 : 0xFF1F6B4F)
            .setOnlyAlertOnce(!alert)
            .setOngoing(true)
            .setPublicVersion(publicVersion(context))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            // Android 16 Live Updates where the system grants it; an ordinary ongoing notification elsewhere.
            .setRequestPromotedOngoing(true);
        // The system counts how long the oldest item has been waiting.
        if (since > 0) card.setWhen(since).setShowWhen(true).setUsesChronometer(true);
        if (state.has("today")) card.setSubText("طلبات اليوم: " + state.optInt("today"));
        if (AdminLiveLogic.offersClaim(role, support, Build.VERSION.SDK_INT)) {
            PendingIntent claim = PendingIntent.getBroadcast(context, 1, new Intent(context, AdminLiveClaimReceiver.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            card.addAction(new NotificationCompat.Action.Builder(0, "استلمت المحادثة", claim).setAuthenticationRequired(true).build());
        }
        post(context, card);
    }
}
