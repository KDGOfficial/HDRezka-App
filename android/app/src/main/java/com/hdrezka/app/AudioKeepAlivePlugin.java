package com.hdrezka.app;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AudioKeepAlive")
public class AudioKeepAlivePlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title", "HDREZKA");
        String text = call.getString("text", "Wi-Fi Audio Bridge");
        JSObject ret = new JSObject();
        try {
            Context ctx = getContext();
            if (AudioKeepAliveService.updateNotificationInPlace(ctx, title, text)) {
                ret.put("ok", true);
                call.resolve(ret);
                return;
            }
            AudioKeepAliveService.setPendingMetadata(title, text);
            AudioKeepAliveService.isStarting = true;
            Intent intent = new Intent(ctx, AudioKeepAliveService.class);
            intent.setAction(AudioKeepAliveService.ACTION_START);
            intent.putExtra(AudioKeepAliveService.EXTRA_TITLE, title);
            intent.putExtra(AudioKeepAliveService.EXTRA_TEXT, text);
            ContextCompat.startForegroundService(ctx, intent);
            ret.put("ok", true);
        } catch (Exception e) {
            AudioKeepAliveService.isStarting = false;
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "start_failed");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void update(PluginCall call) {
        JSObject ret = new JSObject();
        String title = call.getString("title", "HDREZKA");
        String text = call.getString("text", "Wi-Fi Audio Bridge");
        try {
            boolean updated = AudioKeepAliveService.updateNotificationInPlace(getContext(), title, text);
            ret.put("ok", updated);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "update_failed");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            AudioKeepAliveService.isStarting = false;
            Context ctx = getContext();
            ctx.stopService(new Intent(ctx, AudioKeepAliveService.class));
            ret.put("ok", true);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "stop_failed");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void isActive(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", AudioKeepAliveService.isRunning);
        call.resolve(ret);
    }
}
