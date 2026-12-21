package net.lordai.mobile;

import android.app.Activity;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.webkit.JavaScriptReplyProxy;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

final class GoogleLogin {
    private final GoogleLoginPolicy policy = new GoogleLoginPolicy();
    private final Activity host;
    private final WebView web;
    private final BooleanSupplier workspace;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private CancellationSignal signal;
    private Runnable timeout;

    GoogleLogin(Activity host, WebView web, BooleanSupplier workspace) {
        this.host = host;
        this.web = web;
        this.workspace = workspace;
    }

    void navigating(String url) {
        if (policy.moved(url)) cancel();
    }

    void cancel() {
        policy.reset();
        if (timeout != null) ui.removeCallbacks(timeout);
        timeout = null;
        CancellationSignal previous = signal;
        signal = null;
        if (previous != null) previous.cancel();
    }

    private void clear() {
        cancel();
        try {
            CredentialManager.create(host).clearCredentialStateAsync(new ClearCredentialStateRequest(),
                null, ui::post, new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override public void onResult(Void ignored) {}
                    @Override public void onError(ClearCredentialException ignored) {}
                });
        } catch (RuntimeException ignored) { /* Logout already ended the application session. */ }
    }

    void message(String raw, JavaScriptReplyProxy reply) {
        if (raw == null || raw.length() > 512) return;
        final String client, nonce;
        try {
            JSONObject request = new JSONObject(raw);
            if (request.length() == 1 && "clear".equals(request.opt("action"))) { clear(); return; }
            if (request.length() != 2) return;
            client = (String)request.get("clientId");
            nonce = (String)request.get("nonce");
        } catch (Exception ignored) { return; }
        if (!GoogleLoginPolicy.accepts(client, nonce)) return;
        Object turn = policy.begin(web.getUrl());
        if (turn == null) { post(reply, nonce, null, "unavailable"); return; }
        signal = new CancellationSignal();
        timeout = () -> {
            if (!policy.current(turn)) return;
            cancel();
            post(reply, nonce, null, "cancelled");
        };
        ui.postDelayed(timeout, 120000);
        try {
            GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(client)
                .setNonce(nonce).build();
            GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
            CredentialManager.create(host).getCredentialAsync(host, request, signal, ui::post,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse response) {
                        String jwt = null;
                        try {
                            Credential credential = response.getCredential();
                            if (credential instanceof CustomCredential &&
                                GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                jwt = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                            }
                        } catch (Exception ignored) { /* Never log credential data. */ }
                        finish(turn, reply, nonce, jwt, "unavailable");
                    }
                    @Override public void onError(GetCredentialException error) {
                        finish(turn, reply, nonce, null,
                            error instanceof GetCredentialCancellationException ? "cancelled" : "unavailable");
                    }
                });
        } catch (RuntimeException ignored) { finish(turn, reply, nonce, null, "unavailable"); }
    }

    private void finish(Object turn, JavaScriptReplyProxy reply, String nonce, String jwt, String error) {
        if (!policy.current(turn)) return;
        if (!workspace.getAsBoolean() || !policy.finish(turn, web.getUrl())) { cancel(); return; }
        if (timeout != null) ui.removeCallbacks(timeout);
        timeout = null;
        signal = null;
        post(reply, nonce, jwt, error);
    }

    private void post(JavaScriptReplyProxy reply, String nonce, String jwt, String error) {
        if (!workspace.getAsBoolean()) return;
        try {
            JSONObject data = new JSONObject().put("nonce", nonce);
            if (GoogleLoginPolicy.formed(jwt)) data.put("credential", jwt);
            else data.put("error", error);
            reply.postMessage(data.toString());
        } catch (Exception ignored) { /* The requesting frame was discarded. */ }
    }
}
