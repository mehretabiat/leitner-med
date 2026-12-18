package ir.leitner.medvocab;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import java.util.Calendar;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Real ringing daily alarm for review time (separate from ordinary notifications). */
public class AlarmScheduler {
    static final String PREFS = "leitner_alarm";
    static final String KEY = "config";
    static final String CHANNEL = "leitner_alarm_v1";
    static final int NOTIF_ID = 4242;
    static final String ACTION_FIRE = "ir.leitner.medvocab.ALARM_FIRE";
    static final String ACTION_SNOOZE = "ir.leitner.medvocab.ALARM_SNOOZE";
    static final String ACTION_DISMISS = "ir.leitner.medvocab.ALARM_DISMISS";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void saveConfig(Context c, String json) {
        prefs(c).edit().putString(KEY, json).apply();
    }

    static JSONObject config(Context c) {
        try {
            return new JSONObject(prefs(c).getString(KEY, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static String dayKey(Calendar d) {
        return String.format(Locale.US, "%04d-%02d-%02d", d.get(Calendar.YEAR), d.get(Calendar.MONTH) + 1, d.get(Calendar.DAY_OF_MONTH));
    }

    /** Words waiting on a given day (from the app), or -1 if unknown. */
    static int countFor(Context c, Calendar d) {
        JSONObject perDay = config(c).optJSONObject("perDay");
        if (perDay == null || !perDay.has(dayKey(d))) return -1;
        return perDay.optInt(dayKey(d), 0);
    }

    static long nextTime(Context c) {
        JSONObject cfg = config(c);
        if (!cfg.optBoolean("enabled", false)) return -1;
        JSONArray times = cfg.optJSONArray("times");
        if (times == null || times.length() == 0) return -1;
        long now = System.currentTimeMillis();
        for (int d = 0; d < 60; d++) {
            Calendar day = Calendar.getInstance();
            day.add(Calendar.DAY_OF_YEAR, d);
            if (countFor(c, day) == 0) continue; // nothing to review that day
            long best = Long.MAX_VALUE;
            for (int i = 0; i < times.length(); i++) {
                String[] hm = times.optString(i, "").split(":");
                if (hm.length != 2) continue;
                try {
                    Calendar t = (Calendar) day.clone();
                    t.set(Calendar.HOUR_OF_DAY, Integer.parseInt(hm[0].trim()));
                    t.set(Calendar.MINUTE, Integer.parseInt(hm[1].trim()));
                    t.set(Calendar.SECOND, 0);
                    t.set(Calendar.MILLISECOND, 0);
                    long ms = t.getTimeInMillis();
                    if (ms > now + 30000 && ms < best) best = ms;
                } catch (NumberFormatException ignored) {}
            }
            if (best != Long.MAX_VALUE) return best;
        }
        return -1;
    }

    static PendingIntent firePI(Context c, int requestCode) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction(ACTION_FIRE);
        return PendingIntent.getBroadcast(c, requestCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static long reschedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        am.cancel(firePI(c, 7001));
        long t = nextTime(c);
        if (t > 0) scheduleAt(c, t, 7001);
        return t;
    }

    static void snooze(Context c, long delayMs) {
        scheduleAt(c, System.currentTimeMillis() + delayMs, 7002);
    }

    static void scheduleAt(Context c, long t, int requestCode) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = firePI(c, requestCode);
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (exact) {
            Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent show = PendingIntent.getActivity(c, 7003, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(t, show), pi);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
        }
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "آلارم مرور لغت‌ها", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("زنگ هشدار روزانه برای مرور لایتنر");
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes aa = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        ch.setSound(sound, aa);
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 800, 600, 800, 600, 800 });
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    static int smallIcon(Context c) {
        int id = c.getResources().getIdentifier("ic_stat_notify", "drawable", c.getPackageName());
        return id != 0 ? id : android.R.drawable.ic_lock_idle_alarm;
    }

    static String bodyText(Context c) {
        JSONObject cfg = config(c);
        int n = countFor(c, Calendar.getInstance());
        String body = cfg.optString("body", "وقت مرور لغت‌های امروز است");
        if (n > 0) body = String.format(new Locale("fa"), "%d لغت امروز منتظر شماست", n);
        return body;
    }

    static void showAlarm(Context c) {
        ensureChannel(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        String title = config(c).optString("title", "⏰ وقت مرور لایتنر");
        String body = bodyText(c);

        Intent full = new Intent(c, AlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent fullPI = PendingIntent.getActivity(c, 7010, full, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent study = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent studyPI = PendingIntent.getActivity(c, 7011, study, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent snoozePI = PendingIntent.getBroadcast(c, 7012, new Intent(c, AlarmReceiver.class).setAction(ACTION_SNOOZE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent dismissPI = PendingIntent.getBroadcast(c, 7013, new Intent(c, AlarmReceiver.class).setAction(ACTION_DISMISS), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
        b.setSmallIcon(smallIcon(c))
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(Notification.CATEGORY_ALARM)
            .setPriority(Notification.PRIORITY_MAX)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setFullScreenIntent(fullPI, true)
            .setContentIntent(fullPI)
            .setDeleteIntent(dismissPI)
            .setOngoing(true)
            .setAutoCancel(true)
            .addAction(0, "شروع مرور", studyPI)
            .addAction(0, "۱۰ دقیقه بعد", snoozePI)
            .addAction(0, "بستن", dismissPI);
        if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(120000);
        else {
            b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
            b.setVibrate(new long[] { 0, 800, 600, 800 });
        }
        Notification n = b.build();
        n.flags |= Notification.FLAG_INSISTENT; // keep ringing until the user reacts
        nm.notify(NOTIF_ID, n);
    }

    static void stop(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancel(NOTIF_ID);
    }
}
