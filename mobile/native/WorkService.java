package com.wellsey001.snippy;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

// The foreground service behind KeepAwakePlugin: a notification showing the job's progress, and a
// wake lock so the phone doesn't doze off halfway through.
public class WorkService extends Service {
    static final String START = "start", UPDATE = "update", STOP = "stop";
    private static final String CHANNEL = "work", DONE = "done";
    private static final int ID = 41, DONE_ID = 42;
    private PowerManager.WakeLock wake;
    private String title = "Snippy";
    private long lastUpdate = 0;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? STOP : intent.getAction();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Working in the background", NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(DONE, "Finished", NotificationManager.IMPORTANCE_DEFAULT));
        }
        if (START.equals(action)) {
            title = intent.getStringExtra("title");
            if (title == null || title.isEmpty()) title = "Snippy";
            Notification n = build(intent.getStringExtra("text"), -1);
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID, n);
            if (wake == null) {
                wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "snippy:work");
                wake.acquire(2 * 60 * 60 * 1000L);
            }
        } else if (UPDATE.equals(action)) {
            long now = System.currentTimeMillis();
            if (now - lastUpdate > 800) {
                lastUpdate = now;
                nm.notify(ID, build(intent.getStringExtra("text"), intent.getDoubleExtra("progress", -1)));
            }
        } else {
            String done = intent == null ? null : intent.getStringExtra("done");
            release();
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
            if (done != null && !done.isEmpty()) {
                Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, DONE) : new Notification.Builder(this);
                nm.notify(DONE_ID, b.setSmallIcon(R.drawable.ic_stat_snippy).setContentTitle(done).setContentText("Tap to see it in Snippy")
                    .setContentIntent(open()).setAutoCancel(true).build());
            }
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private PendingIntent open() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification build(String text, double progress) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_snippy).setContentTitle(title).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open());
        if (text != null && !text.isEmpty()) b.setContentText(text);
        if (progress >= 0) b.setProgress(1000, (int) Math.round(Math.min(1, progress) * 1000), false);
        else b.setProgress(0, 0, true);
        return b.build();
    }

    private void release() {
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception ignored) { }
        wake = null;
    }

    @Override public void onDestroy() { release(); super.onDestroy(); }
}
