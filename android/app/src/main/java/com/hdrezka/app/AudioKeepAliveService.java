package com.hdrezka.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

public class AudioKeepAliveService extends Service {
    public static final String ACTION_START = "com.hdrezka.app.action.START_AUDIO_BRIDGE";
    public static final String ACTION_UPDATE = "com.hdrezka.app.action.UPDATE_AUDIO_BRIDGE";
    public static final String ACTION_STOP = "com.hdrezka.app.action.STOP_AUDIO_BRIDGE";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";

    private static final String CHANNEL_ID = "hdrezka_audio_bridge";
    private static final String CHANNEL_NAME = "Wi-Fi Audio Bridge";
    private static final int NOTIFICATION_ID = 8081;
    private static final long WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L;

    public static volatile boolean isRunning = false;
    public static volatile boolean isStarting = false;
    private static volatile AudioKeepAliveService activeInstance = null;
    private static volatile String pendingTitle = "HDREZKA";
    private static volatile String pendingText = "Wi-Fi Audio Bridge";

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private String currentTitle = "HDREZKA";
    private String currentText = "Wi-Fi Audio Bridge";

    public static void setPendingMetadata(String title, String text) {
        if (title != null && !title.trim().isEmpty()) {
            pendingTitle = title.trim();
        }
        if (text != null && !text.trim().isEmpty()) {
            pendingText = text.trim();
        }
    }

    public static boolean updateNotificationInPlace(Context ctx, String title, String text) {
        setPendingMetadata(title, text);
        AudioKeepAliveService inst = activeInstance;
        if (inst != null && isRunning) {
            inst.currentTitle = pendingTitle;
            inst.currentText = pendingText;
            inst.acquireLocks();
            try {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, inst.buildNotification(inst.currentTitle, inst.currentText));
                }
            } catch (Exception ignored) {}
            return true;
        }
        return isStarting;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        isStarting = false;
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopAndCleanup();
            return START_NOT_STICKY;
        }

        if (intent != null) {
            String title = intent.getStringExtra(EXTRA_TITLE);
            String text = intent.getStringExtra(EXTRA_TEXT);
            if (title != null && !title.trim().isEmpty()) {
                currentTitle = title.trim();
            } else if (pendingTitle != null && !pendingTitle.isEmpty()) {
                currentTitle = pendingTitle;
            }
            if (text != null && !text.trim().isEmpty()) {
                currentText = text.trim();
            } else if (pendingText != null && !pendingText.isEmpty()) {
                currentText = pendingText;
            }
        }
        // Apply any newer metadata set while startForegroundService() was queued
        if (pendingTitle != null && !pendingTitle.isEmpty()) {
            currentTitle = pendingTitle;
        }
        if (pendingText != null && !pendingText.isEmpty()) {
            currentText = pendingText;
        }

        Notification notification = buildNotification(currentTitle, currentText);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            stopAndCleanup();
            return START_NOT_STICKY;
        }

        activeInstance = this;
        isRunning = true;
        acquireLocks();
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopAndCleanup();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        isStarting = false;
        if (activeInstance == this) {
            activeInstance = null;
        }
        releaseLocks();
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopAndCleanup() {
        isRunning = false;
        isStarting = false;
        if (activeInstance == this) {
            activeInstance = null;
        }
        releaseLocks();
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
        stopSelf();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps PC <-> Android Wi-Fi audio transfer active in background");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String title, String text) {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    @SuppressWarnings("deprecation")
    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HDREZKA:AudioBridgeWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
            }
        } catch (Exception ignored) {}

        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "HDREZKA:AudioBridgeWifiLock");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {}
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {}
    }
}
