package com.hdrezka.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "GoogleOAuth")
public class GoogleOAuthPlugin extends Plugin {
    private static final String CUSTOM_REDIRECT_URI = "com.hdrezka.app:/oauth2redirect";
    private static final String LOOPBACK_DONE_URI = "com.hdrezka.app:/oauth2redirect?done=1";
    private static final int AUTH_TIMEOUT_MS = 600_000;
    private static final long GRACE_CLOSE_MS = 5_000L;
    private static final long RESUME_CANCEL_DELAY_MS = 2_500L;
    private static final int CLIENT_SOCKET_TIMEOUT_MS = 10_000;

    private static final Object LOCK = new Object();
    private static ServerSocket activeServerSocket;
    private static long activeSessionId = 0L;
    private static PluginCall activePendingCall;
    private static GoogleOAuthPlugin activeOwner;
    private static String activePendingState;
    private static String activePendingRedirectUri;
    private static boolean activeCompleted = false;
    private static boolean activeBrowserPaused = false;

    @PluginMethod
    public void authorize(PluginCall call) {
        final String clientId = call.getString("clientId", "").trim();
        final String state = call.getString("state", "").trim();
        final String codeChallenge = call.getString("codeChallenge", "").trim();
        final String scopes = call.getString(
            "scopes",
            "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email"
        );
        final boolean useCustomScheme = Boolean.TRUE.equals(call.getBoolean("useCustomScheme", false));

        if (clientId.isEmpty() || state.isEmpty() || codeChallenge.isEmpty()) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("error", "Missing clientId, state, or codeChallenge");
            call.resolve(err);
            return;
        }

        cancelPending("Superseded by a new Google sign-in request");

        final Context appContext = getContext() != null ? getContext().getApplicationContext() : null;
        OAuthKeepAliveService.start(appContext);

        if (useCustomScheme) {
            synchronized (LOCK) {
                activeSessionId++;
                activePendingCall = call;
                activeOwner = this;
                activePendingState = state;
                activePendingRedirectUri = CUSTOM_REDIRECT_URI;
                activeCompleted = false;
                activeBrowserPaused = false;
            }
            final String authUrl = buildAuthUrl(clientId, CUSTOM_REDIRECT_URI, scopes, codeChallenge, state);
            launchAuthBrowserOnUiThread(authUrl);
            return;
        }

