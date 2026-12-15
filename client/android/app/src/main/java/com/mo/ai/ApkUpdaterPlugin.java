package com.mo.ai;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads the new APK from this project's GitHub release and hands it to the system installer. */
@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {
    private static final String ALLOWED_PREFIX = "https://github.com/subaruflugle/mo-ai/releases/download/";

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "updates");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, "update.apk");
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        JSObject res = new JSObject();
        try {
            android.content.pm.PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            res.put("name", info.versionName);
            res.put("code", (int) info.getLongVersionCode());
        } catch (Exception e) {
            res.put("name", "0");
            res.put("code", 0);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null || !url.startsWith(ALLOWED_PREFIX)) {
            call.reject("رابط التحديث غير مسموح.", "BAD_URL");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                if (conn.getResponseCode() != 200) {
                    call.reject("فشل التحميل (" + conn.getResponseCode() + ").", "HTTP");
                    return;
                }
                long total = conn.getContentLengthLong();
                File out = apkFile();
                long received = 0;
                int lastPercent = -1;
                try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        received += n;
                        int percent = total > 0 ? (int) (received * 100 / total) : -1;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject ev = new JSObject();
                            ev.put("percent", percent);
                            ev.put("received", received);
                            ev.put("total", total);
                            notifyListeners("progress", ev);
                        }
                    }
                }
                if (total > 0 && received != total) {
                    call.reject("التحميل لم يكتمل.", "INCOMPLETE");
                    return;
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("تعذّر التحميل. تحقّق من الإنترنت.", "NETWORK");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        Context ctx = getContext();
        File file = apkFile();
        if (!file.exists()) {
            call.reject("ملف التحديث غير موجود.", "NO_FILE");
            return;
        }
        if (!ctx.getPackageManager().canRequestPackageInstalls()) {
            // The user must allow this app to install packages once, then come back and tap again.
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(settings);
            call.reject("اسمح للتطبيق بتثبيت التحديثات ثم ارجع واضغط تثبيت.", "NEEDS_PERMISSION");
            return;
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
        call.resolve();
    }
}
