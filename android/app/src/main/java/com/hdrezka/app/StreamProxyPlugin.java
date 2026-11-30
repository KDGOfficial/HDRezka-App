package com.hdrezka.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StreamProxy")
public class StreamProxyPlugin extends Plugin {
    @Override
    public void load() {
        StreamProxyServer.getInstance().start();
    }

    @PluginMethod
    public void getBaseUrl(PluginCall call) {
        String baseUrl = StreamProxyServer.getInstance().start();
        JSObject ret = new JSObject();
        ret.put("baseUrl", baseUrl);
        call.resolve(ret);
    }
}
