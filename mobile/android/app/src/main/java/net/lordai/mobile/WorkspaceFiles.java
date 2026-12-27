package net.lordai.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Process;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import javax.net.ssl.HttpsURLConnection;

/** Single-use system document picker. No shared storage permission or persistent grants. */
final class WorkspaceFiles extends WebChromeClient implements DownloadListener {
    private static final int OPEN = 6315, SAVE = 6316;
    private final Activity host;
    private final String origin;
    private final BooleanSupplier workspace;
    private ValueCallback<Uri[]> selection;
    private boolean multiple;
    private int pending;
    private volatile Export export;

    WorkspaceFiles(Activity host, Uri origin, BooleanSupplier workspace) {
        this.host = host;
        this.origin = "https://" + origin.getEncodedAuthority();
        this.workspace = workspace;
    }

    private boolean ready() {
        return pending == 0 && export == null && host.hasWindowFocus() && workspace.getAsBoolean();
    }

    @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams options) {
        int mode = options.getMode();
        if (!ready() || options.isCaptureEnabled() ||
                (mode != FileChooserParams.MODE_OPEN && mode != FileChooserParams.MODE_OPEN_MULTIPLE)) return false;
        selection = callback;
        multiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        // WebView may send extensions, empty strings, or MIME types. The web
        // form checks actual file types and sizes before any attachment is sent.
        java.util.ArrayList<String> types = new java.util.ArrayList<>();
        for (String type : options.getAcceptTypes()) {
            if (!type.matches("[a-zA-Z0-9.+*-]+/[a-zA-Z0-9.+*-]+")) { types.clear(); break; }
            types.add(type);
        }
        if (!types.isEmpty()) picker.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        launch(picker, OPEN);
        return true;
    }

    private void launch(Intent intent, int code) {
        pending = code;
        try { host.startActivityForResult(intent, code); }
        catch (RuntimeException unavailable) {
            pending = 0;
            cancel();
            notifyResult(false);
        }
    }

    private boolean allowed(Uri uri, int grant) {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null ||
                uri.getUserInfo() != null || uri.getAuthority().startsWith(host.getPackageName() + ".")) return false;
        return host.checkUriPermission(uri, Process.myPid(), Process.myUid(), grant)
            == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private Uri[] readSelection(Intent intent) {
        ClipData clip = intent.getClipData();
        int n = clip == null ? 1 : clip.getItemCount();
        if (n < 1 || n > (multiple ? 5 : 1)) return null;
        Uri[] files = new Uri[n];
        for (int i = 0; i < n; i++) {
            files[i] = clip == null ? intent.getData() : clip.getItemAt(i).getUri();
            if (!allowed(files[i], Intent.FLAG_GRANT_READ_URI_PERMISSION)) return null;
        }
        return files;
    }

    void result(int code, int status, Intent data) {
        if (pending == 0 || code != pending) return;
        pending = 0;
        if (status != Activity.RESULT_OK || data == null || !workspace.getAsBoolean()) { cancel(); return; }
        try {
            if (code == OPEN && selection != null) {
                Uri[] files = readSelection(data);
                ValueCallback<Uri[]> callback = selection;
                selection = null;
                callback.onReceiveValue(files);
                if (files == null) notifyResult(false);
            } else if (code == SAVE && export != null) {
                Export task = export;
                Uri uri = data.getData();
                if (!allowed(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) || !task.current()) {
                    cancel();
                    notifyResult(false);
                    return;
                }
                new Thread(() -> task.save(uri), "lord-file-export").start();
            }
        } catch (RuntimeException invalid) {
            cancel();
            notifyResult(false);
        }
    }

    void local(byte[] data) {
        if (!ready()) return;
        String type = DocumentPolicy.localType(data);
        if (type == null) { notifyResult(false); return; }
        String name = type.equals("image/png") ? "Lord-design.png" :
            type.equals("application/pdf") ? "Lord-pages.pdf" :
            type.equals("text/csv") ? "Lord-merged.csv" : "Lord-translated.docx";
        export = new Export(origin + "/", null, type, name, null, data);
        launch(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE);
    }

    @Override public void onDownloadStart(String url, String agent, String disposition, String mime, long length) {
        if (!ready()) return;
        String type = DocumentPolicy.mime(mime);
        String name = DocumentPolicy.name(origin, url, type);
        if (name == null || length > DocumentPolicy.LIMIT) { notifyResult(false); return; }
        String cookies = CookieManager.getInstance().getCookie(url);
        if (cookies == null || cookies.isEmpty()) { notifyResult(false); return; }
        export = new Export(url, agent, type, name, cookies, null);
        launch(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE);
    }

    void cancel() {
        // Keep the request code reserved until the original Android result
        // arrives. A navigation must not redirect the result to a new form.
        export = null;
        ValueCallback<Uri[]> old = selection;
        selection = null;
        if (old != null) old.onReceiveValue(null);
    }

    private void notifyResult(boolean success) {
        if (host.isDestroyed() || host.isFinishing()) return;
        boolean ar = Locale.getDefault().getLanguage().equals("ar");
        Toast.makeText(host, success ? (ar ? "تم حفظ الملف" : "File saved") :
            (ar ? "تعذّر فتح الملف أو حفظه. حاول مرة أخرى." : "Could not open or save the file. Try again."),
            Toast.LENGTH_SHORT).show();
    }

    private final class Export {
        final String url, agent, type, name, cookies;
        final byte[] local;
        Export(String url, String agent, String type, String name, String cookies, byte[] local) {
            this.local = local;
            this.url = url;
            this.agent = agent;
            this.type = type;
            this.name = name;
            this.cookies = cookies;
        }
        boolean current() {
            return export == this && (local != null || cookies.equals(CookieManager.getInstance().getCookie(url)));
        }
        void save(Uri uri) {
            HttpsURLConnection connection = null;
            boolean done = false;
            try {
                if (!current()) return;
                if (local != null) {
                    try (InputStream in = new java.io.ByteArrayInputStream(local);
                         OutputStream out = host.getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) return;
                        DocumentPolicy.copy(in, out, local.length, () -> export == this);
                    }
                    done = true;
                    return;
                }
                connection = (HttpsURLConnection)new URL(url).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(12000);
                connection.setReadTimeout(30000);
                connection.setRequestProperty("Accept-Encoding", "identity");
                connection.setRequestProperty("Cookie", cookies);
                if (agent != null) connection.setRequestProperty("User-Agent", agent);
                int status = connection.getResponseCode();
                long size = connection.getContentLengthLong();
                if (!DocumentPolicy.validResponse(name, type, status, connection.getContentType(),
                        connection.getHeaderField("Content-Disposition"), size) || !current()) return;
                try (InputStream in = connection.getInputStream();
                     OutputStream out = host.getContentResolver().openOutputStream(uri, "w")) {
                    if (out == null) return;
                    DocumentPolicy.copy(in, out, size, () -> export == this);
                }
                done = true;
            } catch (Exception failure) {
                // Never log authenticated URLs, headers, file content or document names.
            } finally {
                if (connection != null) connection.disconnect();
                boolean saved = done;
                host.runOnUiThread(() -> {
                    if (export == this) { export = null; notifyResult(saved); }
                });
            }
        }
    }
}
