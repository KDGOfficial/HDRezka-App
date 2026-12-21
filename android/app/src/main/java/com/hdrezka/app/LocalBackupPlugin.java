package com.hdrezka.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LocalBackup")
public class LocalBackupPlugin extends Plugin {
    private static final String BACKUP_FILENAME = "hdrezka-backup.json";
    private static final String PUBLIC_SUBDIR = "HDREZKA";
    private static final String PUBLIC_DISPLAY_PATH = "Documents/HDREZKA/hdrezka-backup.json";
    private static final String PREFS_NAME = "hdrezka_local_backup";
    private static final String KEY_SAF_URI = "saf_backup_uri";
    private static final String KEY_MEDIASTORE_URI = "mediastore_backup_uri";
    private static final int MAX_BACKUP_BYTES = 16 * 1024 * 1024;

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        ioExecutor.shutdown();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void writeBackup(PluginCall call) {
        final String privateJson = call.getString("privateJson", "");
        final String publicJson = call.getString("publicJson", "");
        final Context ctx = getContext();
        if (ctx == null) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("error", "Context unavailable");
            call.resolve(err);
            return;
        }

        ioExecutor.execute(() -> {
            boolean privateSaved = false;
            boolean publicSaved = false;
            long now = System.currentTimeMillis();

            if (privateJson != null && !privateJson.isEmpty()) {
                privateSaved = writePrivateBackup(ctx, privateJson);
            }
            if (publicJson != null && !publicJson.isEmpty()) {
                publicSaved = writePublicBackup(ctx, publicJson);
            }

            JSObject res = new JSObject();
            res.put("ok", privateSaved || publicSaved);
            res.put("privateSaved", privateSaved);
            res.put("publicSaved", publicSaved);
            res.put("publicPath", PUBLIC_DISPLAY_PATH);
            res.put("updatedAt", now);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void readBackup(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            JSObject err = new JSObject();
            err.put("ok", false);
            call.resolve(err);
            return;
        }

        ioExecutor.execute(() -> {
            String privateJson = readPrivateBackup(ctx);
            String publicJson = readPublicBackup(ctx);

            JSObject res = new JSObject();
            res.put("ok", true);
            if (privateJson != null) res.put("privateJson", privateJson);
            if (publicJson != null) res.put("publicJson", publicJson);
            res.put("publicPath", PUBLIC_DISPLAY_PATH);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getBackupInfo(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            JSObject res = new JSObject();
            res.put("supported", false);
            res.put("publicPath", PUBLIC_DISPLAY_PATH);
            call.resolve(res);
            return;
        }

        ioExecutor.execute(() -> {
            File privFile = new File(ctx.getFilesDir(), BACKUP_FILENAME);
            boolean privateExists = privFile.exists() && privFile.length() > 0;
            long privateUpdatedAt = privateExists ? privFile.lastModified() : 0L;

            boolean publicExists = hasReadablePublicBackup(ctx);

            JSObject res = new JSObject();
            res.put("supported", true);
            res.put("publicPath", PUBLIC_DISPLAY_PATH);
            res.put("privateExists", privateExists);
            res.put("publicExists", publicExists);
            if (privateUpdatedAt > 0L) res.put("privateUpdatedAt", privateUpdatedAt);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void pickBackupFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "text/plain", "*/*" });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Uri initialUri = Uri.parse(
                    "content://com.android.externalstorage.documents/document/primary:Documents%2F" + PUBLIC_SUBDIR
                );
                intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, initialUri);
            } catch (Exception ignored) {}
        }
        startActivityForResult(call, intent, "onPickBackupResult");
    }

