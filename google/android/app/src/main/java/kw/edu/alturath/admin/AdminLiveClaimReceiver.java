package kw.edu.alturath.admin;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** «استلمت المحادثة» on the notification (after unlocking): the server hands the manager the longest-waiting one. */
public class AdminLiveClaimReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        PendingResult pending = goAsync();
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                AdminLiveNotice.claim(app);
            } finally {
                pending.finish();
            }
        }).start();
    }
}
