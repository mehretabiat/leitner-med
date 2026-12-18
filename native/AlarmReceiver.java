package ir.leitner.medvocab;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent.getAction() == null ? "" : intent.getAction();
        try {
            if (AlarmScheduler.ACTION_FIRE.equals(a)) {
                AlarmScheduler.showAlarm(c);
                AlarmScheduler.reschedule(c);
            } else if (AlarmScheduler.ACTION_SNOOZE.equals(a)) {
                AlarmScheduler.stop(c);
                AlarmScheduler.snooze(c, 10 * 60 * 1000L);
            } else if (AlarmScheduler.ACTION_DISMISS.equals(a)) {
                AlarmScheduler.stop(c);
            } else {
                // boot, app update, time or timezone change
                AlarmScheduler.reschedule(c);
            }
        } catch (Exception ignored) {}
    }
}
