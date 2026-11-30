package com.hdrezka.app;

import android.content.Intent;
import android.net.Uri;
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

@CapacitorPlugin(name = "GoogleOAuth")
public class GoogleOAuthPlugin extends Plugin {
    private static final String CUSTOM_REDIRECT_URI = "com.hdrezka.app:/oauth2redirect";
    private static final int AUTH_TIMEOUT_MS = 180_000;

    private final Object lock = new Object();
    private PluginCall pendingCall;
    private String pendingState;
    private String pendingRedirectUri;
    private ServerSocket activeServerSocket;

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

        if (useCustomScheme) {
            synchronized (lock) {
                pendingCall = call;
                pendingState = state;
                pendingRedirectUri = CUSTOM_REDIRECT_URI;
            }
            launchDefaultBrowser(buildAuthUrl(clientId, CUSTOM_REDIRECT_URI, scopes, codeChallenge, state));
            return;
        }

        // Loopback mode on 127.0.0.1:0 — works with Desktop OAuth Client ID and any Android default browser
        Thread worker = new Thread(() -> {
            ServerSocket server = null;
            try {
                server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
                server.setSoTimeout(AUTH_TIMEOUT_MS);
                final int port = server.getLocalPort();
                final String redirectUri = "http://127.0.0.1:" + port + "/oauth/callback";

                synchronized (lock) {
                    activeServerSocket = server;
                    pendingCall = call;
                    pendingState = state;
                    pendingRedirectUri = redirectUri;
                }

                final String authUrl = buildAuthUrl(clientId, redirectUri, scopes, codeChallenge, state);
                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> launchDefaultBrowser(authUrl));
                } else {
                    launchDefaultBrowser(authUrl);
                }

                while (true) {
                    Socket client = server.accept();
                    try {
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
                        );
                        String requestLine = reader.readLine();
                        if (requestLine == null) {
                            client.close();
                            continue;
                        }
                        String line;
                        while ((line = reader.readLine()) != null && !line.isEmpty()) {
                            // consume headers
                        }

                        String[] parts = requestLine.split(" ");
                        String rawPath = parts.length >= 2 ? parts[1] : "/";
                        Uri reqUri = Uri.parse("http://127.0.0.1:" + port + rawPath);
                        if (!"/oauth/callback".equals(reqUri.getPath())) {
                            writeHttpResponse(client, 404, "Not Found", "<h2>Not found</h2>");
                            client.close();
                            continue;
                        }

                        String errParam = reqUri.getQueryParameter("error");
                        String code = reqUri.getQueryParameter("code");
                        String returnedState = reqUri.getQueryParameter("state");

                        if (errParam != null && !errParam.isEmpty()) {
                            writeHttpResponse(
                                client,
                                400,
                                "Bad Request",
                                "<h2 style='color:#ff4d6d'>Google Drive Authorization Cancelled</h2><p>You can close this tab and return to HDREZKA.</p>"
                            );
                            client.close();
                            bringAppToForeground();
                            resolvePendingError(errParam);
                            break;
                        }

                        if (code == null || code.isEmpty() || !state.equals(returnedState)) {
                            writeHttpResponse(
                                client,
                                400,
                                "Bad Request",
                                "<h2 style='color:#ff4d6d'>Invalid OAuth Response</h2><p>Please close this tab and try again.</p>"
                            );
                            client.close();
                            bringAppToForeground();
                            resolvePendingError("Authorization cancelled or state mismatch");
                            break;
                        }

                        writeHttpResponse(
                            client,
                            200,
                            "OK",
                            "<h2 style='color:#34d399'>HDREZKA + Google Drive Connected!</h2><p>You can close this tab and return to HDREZKA.</p>"
                        );
                        client.close();
                        bringAppToForeground();
                        resolvePendingSuccess(code, returnedState, redirectUri);
                        break;
                    } catch (Exception clientEx) {
                        try {
                            client.close();
                        } catch (Exception ignored) {}
                    }
                }
            } catch (SocketTimeoutException timeoutEx) {
                resolvePendingError("Google Drive authorization timed out");
            } catch (Exception ex) {
                resolvePendingError(ex.getMessage() != null ? ex.getMessage() : "Google OAuth failed");
            } finally {
                if (server != null) {
                    try {
                        server.close();
                    } catch (Exception ignored) {}
                }
                synchronized (lock) {
                    if (activeServerSocket == server) {
                        activeServerSocket = null;
                    }
                }
            }
        }, "hdrezka-google-oauth");
        worker.setDaemon(true);
        worker.start();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"com.hdrezka.app".equals(data.getScheme()) || !"/oauth2redirect".equals(data.getPath())) {
            return;
        }
        String errParam = data.getQueryParameter("error");
        String code = data.getQueryParameter("code");
        String returnedState = data.getQueryParameter("state");

        String expectedState;
        String redirectUri;
        synchronized (lock) {
            if (pendingCall == null) return;
            expectedState = pendingState;
            redirectUri = pendingRedirectUri != null ? pendingRedirectUri : CUSTOM_REDIRECT_URI;
        }

        if (errParam != null && !errParam.isEmpty()) {
            resolvePendingError(errParam);
            return;
        }
        if (code == null || code.isEmpty() || expectedState == null || !expectedState.equals(returnedState)) {
            resolvePendingError("Authorization cancelled or state mismatch");
            return;
        }
        resolvePendingSuccess(code, returnedState, redirectUri);
    }

    @Override
    protected void handleOnDestroy() {
        cancelPending("Plugin destroyed");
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

    private void launchDefaultBrowser(String authUrl) {
        try {
            Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
            browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
            if (getActivity() != null) {
                getActivity().startActivity(browserIntent);
            } else {
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(browserIntent);
            }
        } catch (Exception ex) {
            resolvePendingError("Failed to open default browser: " + ex.getMessage());
        }
    }

    private void bringAppToForeground() {
        try {
            Intent backIntent = new Intent(getContext(), MainActivity.class);
            backIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            );
            getContext().startActivity(backIntent);
        } catch (Exception ignored) {}
    }

    private void writeHttpResponse(Socket client, int status, String reason, String bodyInnerHtml) {
        try {
            String html = "<!doctype html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<title>HDREZKA</title></head>"
                + "<body style='background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px 20px'>"
                + bodyInnerHtml
                + "</body></html>";
            byte[] htmlBytes = html.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: text/html; charset=utf-8\r\n"
                + "Content-Length: " + htmlBytes.length + "\r\n"
                + "Connection: close\r\n\r\n";
            OutputStream out = client.getOutputStream();
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.write(htmlBytes);
            out.flush();
        } catch (Exception ignored) {}
    }

    private void resolvePendingSuccess(String code, String state, String redirectUri) {
        PluginCall call;
        synchronized (lock) {
            call = pendingCall;
            pendingCall = null;
            pendingState = null;
            pendingRedirectUri = null;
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

    private void resolvePendingError(String message) {
        PluginCall call;
        synchronized (lock) {
            call = pendingCall;
            pendingCall = null;
            pendingState = null;
            pendingRedirectUri = null;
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
        synchronized (lock) {
            toClose = activeServerSocket;
            activeServerSocket = null;
            call = pendingCall;
            pendingCall = null;
            pendingState = null;
            pendingRedirectUri = null;
        }
        if (toClose != null) {
            try {
                toClose.close();
            } catch (Exception ignored) {}
        }
        if (call != null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", reason);
            call.resolve(ret);
        }
    }
}
