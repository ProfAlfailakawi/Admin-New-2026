package kw.edu.alturath.admin;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import kw.edu.glancekit.GlanceKit;
import kw.edu.glancekit.GlancePlugin;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    /** Android App Links: the host verified by https://admin.alturathkw.shop/.well-known/assetlinks.json */
    static final String APP_LINK_HOST = "admin.alturathkw.shop";

    private static final int NOTIFICATIONS_REQUEST = 71;
    private boolean resumed;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NavShortcutsPlugin.class);
        registerPlugin(GlancePlugin.class);
        super.onCreate(savedInstanceState);
        // The page appears over the ground of the opening frame (day and night), never over a flash of another colour.
        if (getBridge() != null) getBridge().getWebView().setBackgroundColor(getColor(R.color.splash_background));
        if (savedInstanceState == null) openAppLink(getIntent());
    }

    /** «ما ينتظر» (AdminLiveNotice) is refreshed on the way in and on the way out. */
    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        refreshAdminNotice();
        GlanceKit.requestRefresh(this);
    }

    @Override
    public void onPause() {
        resumed = false;
        refreshAdminNotice();
        super.onPause();
    }

    /**
     * Asks the signed-in page who it is and, when needed, has it vouch for this phone's key (the ID token never leaves
     * the page). The phone is forgotten only when the page says its sign-in check finished and found nobody: a page
     * still loading, offline or in the demo changes nothing.
     */
    private void refreshAdminNotice() {
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) return;
        String url = webView.getUrl();
        if (url == null || !APP_LINK_HOST.equalsIgnoreCase(Uri.parse(url).getHost())) return;
        final boolean leaving = !resumed;
        webView.evaluateJavascript("(function(){if(window.__nativeSignedOut===true)return 'signed-out';var n=window.__nativeData;if(!n)return '';var a=n.who().account;return (a&&a.uid)||''})()", (value) -> {
            Context app = getApplicationContext();
            String answer = value == null ? "" : value.replace("\"", "");
            if (AdminLiveLogic.signedOut(answer)) {
                AdminLiveNotice.forget(app);
                return;
            }
            String account = AdminLiveLogic.account(answer);
            if (account.isEmpty()) return;
            if (AdminLiveNotice.needsEnrollment(app, account)) {
                // Another person than the last one: nothing of theirs stays.
                if (AdminLiveNotice.needsOtherDevice(app, account)) AdminLiveNotice.forget(app);
                String[] device = AdminLiveNotice.device(app);
                // The id is a UUID and the key is hex, both made here: safe to place in the script.
                webView.evaluateJavascript("(function(){var n=window.__nativeData;if(!n)return;n.idToken().then(function(t){if(!t)return;"
                    + "fetch('/api/admin-live/enroll',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+t},"
                    + "body:JSON.stringify({deviceId:'" + device[0] + "',deviceKey:'" + device[1] + "',moments:'1'})})})})()", null);
                AdminLiveNotice.enrolling(app, account);
            }
            syncFcmToken(webView, AdminLiveNotice.device(app));
            if (!leaving) AdminLiveNotice.reshow(app);
            // Enrolment is on its way: read a moment later.
            webView.postDelayed(() -> new Thread(() -> {
                boolean hasEvent = AdminLiveNotice.refresh(app);
                if (hasEvent) runOnUiThread(this::askForNotifications);
            }).start(), 3000);
        });
    }

    /** Reuses the signed-in page's Firebase ID token; the FCM token and device key are never exposed to page storage. */
    private void syncFcmToken(WebView webView, String[] device) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful() || task.getResult() == null || task.getResult().isEmpty()) return;
            String token = task.getResult();
            android.content.SharedPreferences prefs = getSharedPreferences("admin.live", MODE_PRIVATE);
            prefs.edit().putString("fcmToken", token).apply();
            String fingerprint = fingerprint(token);
            long registeredAt = prefs.getLong("fcmRegisteredAtMs", 0);
            if (fingerprint.equals(prefs.getString("fcmRegisteredFingerprint", ""))
                && System.currentTimeMillis() - registeredAt < 7L * 24 * 3600 * 1000) return;

            String deviceId = JSONObject.quote(device[0]);
            String deviceKey = JSONObject.quote(device[1]);
            String fcmToken = JSONObject.quote(token);
            String script = "(function(){var n=window.__nativeData;if(!n)return Promise.resolve('no-page');"
                + "return n.idToken().then(async function(t){if(!t)return 'no-token';"
                + "var h={'Content-Type':'application/json',Authorization:'Bearer '+t};"
                + "var b={deviceId:" + deviceId + ",deviceKey:" + deviceKey + ",moments:'1'};"
                + "var e=await fetch('/api/admin-live/enroll',{method:'POST',headers:h,body:JSON.stringify(b)});"
                + "if(!e.ok)return 'enroll-failed';"
                + "var r=await fetch('/api/admin-live/fcm-token',{method:'POST',headers:h,body:JSON.stringify(Object.assign({},b,{token:" + fcmToken + "}))});"
                + "return r.ok?'registered':'register-failed';});})()";
            webView.evaluateJavascript(script, result -> {
                if ("\"registered\"".equals(result)) {
                    prefs.edit().putString("fcmRegisteredFingerprint", fingerprint)
                        .putLong("fcmRegisteredAtMs", System.currentTimeMillis()).apply();
                }
            });
        });
    }

    private static String fingerprint(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte b : digest) out.append(String.format(java.util.Locale.ROOT, "%02x", b));
            return out.toString();
        } catch (Exception unavailable) { return ""; }
    }

    /** Android 13+: asked once, only when a manager is signed in and the app is on screen. */
    private void askForNotifications() {
        if (Build.VERSION.SDK_INT < 33 || !resumed
            || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            || getPreferences(MODE_PRIVATE).getBoolean("askedNotifications", false)) return;
        getPreferences(MODE_PRIVATE).edit().putBoolean("askedNotifications", true).apply();
        ActivityCompat.requestPermissions(this, new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS_REQUEST);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openAppLink(intent);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != NOTIFICATIONS_REQUEST || grantResults.length == 0
            || grantResults[0] != PackageManager.PERMISSION_GRANTED) return;
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) return;
        String[] device = AdminLiveNotice.device(getApplicationContext());
        AdminLiveNotice.reshow(getApplicationContext());
        syncFcmToken(webView, device);
        new Thread(() -> AdminLiveNotice.refresh(getApplicationContext())).start();
    }

    /**
     * Mirrors the exclusions in apple-app-site-association for Android versions before 15,
     * which ignore the manifest's uri-relative-filter-group: such links go back to the browser.
     */
    static boolean staysInBrowser(Uri uri) {
        for (String name : new String[] {"payment_id", "result"}) {
            if (uri.getQueryParameter(name) != null) return true;
        }
        return false;
    }

    /** Loads a verified link (https://admin.alturathkw.shop/...) inside the app, like a universal link on iOS. */
    private void openAppLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null || !"https".equals(uri.getScheme()) || !APP_LINK_HOST.equalsIgnoreCase(uri.getHost())) return;
        // MainActivity is exported, so another app can send an explicit ACTION_VIEW for any URL on this
        // host (explicit intents skip the intent filter). Only the paths the manifest's App Links filter
        // claims open in the signed-in WebView; anything else goes to the browser.
        if (!AppLinkPaths.allows(uri.getPath(), uri.getPort()) || staysInBrowser(uri)) {
            openInBrowser(uri);
            return;
        }
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) webView.post(() -> webView.loadUrl(uri.toString()));
    }

    private void openInBrowser(Uri uri) {
        Intent browser = new Intent(Intent.ACTION_VIEW, uri);
        browser.addCategory(Intent.CATEGORY_BROWSABLE);
        browser.setSelector(Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER));
        try {
            startActivity(browser);
        } catch (ActivityNotFoundException ignored) {
            // No browser installed: the app stays on its current page.
        }
    }
}
