package net.lordai.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.android.gms.ads.MobileAds;
import java.util.Collections;

public final class WorkspaceActivity extends Activity {
    private WebView web;
    private NativeAds ads;
    private Uri origin;
    private AppPolicy policy;
    private VoiceSession voice;
    private GoogleLogin google;
    private WorkspaceFiles files;

    private boolean sameOrigin(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && uri.getUserInfo() == null
            && origin.getHost().equalsIgnoreCase(uri.getHost())
            && (uri.getPort() < 0 ? 443 : uri.getPort()) == (origin.getPort() < 0 ? 443 : origin.getPort());
    }

    private boolean workspace() {
        if (isFinishing() || isDestroyed() || web.getUrl() == null) return false;
        Uri url = Uri.parse(web.getUrl());
        return sameOrigin(url) && "/".equals(url.getEncodedPath());
    }

    private boolean social() {
        if (web.getUrl() == null) return false;
        Uri url = Uri.parse(web.getUrl());
        return sameOrigin(url) && "/".equals(url.getEncodedPath()) && "social".equals(url.getEncodedFragment());
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        origin = Uri.parse(getString(R.string.workspace_origin));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        policy = new AppPolicy(this);
        web = new WebView(this);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        boolean nativeAds = getResources().getBoolean(R.bool.gam_native)
            && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString()
            + (nativeAds ? " AgentPlatformAndroid/2" : " AgentPlatformAndroid/1") + " LordVoice/2");
        if (nativeAds) {
            ads = new NativeAds(this, root, this::social);
            // No JavascriptInterface, wildcard origins, cookies or application
            // secrets. Frames cannot grant themselves ad space.
            WebViewCompat.addWebMessageListener(web, "LordNativeAds",
                Collections.singleton("https://" + origin.getEncodedAuthority()),
                (view, message, source, mainFrame, reply) -> {
                    if (mainFrame && sameOrigin(source) && ads != null) ads.receive(message.getType() == WebMessageCompat.TYPE_STRING ? message.getData() : null);
                });
        } else {
            MobileAds.registerWebView(web);
        }
        files = new WorkspaceFiles(this, origin, this::workspace);
        web.setWebChromeClient(files);
        web.setDownloadListener(files);
        voice = new VoiceSession(this);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            google = new GoogleLogin(this, web, this::workspace);
            WebViewCompat.addWebMessageListener(web, "LordGoogle",
                Collections.singleton("https://" + origin.getEncodedAuthority()),
                (view, message, source, mainFrame, reply) -> {
                    if (mainFrame && sameOrigin(source) && workspace() && view == web && view.hasWindowFocus()
                        && message.getType() == WebMessageCompat.TYPE_STRING) google.message(message.getData(), reply);
                });
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) {
                WebViewCompat.addWebMessageListener(web, "LordFileSave",
                    Collections.singleton("https://" + origin.getEncodedAuthority()),
                    (view, message, source, mainFrame, reply) -> {
                        if (mainFrame && sameOrigin(source) && workspace() && !social() && view == web && view.hasWindowFocus()
                            && message.getType() == WebMessageCompat.TYPE_ARRAY_BUFFER) files.local(message.getArrayBuffer());
                    });
            }
            WebViewCompat.addWebMessageListener(web, "LordSpeech",
                Collections.singleton("https://" + origin.getEncodedAuthority()),
                (view, message, source, mainFrame, reply) -> {
                    if (mainFrame && sameOrigin(source) && workspace() && view.hasWindowFocus()
                        && message.getType() == WebMessageCompat.TYPE_STRING) voice.message(message.getData(), reply);
                });
        }
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (sameOrigin(Uri.parse(url))) policy.record(Uri.parse(url).getFragment());
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (google != null) google.cancel();
                files.cancel();
                voice.stop();
                if (ads != null) ads.clear();
            }
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (google != null) google.navigating(url);
                if (sameOrigin(Uri.parse(url))) policy.record(Uri.parse(url).getFragment());
                if (!workspace()) files.cancel();
                if (ads != null && !social()) ads.clear();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && google != null) google.cancel();
                if (request.isForMainFrame() && ads != null) ads.clear();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"https".equals(url.getScheme())) return true;
                if (!request.isForMainFrame() || sameOrigin(url)) return false;
                if (request.hasGesture()) {
                    Intent open = new Intent(Intent.ACTION_VIEW, url);
                    if (open.resolveActivity(getPackageManager()) != null) startActivity(open);
                }
                return true;
            }
        });
        // Android 15 enforces edge-to-edge at target API 35.
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, window) -> {
                Insets insets = window.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                if (ads != null) ads.keyboard(window.isVisible(WindowInsets.Type.ime()));
                return window;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                () -> { if (web.canGoBack()) web.goBack(); else finish(); });
        }
        setContentView(root);
        if (state == null || web.restoreState(state) == null) web.loadUrl(origin.toString());
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (files != null) files.result(code, result, data);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == VoiceSession.MICROPHONE && voice != null)
            voice.permission(workspace() && permissions.length == 1
                && android.Manifest.permission.RECORD_AUDIO.equals(permissions[0])
                && results.length == 1 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && policy != null) policy.offerPreferences();
    }
    @Override public void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); web.saveState(state); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); policy.refresh(); if (ads != null) ads.resume(); }
    @Override protected void onPause() { if (ads != null) ads.pause(); web.onPause(); super.onPause(); }
    @Override protected void onStop() { android.webkit.CookieManager.getInstance().flush(); voice.stop(); if (ads != null) ads.clear(); super.onStop(); }
    @Override protected void onDestroy() {
        if (ads != null) {
            ads.destroy();
            ads = null;
        }
        files.cancel();
        if (google != null) google.cancel();
        voice.close();
        policy.close();
        web.destroy();
        super.onDestroy();
    }
}
