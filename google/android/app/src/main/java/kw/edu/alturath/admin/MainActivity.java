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

public class MainActivity extends BridgeActivity {

    /** Android App Links: the host verified by https://admin.alturathkw.shop/.well-known/assetlinks.json */
    static final String APP_LINK_HOST = "admin.alturathkw.shop";

    private static final int NOTIFICATIONS_REQUEST = 71;
    private boolean resumed;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) openAppLink(getIntent());
    }

    /** «ما ينتظر» (AdminLiveNotice) is refreshed on the way in and on the way out. */
    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        refreshAdminNotice();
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
                    + "body:JSON.stringify({deviceId:'" + device[0] + "',deviceKey:'" + device[1] + "'})})})})()", null);
                AdminLiveNotice.enrolling(app, account);
            }
            askForNotifications();
            if (!leaving) AdminLiveNotice.reshow(app);
            // Enrolment is on its way: read a moment later.
            webView.postDelayed(() -> new Thread(() -> AdminLiveNotice.refresh(app)).start(), 3000);
        });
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
