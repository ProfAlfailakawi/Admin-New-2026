package kw.edu.alturath.admin;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** User-initiated hide: cancel locally first, then remember it against this enrolled phone. */
public final class AdminLiveHideReceiver extends BroadcastReceiver {
    static final String KIND = "liveKind";
    static final String KEY = "liveKey";

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        AdminLiveNotice.hideFcm(context.getApplicationContext(), intent.getStringExtra(KIND),
            intent.getStringExtra(KEY));
    }
}
