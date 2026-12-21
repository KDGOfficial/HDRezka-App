package com.hdrezka.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AudioKeepAlivePlugin.class);
        registerPlugin(StreamProxyPlugin.class);
        registerPlugin(GoogleOAuthPlugin.class);
        registerPlugin(LocalBackupPlugin.class);
        super.onCreate(savedInstanceState);
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebSettings settings = getBridge().getWebView().getSettings();
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        if (isFinishing() && !isChangingConfigurations()) {
            try {
                stopService(new Intent(this, AudioKeepAliveService.class));
            } catch (Exception ignored) {}
            try {
                OAuthKeepAliveService.stop(this);
            } catch (Exception ignored) {}
            try {
                StreamProxyServer.getInstance().stop();
            } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
