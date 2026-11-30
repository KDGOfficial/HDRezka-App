package com.hdrezka.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AudioKeepAlivePlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onDestroy() {
        if (isFinishing() && !isChangingConfigurations()) {
            try {
                stopService(new Intent(this, AudioKeepAliveService.class));
            } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