        // Loopback mode on 127.0.0.1:0 — works with Desktop OAuth Client ID and Chrome Custom Tabs / default browser
        Thread worker = new Thread(() -> {
            ServerSocket server = null;
            boolean graceCloseScheduled = false;
            final AtomicBoolean sessionFinished = new AtomicBoolean(false);
            long sessionId = -1L;
            try {
                server = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
                server.setSoTimeout(AUTH_TIMEOUT_MS);
                final int port = server.getLocalPort();
                final String redirectUri = "http://127.0.0.1:" + port + "/oauth/callback";

                synchronized (LOCK) {
                    activeSessionId++;
                    sessionId = activeSessionId;
                    activeServerSocket = server;
                    activePendingCall = call;
                    activeOwner = this;
                    activePendingState = state;
                    activePendingRedirectUri = redirectUri;
                    activeCompleted = false;
                    activeBrowserPaused = false;
                }

                final String authUrl = buildAuthUrl(clientId, redirectUri, scopes, codeChallenge, state);
                launchAuthBrowserOnUiThread(authUrl);

                while (true) {
                    Socket client = server.accept();
                    final ServerSocket acceptedServer = server;
                    final long acceptedSessionId = sessionId;
                    Thread clientThread = new Thread(
                        () -> handleLoopbackClient(
                            client,
                            acceptedServer,
                            acceptedSessionId,
                            sessionFinished,
                            port,
                            state,
                            redirectUri,
                            appContext
                        ),
                        "hdrezka-google-oauth-client"
                    );
                    clientThread.setDaemon(true);
                    clientThread.start();

                    if (sessionFinished.get()) {
                        graceCloseScheduled = true;
                        break;
                    }
                }
            } catch (SocketTimeoutException timeoutEx) {
                if (sessionFinished.get()) {
                    graceCloseScheduled = true;
                } else {
                    boolean isCurrent;
                    synchronized (LOCK) {
                        isCurrent = activeSessionId == sessionId;
                    }
                    if (isCurrent) {
                        resolvePendingError("Google Drive authorization timed out", appContext);
                    }
                }
            } catch (Exception ex) {
                if (sessionFinished.get()) {
                    graceCloseScheduled = true;
                } else {
                    boolean isCurrent;
                    synchronized (LOCK) {
                        isCurrent = activeSessionId == sessionId;
                    }
                    if (isCurrent) {
                        resolvePendingError(
                            ex.getMessage() != null ? ex.getMessage() : "Google OAuth failed",
                            appContext
                        );
                    }
                }
            } finally {
                if (!graceCloseScheduled && !sessionFinished.get() && server != null) {
                    try {
                        server.close();
                    } catch (Exception ignored) {}
                    boolean isCurrent;
                    synchronized (LOCK) {
                        if (activeServerSocket == server) {
                            activeServerSocket = null;
                        }
                        isCurrent = activeSessionId == sessionId;
                    }
                    if (isCurrent) {
                        OAuthKeepAliveService.stop(appContext);
                    }
                }
            }
        }, "hdrezka-google-oauth");
        worker.setDaemon(true);
        worker.start();
    }

    private void handleLoopbackClient(
        Socket client,
        ServerSocket server,
        long sessionId,
        AtomicBoolean sessionFinished,
        int port,
        String expectedState,
        String redirectUri,
        Context appContext
    ) {
        try {
            client.setSoTimeout(CLIENT_SOCKET_TIMEOUT_MS);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
            );
            String requestLine = reader.readLine();
            if (requestLine == null) {
                client.close();
                return;
            }
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                // consume headers
            }

            String[] parts = requestLine.split(" ");
            String rawPath = parts.length >= 2 ? parts[1] : "/";
            Uri reqUri = Uri.parse("http://127.0.0.1:" + port + rawPath);
            String path = reqUri.getPath();

            if ("/favicon.ico".equals(path)) {
                writeNoContentResponse(client);
                client.close();
                return;
            }

            if (!"/oauth/callback".equals(path)) {
                writeHttpResponse(client, 404, "Not Found", "<h2>Not found</h2>");
                client.close();
                return;
            }

            boolean alreadyDoneForSession;
            synchronized (LOCK) {
                alreadyDoneForSession = activeSessionId == sessionId && activeCompleted;
            }
            if (alreadyDoneForSession) {
                writeHttpResponse(
                    client,
                    200,
                    "OK",
                    buildReturnToAppHtml(
                        "#34d399",
                        "HDREZKA + Google Drive Connected!",
                        "Authorization succeeded. Returning to HDREZKA..."
                    )
                );
                client.close();
                return;
            }

            String errParam = reqUri.getQueryParameter("error");
            String code = reqUri.getQueryParameter("code");
            String returnedState = reqUri.getQueryParameter("state");

            if (errParam != null && !errParam.isEmpty()) {
                sessionFinished.set(true);
                synchronized (LOCK) {
                    if (activeSessionId == sessionId) {
                        activeCompleted = true;
                    }
                }
                writeHttpResponse(
                    client,
                    400,
                    "Bad Request",
                    buildReturnToAppHtml(
                        "#ff4d6d",
                        "Google Drive Authorization Cancelled",
                        "You can return to HDREZKA now."
                    )
                );
                client.close();
                bringAppToForeground();
                resolvePendingError(errParam, null);
                scheduleDelayedClose(server, sessionId, appContext);
                return;
            }

            if (code == null || code.isEmpty() || !expectedState.equals(returnedState)) {
                sessionFinished.set(true);
                synchronized (LOCK) {
                    if (activeSessionId == sessionId) {
                        activeCompleted = true;
                    }
                }
                writeHttpResponse(
                    client,
                    400,
                    "Bad Request",
                    buildReturnToAppHtml(
                        "#ff4d6d",
                        "Invalid OAuth Response",
                        "Please return to HDREZKA and try again."
                    )
                );
                client.close();
                bringAppToForeground();
                resolvePendingError("Authorization cancelled or state mismatch", null);
                scheduleDelayedClose(server, sessionId, appContext);
                return;
            }

            sessionFinished.set(true);
            synchronized (LOCK) {
                if (activeSessionId == sessionId) {
                    activeCompleted = true;
                }
            }
            writeHttpResponse(
                client,
                200,
                "OK",
                buildReturnToAppHtml(
                    "#34d399",
                    "HDREZKA + Google Drive Connected!",
                    "Authorization complete. Returning to HDREZKA..."
                )
            );
            client.close();
            bringAppToForeground();
            resolvePendingSuccess(code, returnedState, redirectUri);
            scheduleDelayedClose(server, sessionId, appContext);
        } catch (Exception clientEx) {
            try {
                client.close();
            } catch (Exception ignored) {}
        }
    }

    private void scheduleDelayedClose(ServerSocket server, long sessionId, Context appContext) {
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (server != null) {
                try {
                    server.close();
                } catch (Exception ignored) {}
            }
            synchronized (LOCK) {
                if (activeServerSocket == server) {
                    activeServerSocket = null;
                }
                if (activeSessionId == sessionId) {
                    OAuthKeepAliveService.stop(appContext);
                }
            }
        }, GRACE_CLOSE_MS);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"com.hdrezka.app".equals(data.getScheme()) || !"/oauth2redirect".equals(data.getPath())) {
            return;
        }
        if ("1".equals(data.getQueryParameter("done"))) {
            return;
        }

        String errParam = data.getQueryParameter("error");
        String code = data.getQueryParameter("code");
        String returnedState = data.getQueryParameter("state");

        String expectedState;
        String redirectUri;
        synchronized (LOCK) {
            if (activePendingCall == null) return;
            expectedState = activePendingState;
            redirectUri = activePendingRedirectUri != null ? activePendingRedirectUri : CUSTOM_REDIRECT_URI;
            activeCompleted = true;
        }

        Context appContext = getContext() != null ? getContext().getApplicationContext() : null;
        if (errParam != null && !errParam.isEmpty()) {
            resolvePendingError(errParam, appContext);
            return;
        }
        if (code == null || code.isEmpty() || expectedState == null || !expectedState.equals(returnedState)) {
            resolvePendingError("Authorization cancelled or state mismatch", appContext);
            return;
        }
        resolvePendingSuccess(code, returnedState, redirectUri);
        OAuthKeepAliveService.stop(appContext);
    }

    @Override
    protected void handleOnPause() {
        synchronized (LOCK) {
            if (activePendingCall != null && !activeCompleted) {
                activeBrowserPaused = true;
            }
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        final long resumedSessionId;
        synchronized (LOCK) {
            if (activePendingCall != null && !activeCompleted && activeBrowserPaused) {
                resumedSessionId = activeSessionId;
            } else {
                resumedSessionId = -1L;
            }
        }
        if (resumedSessionId != -1L) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                boolean shouldCancel;
                synchronized (LOCK) {
                    shouldCancel = activeSessionId == resumedSessionId && activePendingCall != null && !activeCompleted;
                }
                if (shouldCancel) {
                    cancelPending("Google Drive authorization cancelled");
                }
            }, RESUME_CANCEL_DELAY_MS);
        }
    }

    @Override
    protected void handleOnDestroy() {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            cancelPending("Plugin destroyed");
        } else {
            synchronized (LOCK) {
                if (activeOwner == this) {
                    activePendingCall = null;
                    activeOwner = null;
                }
            }
        }
        super.handleOnDestroy();
    }

    private String buildAuthUrl(
        String clientId,
        String redirectUri,
        String scopes,
        String codeChallenge,
        String state
    ) {
        return Uri.parse("https://accounts.google.com/o/oauth2/v2/auth")
            .buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", scopes)
            .appendQueryParameter("code_challenge", codeChallenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("access_type", "offline")
            .appendQueryParameter("prompt", "consent")
            .appendQueryParameter("state", state)
            .build()
            .toString();
    }

    private String buildReturnToAppHtml(String colorHex, String heading, String subtitle) {
        return "<div style='max-width:420px;margin:24px auto;padding:28px 22px;border-radius:20px;"
            + "background:#140E12;border:1px solid rgba(255,255,255,0.12);'>"
            + "<h2 style='margin:0 0 10px;color:" + colorHex + "'>" + heading + "</h2>"
            + "<p style='margin:0 0 22px;color:#d4d4d8;font-size:14px;line-height:1.5'>" + subtitle + "</p>"
            + "<a href='" + LOOPBACK_DONE_URI + "' style='display:inline-block;padding:12px 22px;border-radius:14px;"
            + "background:linear-gradient(135deg,#FF124F 0%,#FF333D 45%,#FF7A00 100%);"
            + "color:#fff;font-weight:700;text-decoration:none;font-size:14px'>Return to HDREZKA</a>"
            + "</div>"
            + "<meta http-equiv='refresh' content='0;url=" + LOOPBACK_DONE_URI + "'>"
            + "<script>setTimeout(function(){window.location.replace('" + LOOPBACK_DONE_URI + "');},50);</script>";
    }

    private void launchAuthBrowserOnUiThread(String authUrl) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> launchAuthBrowser(authUrl));
        } else {
            launchAuthBrowser(authUrl);
        }
    }

    private void launchAuthBrowser(String authUrl) {
        Uri uri = Uri.parse(authUrl);
        Activity activity = getActivity();
        if (activity != null) {
            try {
                CustomTabColorSchemeParams darkParams = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(Color.parseColor("#0B070A"))
                    .build();
                CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setColorScheme(CustomTabsIntent.COLOR_SCHEME_DARK)
                    .setDefaultColorSchemeParams(darkParams)
                    .setShowTitle(true)
                    .build();
                customTabsIntent.launchUrl(activity, uri);
                return;
            } catch (Exception ignored) {}
        }

        try {
            Intent browserIntent = new Intent(Intent.ACTION_VIEW, uri);
            browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
            if (activity != null) {
                activity.startActivity(browserIntent);
            } else {
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(browserIntent);
            }
        } catch (Exception ex) {
            Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
            resolvePendingError("Failed to open default browser: " + ex.getMessage(), appCtx);
        }
    }

    private void bringAppToForeground() {
        try {
            Context ctx = getContext();
            if (ctx == null) return;
            Intent backIntent = new Intent(ctx, MainActivity.class);
            backIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            );
            ctx.startActivity(backIntent);
        } catch (Exception ignored) {}
    }

    private void writeNoContentResponse(Socket client) {
        try {
            String headers = "HTTP/1.1 204 No Content\r\n"
                + "Content-Length: 0\r\n"
                + "Connection: close\r\n\r\n";
            OutputStream out = client.getOutputStream();
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.flush();
            try {
                client.shutdownOutput();
            } catch (Exception ignored) {}
        } catch (Exception ignored) {}
    }

    private void writeHttpResponse(Socket client, int status, String reason, String bodyInnerHtml) {
        try {
            String html = "<!doctype html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<title>HDREZKA</title></head>"
                + "<body style='background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:36px 16px;margin:0'>"
                + bodyInnerHtml
                + "</body></html>";
            byte[] htmlBytes = html.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: text/html; charset=utf-8\r\n"
                + "Content-Length: " + htmlBytes.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
            OutputStream out = client.getOutputStream();
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.write(htmlBytes);
            out.flush();
            try {
                client.shutdownOutput();
            } catch (Exception ignored) {}
        } catch (Exception ignored) {}
    }

    private void resolvePendingSuccess(String code, String state, String redirectUri) {
        PluginCall call;
        synchronized (LOCK) {
            call = activePendingCall;
            activePendingCall = null;
            activeOwner = null;
            activePendingState = null;
            activePendingRedirectUri = null;
            activeBrowserPaused = false;
        }
        if (call != null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("code", code);
            ret.put("state", state);
            ret.put("redirectUri", redirectUri);
            call.resolve(ret);
        }
    }

    private void resolvePendingError(String message, Context appContextToStopService) {
        PluginCall call;
        synchronized (LOCK) {
            call = activePendingCall;
            activePendingCall = null;
            activeOwner = null;
            activePendingState = null;
            activePendingRedirectUri = null;
            activeBrowserPaused = false;
        }
        if (appContextToStopService != null) {
            OAuthKeepAliveService.stop(appContextToStopService);
        }
        if (call != null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", message);
            call.resolve(ret);
        }
    }

    private void cancelPending(String reason) {
        ServerSocket toClose;
        PluginCall call;
        synchronized (LOCK) {
            toClose = activeServerSocket;
            activeServerSocket = null;
            call = activePendingCall;
            activePendingCall = null;
            activeOwner = null;
            activePendingState = null;
            activePendingRedirectUri = null;
            activeCompleted = false;
            activeBrowserPaused = false;
        }
        if (toClose != null) {
            try {
                toClose.close();
            } catch (Exception ignored) {}
        }
        Context ctx = getContext() != null ? getContext().getApplicationContext() : null;
        OAuthKeepAliveService.stop(ctx);
        if (call != null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", reason);
            call.resolve(ret);
        }
    }
}
