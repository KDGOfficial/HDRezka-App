package com.hdrezka.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

public class OAuthKeepAliveService extends Service {
    public static final String ACTION_START = "com.hdrezka.app.action.START_OAUTH_KEEPALIVE";
    public static final String ACTION_STOP = "com.hdrezka.app.action.STOP_OAUTH_KEEPALIVE";

    private static final String CHANNEL_ID = "hdrezka_oauth_keepalive";
    private static final String CHANNEL_NAME = "Google Drive Sign-In";
    private static final int NOTIFICATION_ID = 8082;
    private static final long SAFETY_TIMEOUT_MS = 170_000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable safetyStopRunnable = this::stopAndCleanup;

    public static void start(Context ctx) {
        if (ctx == null) return;
        try {
            Context appCtx = ctx.getApplicationContext();
            Intent intent = new Intent(appCtx, OAuthKeepAliveService.class);
            intent.setAction(ACTION_START);
            ContextCompat.startForegroundService(appCtx, intent);
        } catch (Exception ignored) {}
    }

    public static void stop(Context ctx) {
        if (ctx == null) return;
        try {
            Context appCtx = ctx.getApplicationContext();
            appCtx.stopService(new Intent(appCtx, OAuthKeepAliveService.class));
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            stopAndCleanup();
            return START_NOT_STICKY;
        }

        Notification notification = buildNotification();
        try {
            int fgsType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
                : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType);
        } catch (Exception e) {
            stopAndCleanup();
            return START_NOT_STICKY;
        }

        mainHandler.removeCallbacks(safetyStopRunnable);
        mainHandler.postDelayed(safetyStopRunnable, SAFETY_TIMEOUT_MS);
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId) {
        stopAndCleanup();
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        stopAndCleanup();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopAndCleanup();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(safetyStopRunnable);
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
        mainHandler.removeCallbacks(safetyStopRunnable);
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
            channel.setDescription("Keeps Google Drive sign-in active while authenticating");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("HDREZKA")
            .setContentText("Google Drive authorization in progress")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }
}
