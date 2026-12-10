package app.superintelligent.workspace;

import android.app.Activity;
import com.google.android.gms.ads.MobileAds;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public final class WorkspaceActivity extends Activity {
    private WebView web;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Uri origin = Uri.parse(getString(R.string.workspace_origin));
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " AgentPlatformAndroid/1");
        MobileAds.registerWebView(web);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"https".equals(url.getScheme())) return true;
                if (!request.isForMainFrame()) return false;
                if (origin.getEncodedAuthority().equalsIgnoreCase(url.getEncodedAuthority())) return false;
                if (request.isForMainFrame() && request.hasGesture()) {
                    Intent open = new Intent(Intent.ACTION_VIEW, url);
                    if (open.resolveActivity(getPackageManager()) != null) startActivity(open);
                }
                return true;
            }
        });
        setContentView(web);
        if (state == null || web.restoreState(state) == null) web.loadUrl(origin.toString());
    }

    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); web.saveState(state); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
}
