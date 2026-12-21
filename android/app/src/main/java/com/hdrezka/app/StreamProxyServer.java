package com.hdrezka.app;

import android.util.Base64;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class StreamProxyServer {
    private static final String BROWSER_USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";
    private static final String COLLAPS_PLAIN_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    private static final String COLLAPS_CIPHER_ALPHA = "DlChEXitLONYRkFjAsnBbymWzSHMqKPgQZpvwerofJTVdIuUcxaG";
    private static final Pattern COLLAPS_MEDIA_PATH_PATTERN =
        Pattern.compile(".*\\.(?:m3u8|ts|m4s|webm|mpd)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern HLS_URI_PATTERN = Pattern.compile("URI=\"([^\"]+)\"");
    private static final int MAX_REDIRECTS = 5;
    private static final int BUFFER_SIZE = 32 * 1024;

    private static final StreamProxyServer INSTANCE = new StreamProxyServer();

    private ServerSocket serverSocket;
    private ExecutorService executor;
    private Thread acceptThread;
    private volatile boolean running = false;
    private volatile int port = 0;

    private StreamProxyServer() {}

    public static StreamProxyServer getInstance() {
        return INSTANCE;
    }

    public synchronized String start() {
        if (running && serverSocket != null && !serverSocket.isClosed() && port > 0) {
            return "http://127.0.0.1:" + port;
        }
        try {
            serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            port = serverSocket.getLocalPort();
            running = true;
            executor = Executors.newCachedThreadPool();
            acceptThread = new Thread(this::acceptLoop, "HDRezka-StreamProxy");
            acceptThread.setDaemon(true);
            acceptThread.start();
            return "http://127.0.0.1:" + port;
        } catch (IOException e) {
            running = false;
            port = 0;
            return "";
        }
    }

    public synchronized void stop() {
        running = false;
        port = 0;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {}
            serverSocket = null;
        }
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
        acceptThread = null;
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                Socket client = serverSocket.accept();
                ExecutorService pool = executor;
                if (pool != null && !pool.isShutdown()) {
                    pool.submit(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (IOException e) {
                if (!running) break;
            }
        }
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream());
            OutputStream out = client.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                writeSimpleResponse(out, 400, "Bad Request", "Bad Request");
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];

            String rangeHeader = null;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim();
                    if ("range".equalsIgnoreCase(name)) {
                        rangeHeader = line.substring(colon + 1).trim();
                    }
                }
            }

            if ("OPTIONS".equals(method)) {
                StringBuilder headers = new StringBuilder();
                headers.append("HTTP/1.1 204 No Content\r\n");
                appendCorsHeaders(headers);
                headers.append("Content-Length: 0\r\n");
                headers.append("Connection: close\r\n\r\n");
                out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                writeSimpleResponse(out, 405, "Method Not Allowed", "Method Not Allowed");
                return;
            }

            URI reqUri = URI.create(target);
            if (!"/proxy".equals(reqUri.getPath())) {
                writeSimpleResponse(out, 404, "Not Found", "Not Found");
                return;
            }

            String targetUrl = null;
            String mirror = null;
            String collapsParam = null;
            String rawQuery = reqUri.getRawQuery();
            if (rawQuery != null) {
                for (String pair : rawQuery.split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq <= 0) continue;
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    if ("url".equals(k)) {
                        targetUrl = v;
                    } else if ("mirror".equals(k)) {
                        mirror = v;
                    } else if ("collaps".equals(k)) {
                        collapsParam = v;
                    }
                }
            }

            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
                writeSimpleResponse(out, 400, "Bad Request", "Invalid target url");
                return;
            }

            boolean isCollaps = "1".equals(collapsParam) || isCollapsCdnUrl(targetUrl);
            proxyUpstream(method, targetUrl, mirror, isCollaps, rangeHeader, out);
        } catch (Exception ignored) {
        } finally {
            try {
                client.close();
            } catch (IOException ignored) {}
        }
    }

    private void proxyUpstream(
        String method,
        String initialUrl,
        String mirror,
        boolean isCollaps,
        String rangeHeader,
        OutputStream out
    ) throws IOException {
        String currentUrl = initialUrl;
        boolean plainFallback = false;
        HttpURLConnection conn = null;

        try {
            for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
                boolean useCollapsEnc =
                    !plainFallback &&
                    (isCollaps || isCollapsCdnUrl(currentUrl)) &&
                    isCollapsEncodablePath(currentUrl);
                String requestUrl = useCollapsEnc ? encodeCollapsCdnUrl(currentUrl) : currentUrl;

                URL url = new URL(requestUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestMethod(method);
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("Accept-Encoding", "identity");
                applyCdnHeaders(conn, currentUrl, mirror);
                if (rangeHeader != null && !rangeHeader.isEmpty()) {
                    conn.setRequestProperty("Range", rangeHeader);
                }

                int status = conn.getResponseCode();
                if (status >= 400 && useCollapsEnc) {
                    conn.disconnect();
                    conn = null;
                    plainFallback = true;
                    redirect--;
                    continue;
                }
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.isEmpty() || redirect == MAX_REDIRECTS) {
                        writeSimpleResponse(out, 502, "Bad Gateway", "Too many redirects");
                        return;
                    }
                    String resolvedLocation = new URL(new URL(currentUrl), location).toString();
                    currentUrl = restoreCollapsLogicalUrl(currentUrl, resolvedLocation);
                    continue;
                }

                String contentType = conn.getContentType();
                String lowerCt = contentType != null ? contentType.toLowerCase(Locale.ROOT) : "";
                String lowerPath = new URL(currentUrl).getPath().toLowerCase(Locale.ROOT);
                boolean isHlsPlaylist =
                    lowerPath.contains(".m3u8") ||
                    currentUrl.toLowerCase(Locale.ROOT).contains(".m3u8") ||
                    lowerCt.contains("mpegurl") ||
                    lowerCt.contains("vnd.apple.mpegurl");

                InputStream upstreamStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();

                if ("GET".equals(method) && status >= 200 && status < 300 && isHlsPlaylist && upstreamStream != null) {
                    byte[] rawBytes = readAllBytes(upstreamStream);
                    String bodyText = new String(rawBytes, StandardCharsets.UTF_8);
                    String rewritten = rewriteHlsPlaylist(bodyText, currentUrl, mirror, isCollaps);
                    byte[] outBytes = rewritten.getBytes(StandardCharsets.UTF_8);

                    StringBuilder headers = new StringBuilder();
                    headers.append("HTTP/1.1 ").append(status).append(" OK\r\n");
                    appendCorsHeaders(headers);
                    headers.append("Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n");
                    headers.append("Content-Length: ").append(outBytes.length).append("\r\n");
                    headers.append("Cache-Control: no-store\r\n");
                    headers.append("Connection: close\r\n\r\n");
                    out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
                    out.write(outBytes);
                    out.flush();
                    return;
                }

                String statusMsg = conn.getResponseMessage();
                if (statusMsg == null || statusMsg.isEmpty()) statusMsg = "OK";
                StringBuilder headers = new StringBuilder();
                headers.append("HTTP/1.1 ").append(status).append(" ").append(statusMsg).append("\r\n");
                appendCorsHeaders(headers);
                if (contentType != null && !contentType.isEmpty()) {
                    headers.append("Content-Type: ").append(contentType).append("\r\n");
                } else {
                    headers.append("Content-Type: application/octet-stream\r\n");
                }
                String contentEncoding = conn.getContentEncoding();
                long contentLen = conn.getContentLengthLong();
                if ((contentEncoding == null || "identity".equalsIgnoreCase(contentEncoding)) && contentLen >= 0) {
                    headers.append("Content-Length: ").append(contentLen).append("\r\n");
                }
                String contentRange = conn.getHeaderField("Content-Range");
                if (contentRange != null && !contentRange.isEmpty()) {
                    headers.append("Content-Range: ").append(contentRange).append("\r\n");
                }
                String acceptRanges = conn.getHeaderField("Accept-Ranges");
                if (acceptRanges != null && !acceptRanges.isEmpty()) {
                    headers.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
                }
                headers.append("Connection: close\r\n\r\n");
                out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));

                if ("GET".equals(method) && upstreamStream != null) {
                    byte[] buf = new byte[BUFFER_SIZE];
                    int read;
                    while ((read = upstreamStream.read(buf)) != -1) {
                        out.write(buf, 0, read);
                    }
                }
                out.flush();
                return;
            }
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private String rewriteHlsPlaylist(String playlist, String baseUrl, String mirror, boolean isCollaps) {
        URL parsedBase;
        try {
            parsedBase = new URL(baseUrl);
        } catch (Exception e) {
            return playlist;
        }
        StringBuilder sb = new StringBuilder(playlist.length() + 512);
        String[] lines = playlist.split("\\r?\\n");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append(line);
            } else if (trimmed.startsWith("#")) {
                if (trimmed.contains("URI=\"")) {
                    Matcher m = HLS_URI_PATTERN.matcher(line);
                    StringBuffer replaced = new StringBuffer();
                    while (m.find()) {
                        String rawUri = m.group(1);
                        String proxied = toProxyUrl(resolveUrl(parsedBase, rawUri), mirror, isCollaps);
                        m.appendReplacement(replaced, Matcher.quoteReplacement("URI=\"" + proxied + "\""));
                    }
                    m.appendTail(replaced);
                    sb.append(replaced);
                } else {
                    sb.append(line);
                }
            } else {
                sb.append(toProxyUrl(resolveUrl(parsedBase, trimmed), mirror, isCollaps));
            }
            if (i < lines.length - 1) {
                sb.append("\n");
            }
        }
        return sb.toString();
    }

    private String resolveUrl(URL baseUrl, String raw) {
        if (raw == null || raw.isEmpty()) return raw;
        if (raw.startsWith("http://127.0.0.1:") || raw.startsWith("data:") || raw.startsWith("blob:")) {
            return raw;
        }
        try {
            return new URL(baseUrl, raw).toString();
        } catch (Exception e) {
            return raw;
        }
    }

    private String toProxyUrl(String targetUrl, String mirror, boolean isCollaps) {
        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            return targetUrl;
        }
        if (targetUrl.startsWith("http://127.0.0.1:" + port + "/proxy")) {
            return targetUrl;
        }
        try {
            StringBuilder sb = new StringBuilder();
            sb.append("http://127.0.0.1:").append(port).append("/proxy?url=")
                .append(URLEncoder.encode(targetUrl, "UTF-8"));
            if (mirror != null && !mirror.isEmpty()) {
                sb.append("&mirror=").append(URLEncoder.encode(mirror, "UTF-8"));
            }
            if (isCollaps || isCollapsCdnUrl(targetUrl)) {
                sb.append("&collaps=1");
            }
            return sb.toString();
        } catch (Exception e) {
            return targetUrl;
        }
    }

    private static boolean isCollapsCdnUrl(String url) {
        if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
            return false;
        }
        try {
            String host = URI.create(url).getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.ROOT);
            return "interkh.com".equals(lower) || lower.endsWith(".interkh.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isCollapsEncodablePath(String url) {
        try {
            URI u = URI.create(url);
            String path = u.getPath();
            return path != null && !path.contains("/x-en-x/") && COLLAPS_MEDIA_PATH_PATTERN.matcher(path).matches();
        } catch (Exception e) {
            return false;
        }
    }

    private static String encodeCollapsCdnUrl(String url) {
        if (!isCollapsEncodablePath(url)) return url;
        try {
            URI u = URI.create(url);
            String path = u.getRawPath();
            String rawQuery = u.getRawQuery();
            long effectiveNowMs = System.currentTimeMillis();
            if (rawQuery != null) {
                for (String pair : rawQuery.split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq > 0 && "t".equals(pair.substring(0, eq))) {
                        try {
                            long tSec = Long.parseLong(pair.substring(eq + 1));
                            if (tSec > 1_000_000_000L) {
                                long serverNowMs = (tSec - 864000L) * 1000L;
                                if (Math.abs(effectiveNowMs - serverNowMs) > 3_600_000L) {
                                    effectiveNowMs = serverNowMs;
                                }
                            }
                        } catch (NumberFormatException ignored) {}
                        break;
                    }
                }
            }
            long hourBucket = Math.round((double) effectiveNowMs / 3_600_000.0d);
            String payload = hourBucket + "/" + path + (rawQuery != null && !rawQuery.isEmpty() ? "?" + rawQuery : "");
            String b64 = Base64.encodeToString(payload.getBytes(StandardCharsets.ISO_8859_1), Base64.NO_WRAP);
            StringBuilder encoded = new StringBuilder(b64.length());
            for (int i = 0; i < b64.length(); i++) {
                char ch = b64.charAt(i);
                int idx = COLLAPS_PLAIN_ALPHA.indexOf(ch);
                encoded.append(idx >= 0 ? COLLAPS_CIPHER_ALPHA.charAt(idx) : ch);
            }
            return u.getScheme() + "://" + u.getRawAuthority() + "/x-en-x/" + encoded;
        } catch (Exception e) {
            return url;
        }
    }

    private static String restoreCollapsLogicalUrl(String logicalUrl, String resolvedLocation) {
        if (resolvedLocation == null || resolvedLocation.isEmpty()) return logicalUrl;
        if (!resolvedLocation.contains("/x-en-x/")) return resolvedLocation;
        try {
            URI orig = URI.create(logicalUrl);
            URI resp = URI.create(resolvedLocation);
            StringBuilder sb = new StringBuilder();
            sb.append(resp.getScheme()).append("://").append(resp.getRawAuthority());
            if (orig.getRawPath() != null) sb.append(orig.getRawPath());
            if (orig.getRawQuery() != null) sb.append('?').append(orig.getRawQuery());
            if (orig.getRawFragment() != null) sb.append('#').append(orig.getRawFragment());
            return sb.toString();
        } catch (Exception e) {
            return logicalUrl;
        }
    }

    private void applyCdnHeaders(HttpURLConnection conn, String targetUrl, String mirror) {
        String lower = targetUrl.toLowerCase(Locale.ROOT);
        conn.setRequestProperty("User-Agent", BROWSER_USER_AGENT);

        if (
            lower.contains("redcdn.org") ||
            lower.contains("threnet.xyz") ||
            lower.contains("kinobase.org") ||
            lower.contains("kinovod.pro") ||
            lower.contains("mvapspdmpg.com") ||
            lower.contains("tazaromikaz.link")
        ) {
            String origin = lower.contains("kinovod.pro") ? "https://kinovod.pro" : "https://kinobase.org";
            conn.setRequestProperty("Referer", origin + "/");
            conn.setRequestProperty("Origin", origin);
            return;
        }

        if (
            lower.contains("kinogram.best") ||
            lower.contains("insertunit.ws") ||
            lower.contains("delivembed.cc") ||
            lower.contains("embf.net") ||
            lower.contains("datavex.ws") ||
            lower.contains("showvid.ws") ||
            lower.contains("interkh.com")
        ) {
            String collapsOrigin =
                lower.contains("datavex.ws")
                    ? "https://api.datavex.ws"
                    : lower.contains("delivembed.cc")
                        ? "https://api.delivembed.cc"
                        : lower.contains("embf.net")
                            ? "https://api.embf.net"
                            : lower.contains("insertunit.ws")
                                ? "https://apiplayers.insertunit.ws"
                                : "https://api.kinogram.best";
            conn.setRequestProperty("Referer", collapsOrigin + "/");
            conn.setRequestProperty("Origin", collapsOrigin);
            return;
        }

        if (lower.contains("hdstudio.org")) {
            conn.setRequestProperty("Referer", "http://hdstudio.org/");
            conn.setRequestProperty("Origin", "http://hdstudio.org");
            return;
        }

        if (lower.contains("kinogo.")) {
            try {
                URI u = URI.create(targetUrl);
                String origin = u.getScheme() + "://" + u.getAuthority();
                conn.setRequestProperty("Referer", origin + "/");
                conn.setRequestProperty("Origin", origin);
            } catch (Exception e) {
                conn.setRequestProperty("Referer", "https://kinogo.film/");
            }
            return;
        }

        if (lower.contains("cinemar.cc") || lower.contains("cinemap.cc")) {
            conn.setRequestProperty("Referer", "https://cinemar.cc/");
            conn.setRequestProperty("Origin", "https://cinemar.cc");
            return;
        }

        // HDVB / Balancer-API / Content-Router CDN streams use their own origin as Referer so domain rotations never break playback
        if (
            lower.contains("/stream2/") ||
            lower.contains("sevstar933krop.com") ||
            lower.contains("/content-router/") ||
            lower.contains("/balancer-api/") ||
            lower.contains("temptcdn.com") ||
            lower.contains("kurolesya.link") ||
            lower.contains("shortener2.link")
        ) {
            try {
                URI u = URI.create(targetUrl);
                String origin = u.getScheme() + "://" + u.getAuthority();
                conn.setRequestProperty("Referer", origin + "/");
                conn.setRequestProperty("Origin", origin);
            } catch (Exception ignored) {}
            return;
        }

        if (lower.contains("shizahd.pro") || lower.contains("lordfilm.org")) {
            String origin = lower.contains("shizahd.pro") ? "https://bd.shizahd.pro" : "https://lordfilm.org";
            conn.setRequestProperty("Referer", origin + "/");
            conn.setRequestProperty("Origin", origin);
            return;
        }

        if (lower.contains("mover.uz")) {
            conn.setRequestProperty("Referer", "https://mover.uz/");
            conn.setRequestProperty("Origin", "https://mover.uz");
            return;
        }

        if (lower.contains("okcdn.ru") || lower.contains("vkuser.net")) {
            return;
        }

        if (
            lower.contains("libria.fun") ||
            lower.contains("aniliberty.top") ||
            lower.contains("anilibria.wtf") ||
            lower.contains("animetop.info") ||
            lower.contains("animevost.org")
        ) {
            return;
        }

        if (mirror != null && (mirror.startsWith("http://") || mirror.startsWith("https://"))) {
            String cleanMirror = mirror.replaceAll("/+$", "");
            conn.setRequestProperty("Referer", cleanMirror + "/");
            conn.setRequestProperty("Origin", cleanMirror);
        }
    }

    private static void appendCorsHeaders(StringBuilder headers) {
        headers.append("Access-Control-Allow-Origin: *\r\n");
        headers.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        headers.append("Access-Control-Allow-Headers: Range, Content-Type\r\n");
        headers.append("Access-Control-Allow-Private-Network: true\r\n");
        headers.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
    }

    private static void writeSimpleResponse(OutputStream out, int code, String reason, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        StringBuilder headers = new StringBuilder();
        headers.append("HTTP/1.1 ").append(code).append(" ").append(reason).append("\r\n");
        appendCorsHeaders(headers);
        headers.append("Content-Type: text/plain; charset=utf-8\r\n");
        headers.append("Content-Length: ").append(bytes.length).append("\r\n");
        headers.append("Connection: close\r\n\r\n");
        out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
        }
        if (b == -1 && bos.size() == 0) return null;
        return bos.toString("ISO-8859-1");
    }
}
