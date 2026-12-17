package kw.edu.alturath.admin;

import android.util.Log;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import kw.edu.glancekit.GlanceKit;
import kw.edu.livekit.LiveFcm;

/** Receives server-authored, data-only queue state and renders it without a network fetch. */
public final class AdminLiveFcmService extends FirebaseMessagingService {
    private static final String PREFS = "admin.live";

    @Override public void onNewToken(String token) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("fcmToken", token).apply();
        GlanceKit.onNewToken(this);
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (message == null || message.getData().isEmpty()) return;
        if (GlanceKit.onMessage(this, message.getData())) return;
        LiveFcm.Event event = LiveFcm.parse(message.getData(), System.currentTimeMillis());
        if (event == null) {
            Log.w("AdminLiveFcm", "ignored malformed or expired live event");
            return;
        }
        AdminLiveNotice.showFcm(getApplicationContext(), message.getData());
    }
}