    @ActivityCallback
    private void onPickBackupResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("cancelled", true);
            call.resolve(res);
            return;
        }

        final Uri uri = result.getData().getData();
        final Context ctx = getContext();
        if (uri == null || ctx == null) {
            JSObject res = new JSObject();
            res.put("ok", false);
            call.resolve(res);
            return;
        }

        try {
            int flags = result.getData().getFlags()
                & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (flags != 0) {
                try {
                    ctx.getContentResolver().takePersistableUriPermission(uri, flags);
                    saveSafUri(ctx, uri.toString());
                } catch (SecurityException se) {
                    if ((flags & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0) {
                        ctx.getContentResolver().takePersistableUriPermission(
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        );
                        saveSafUri(ctx, uri.toString());
                    }
                }
            }
        } catch (Exception ignored) {}

        ioExecutor.execute(() -> {
            String content = readFromUri(ctx, uri);
            JSObject res = new JSObject();
            if (content != null && !content.isEmpty()) {
                res.put("ok", true);
                res.put("content", content);
                res.put("uri", uri.toString());
            } else {
                res.put("ok", false);
                res.put("error", "Failed to read selected backup file");
            }
            call.resolve(res);
        });
    }

    private boolean writePrivateBackup(Context ctx, String json) {
        File dir = ctx.getFilesDir();
        File target = new File(dir, BACKUP_FILENAME);
        File tmp = new File(dir, BACKUP_FILENAME + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(json.getBytes(StandardCharsets.UTF_8));
            fos.flush();
            try {
                fos.getFD().sync();
            } catch (Exception ignored) {}
        } catch (Exception e) {
            try {
                if (tmp.exists()) tmp.delete();
            } catch (Exception ignored) {}
            return false;
        }
        if (target.exists() && !target.delete()) {
            // Fall back to direct overwrite if rename cannot replace
        }
        if (tmp.renameTo(target)) {
            return true;
        }
        try (FileOutputStream fos = new FileOutputStream(target)) {
            fos.write(json.getBytes(StandardCharsets.UTF_8));
            fos.flush();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            try {
                if (tmp.exists()) tmp.delete();
            } catch (Exception ignored) {}
        }
    }

    private String readPrivateBackup(Context ctx) {
        File file = new File(ctx.getFilesDir(), BACKUP_FILENAME);
        if (!file.exists() || file.length() <= 0 || file.length() > MAX_BACKUP_BYTES) {
            return null;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            return readStreamToString(fis);
        } catch (Exception e) {
            return null;
        }
    }

    private boolean writePublicBackup(Context ctx, String json) {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);

        // 1. Update persisted SAF URI if user previously granted access (avoid creating a MediaStore duplicate)
        String safUriStr = getSafUri(ctx);
        if (safUriStr != null && !safUriStr.isEmpty()) {
            try (OutputStream os = ctx.getContentResolver().openOutputStream(Uri.parse(safUriStr), "wt")) {
                if (os != null) {
                    os.write(bytes);
                    os.flush();
                    return true;
                }
            } catch (Exception ignored) {}
        }

        // 2. Write to Documents/HDREZKA/hdrezka-backup.json
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver cr = ctx.getContentResolver();
            String savedMsUri = getMediaStoreUri(ctx);
            if (savedMsUri != null && !savedMsUri.isEmpty()) {
                try (OutputStream os = cr.openOutputStream(Uri.parse(savedMsUri), "wt")) {
                    if (os != null) {
                        os.write(bytes);
                        os.flush();
                        return true;
                    }
                } catch (Exception ignored) {}
            }
            Uri existing = findMediaStoreBackupUri(cr);
            if (existing != null) {
                try (OutputStream os = cr.openOutputStream(existing, "wt")) {
                    if (os != null) {
                        os.write(bytes);
                        os.flush();
                        saveMediaStoreUri(ctx, existing.toString());
                        return true;
                    }
                } catch (Exception ignored) {}
            }
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, BACKUP_FILENAME);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                values.put(
                    MediaStore.MediaColumns.RELATIVE_PATH,
                    Environment.DIRECTORY_DOCUMENTS + "/" + PUBLIC_SUBDIR
                );
                Uri inserted = cr.insert(MediaStore.Files.getContentUri("external"), values);
                if (inserted != null) {
                    try (OutputStream os = cr.openOutputStream(inserted, "wt")) {
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                            saveMediaStoreUri(ctx, inserted.toString());
                            return true;
                        }
                    }
                }
            } catch (Exception ignored) {}
            return false;
        } else {
            try {
                File docs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
                File dir = new File(docs, PUBLIC_SUBDIR);
                if (!dir.exists()) dir.mkdirs();
                File target = new File(dir, BACKUP_FILENAME);
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(bytes);
                    fos.flush();
                    return true;
                }
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    private String readPublicBackup(Context ctx) {
        // 1. Try persisted SAF URI first
        String safUriStr = getSafUri(ctx);
        if (safUriStr != null && !safUriStr.isEmpty()) {
            String fromSaf = readFromUri(ctx, Uri.parse(safUriStr));
            if (fromSaf != null && !fromSaf.isEmpty()) return fromSaf;
        }

        // 2. Try MediaStore (API 29+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            String savedMsUri = getMediaStoreUri(ctx);
            if (savedMsUri != null && !savedMsUri.isEmpty()) {
                String fromSavedMs = readFromUri(ctx, Uri.parse(savedMsUri));
                if (fromSavedMs != null && !fromSavedMs.isEmpty()) return fromSavedMs;
            }
            Uri uri = findMediaStoreBackupUri(ctx.getContentResolver());
            if (uri != null) {
                String fromMediaStore = readFromUri(ctx, uri);
                if (fromMediaStore != null && !fromMediaStore.isEmpty()) return fromMediaStore;
            }
        }

        // 3. Fallback direct File read (API 24-28 or devices permitting direct Documents access)
        try {
            File docs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
            File target = new File(new File(docs, PUBLIC_SUBDIR), BACKUP_FILENAME);
            if (target.exists() && target.canRead() && target.length() > 0 && target.length() <= MAX_BACKUP_BYTES) {
                try (FileInputStream fis = new FileInputStream(target)) {
                    return readStreamToString(fis);
                }
            }
        } catch (Exception ignored) {}

        return null;
    }

    private boolean hasReadablePublicBackup(Context ctx) {
        String safUriStr = getSafUri(ctx);
        if (safUriStr != null && !safUriStr.isEmpty()) {
            try (InputStream is = ctx.getContentResolver().openInputStream(Uri.parse(safUriStr))) {
                if (is != null) return true;
            } catch (Exception ignored) {}
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            String savedMsUri = getMediaStoreUri(ctx);
            if (savedMsUri != null && !savedMsUri.isEmpty()) {
                try (InputStream is = ctx.getContentResolver().openInputStream(Uri.parse(savedMsUri))) {
                    if (is != null) return true;
                } catch (Exception ignored) {}
            }
            if (findMediaStoreBackupUri(ctx.getContentResolver()) != null) return true;
        }
        try {
            File docs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
            File target = new File(new File(docs, PUBLIC_SUBDIR), BACKUP_FILENAME);
            if (target.exists() && target.length() > 0) return true;
        } catch (Exception ignored) {}
        return false;
    }

    private Uri findMediaStoreBackupUri(ContentResolver cr) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null;
        Uri collection = MediaStore.Files.getContentUri("external");
        String[] projection = new String[] { MediaStore.MediaColumns._ID };
        String selection = "(" + MediaStore.MediaColumns.DISPLAY_NAME + "=? OR "
            + MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?) AND "
            + MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?";
        String[] args = new String[] {
            BACKUP_FILENAME,
            "hdrezka-backup (%).json",
            Environment.DIRECTORY_DOCUMENTS + "/" + PUBLIC_SUBDIR + "%"
        };
        try (Cursor cursor = cr.query(
            collection,
            projection,
            selection,
            args,
            MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                long id = cursor.getLong(0);
                return ContentUris.withAppendedId(collection, id);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String readFromUri(Context ctx, Uri uri) {
        try (InputStream is = ctx.getContentResolver().openInputStream(uri)) {
            if (is == null) return null;
            return readStreamToString(is);
        } catch (Exception e) {
            return null;
        }
    }

    private String readStreamToString(InputStream is) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > MAX_BACKUP_BYTES) return null;
            baos.write(buf, 0, n);
        }
        return baos.toString(StandardCharsets.UTF_8.name());
    }

    private void saveSafUri(Context ctx, String uri) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_SAF_URI, uri).apply();
        } catch (Exception ignored) {}
    }

    private String getSafUri(Context ctx) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getString(KEY_SAF_URI, null);
        } catch (Exception ignored) {
            return null;
        }
    }

    private void saveMediaStoreUri(Context ctx, String uri) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_MEDIASTORE_URI, uri).apply();
        } catch (Exception ignored) {}
    }

    private String getMediaStoreUri(Context ctx) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getString(KEY_MEDIASTORE_URI, null);
        } catch (Exception ignored) {
            return null;
        }
    }
}
