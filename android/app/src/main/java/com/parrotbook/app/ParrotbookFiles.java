package com.parrotbook.app;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.util.Iterator;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "ParrotbookFiles")
public class ParrotbookFiles extends Plugin {
    private final ConcurrentHashMap<String, Upload> uploads = new ConcurrentHashMap<>();
    private final java.util.concurrent.ExecutorService workers = Executors.newFixedThreadPool(2);

    private File stagedFile(PluginCall call) throws IOException {
        String path = call.getString("path", "");
        if (!path.matches("parrotbook-files/[0-9a-fA-F-]{36}/[^/]+")) throw new IOException("Invalid file path");
        File cache = getContext().getCacheDir().getCanonicalFile();
        File file = new File(cache, path).getCanonicalFile();
        if (!file.getPath().equals(new File(cache, path).getPath()) || !file.isFile()) throw new IOException("File unavailable");
        return file;
    }

    @PluginMethod
    public void save(PluginCall call) {
        try {
            File file = stagedFile(call);
            String type = file.getName().endsWith(".mp4") ? "video/mp4" : "application/json";
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type).putExtra(Intent.EXTRA_TITLE, file.getName());
            startActivityForResult(call, intent, "documentCreated");
        } catch (Exception error) { call.reject("Could not open the file picker"); }
    }

    @ActivityCallback
    private void documentCreated(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        workers.execute(() -> {
            try (FileInputStream input = new FileInputStream(stagedFile(call));
                 OutputStream output = getContext().getContentResolver().openOutputStream(data.getData())) {
                if (output == null) throw new IOException("Could not open the selected file");
                byte[] buffer = new byte[64 * 1024];
                for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
            } catch (Exception error) { call.reject("Could not save the file"); return; }
            call.resolve(new JSObject().put("saved", true));
        });
    }

    private static final class Upload {
        volatile boolean cancelled;
        volatile HttpsURLConnection connection;
        void cancel() {
            cancelled = true;
            HttpsURLConnection active = connection;
            if (active != null) active.disconnect();
        }
    }

    @PluginMethod
    public void upload(PluginCall call) {
        String id = call.getString("id", "");
        Upload upload = new Upload();
        if (!id.matches("[0-9a-fA-F-]{36}") || uploads.putIfAbsent(id, upload) != null) {
            call.reject("Invalid upload ID");
            return;
        }
        workers.execute(() -> {
            try {
                File file = stagedFile(call);
                URL url = new URL(call.getString("url", ""));
                if (!url.getProtocol().equals("https") || !url.getHost().equals("parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com") ||
                    url.getUserInfo() != null || url.getRef() != null || url.getPort() != -1 || url.getQuery() == null ||
                    !url.getPath().matches("/(content/uploads|guest-shares/uploads)/[A-Za-z0-9_-]+/.+")) throw new IOException("Invalid upload URL");
                HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
                upload.connection = connection;
                if (upload.cancelled) throw new IOException("Upload cancelled");
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setRequestMethod("PUT");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(file.length());
                JSObject headers = call.getObject("headers", new JSObject());
                for (Iterator<String> names = headers.keys(); names.hasNext();) {
                    String name = names.next();
                    if (name.matches("(?i)authorization|cookie|host|content-length")) continue;
                    connection.setRequestProperty(name, headers.getString(name));
                }
                try (FileInputStream input = new FileInputStream(file); OutputStream output = connection.getOutputStream()) {
                    byte[] buffer = new byte[64 * 1024];
                    long bytes = 0;
                    long reportedAt = 0;
                    for (int count; (count = input.read(buffer)) != -1;) {
                        if (upload.cancelled) throw new IOException("Upload cancelled");
                        output.write(buffer, 0, count);
                        bytes += count;
                        long now = android.os.SystemClock.elapsedRealtime();
                        if (now - reportedAt >= 150) {
                            notifyListeners("uploadProgress", new JSObject().put("id", id).put("bytes", bytes));
                            reportedAt = now;
                        }
                    }
                }
                call.resolve(new JSObject().put("status", connection.getResponseCode()));
            } catch (Exception error) { call.reject(upload.cancelled ? "Upload cancelled" : "Upload failed"); }
            finally {
                if (upload.connection != null) upload.connection.disconnect();
                uploads.remove(id, upload);
            }
        });
    }

    @PluginMethod
    public void cancelUpload(PluginCall call) {
        Upload upload = uploads.get(call.getString("id", ""));
        if (upload != null) upload.cancel();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        for (Upload upload : uploads.values()) upload.cancel();
        workers.shutdownNow();
        super.handleOnDestroy();
    }
}
