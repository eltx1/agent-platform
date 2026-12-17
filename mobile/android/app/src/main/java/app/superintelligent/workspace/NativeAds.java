package app.superintelligent.workspace;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.admanager.AdManagerAdRequest;
import com.google.android.gms.ads.admanager.AdManagerAdView;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** A single Social placement. All state transitions are on the UI thread. */
final class NativeAds {
    private static final Pattern UNIT = Pattern.compile("/[1-9][0-9]{0,19}(?:,[1-9][0-9]{0,19})?(?:/[A-Za-z0-9_.-]{1,100}){1,10}");
    private static final String EXAMPLE = "/21775744923/example/fixed-size-banner";
    private final Activity host;
    private final LinearLayout root;
    private final BooleanSupplier social;
    private final ConsentInformation consent;
    private final Button privacy;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::clear;
    private final float scale;
    private boolean active, destroyed, typing, checked, pendingForm, presenting, starting, started;
    private AdManagerAdView banner;
    private String unit;
    private long until, nextAttempt;

    NativeAds(Activity host, LinearLayout root, BooleanSupplier social) {
        this.host = host;
        this.root = root;
        this.social = social;
        scale = host.getResources().getDisplayMetrics().density;
        privacy = new Button(host);
        privacy.setText(Locale.getDefault().getLanguage().equals("ar") ? "خصوصية الإعلانات" : "Ad privacy");
        privacy.setVisibility(View.GONE);
        privacy.setOnClickListener(v -> showPrivacy());
        root.addView(privacy, new LinearLayout.LayoutParams(-1, -2));
        root.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> {
            if (r-l != or-ol) handler.post(this::reconcile);
        });
        consent = UserMessagingPlatform.getConsentInformation(host);
        consent.requestConsentInfoUpdate(host, new ConsentRequestParameters.Builder().build(),
            () -> {
                if (destroyed) return;
                checked = true;
                pendingForm = true;
                updatePrivacy();
                reconcile();
            },
            error -> { if (!destroyed) updatePrivacy(); });
    }

    private void updatePrivacy() {
        privacy.setVisibility(consent.getPrivacyOptionsRequirementStatus() ==
            ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED ? View.VISIBLE : View.GONE);
    }

    private void showPrivacy() {
        if (!active || presenting || privacy.getVisibility() != View.VISIBLE) return;
        remove();
        presenting = true;
        UserMessagingPlatform.showPrivacyOptionsForm(host, error -> {
            if (destroyed) return;
            presenting = false;
            updatePrivacy();
            reconcile();
        });
    }

    void receive(String message) {
        if (destroyed) return;
        try {
            if (message == null || message.length() > 512) { clear(); return; }
            JSONObject data = new JSONObject(message);
            if (data.length() != 1) { clear(); return; }
            if (Boolean.TRUE.equals(data.opt("privacy"))) { showPrivacy(); return; }
            Object raw = data.opt("unit");
            if (!(raw instanceof String) || ((String)raw).length() > 255 ||
                    !UNIT.matcher((String)raw).matches() || !social.getAsBoolean()) {
                clear(); return;
            }
            for (String part : ((String)raw).split("/")) {
                if (part.equals(".") || part.equals("..")) { clear(); return; }
            }
            boolean sample = host.getResources().getBoolean(R.bool.gam_test);
            if (!sample && ((String)raw).toLowerCase(Locale.ROOT).startsWith("/21775744923/example/")) { clear(); return; }
            String next = sample ? EXAMPLE : (String)raw;
            if (!next.equals(unit)) remove();
            unit = next;
            until = SystemClock.elapsedRealtime() + 75000;
            handler.removeCallbacks(expire);
            handler.postDelayed(expire, 75000);
            reconcile();
        } catch (JSONException malformed) { clear(); }
    }

    private boolean available() {
        return !destroyed && active && !typing && !presenting && unit != null
            && SystemClock.elapsedRealtime() < until && social.getAsBoolean()
            && root.getWidth() - root.getPaddingLeft() - root.getPaddingRight() >= Math.round(320*scale);
    }

    private void reconcile() {
        if (destroyed || !active) return;
        if (!available() || !checked) { remove(); return; }
        // Refresh UMP at launch. Don't present ad forms to ad-free members
        // or initialize the SDK until a real placement is eligible.
        if (pendingForm) {
            pendingForm = false;
            presenting = true;
            UserMessagingPlatform.loadAndShowConsentFormIfRequired(host, error -> {
                if (destroyed) return;
                presenting = false;
                checked = error == null;
                updatePrivacy();
                reconcile();
            });
            return;
        }
        if (!consent.canRequestAds()) { remove(); return; }
        if (!started) {
            if (starting) return;
            starting = true;
            new Thread(() -> MobileAds.initialize(host.getApplicationContext(), result -> handler.post(() -> {
                if (destroyed) return;
                started = true;
                reconcile();
            })), "ads-init").start();
            return;
        }
        if (banner != null || SystemClock.elapsedRealtime() < nextAttempt) return;
        AdManagerAdView ad = new AdManagerAdView(host);
        banner = ad;
        ad.setAdUnitId(unit);
        ad.setAdSizes(AdSize.BANNER);
        ad.setAdListener(new AdListener() {
            @Override public void onAdLoaded() {
                if (ad != banner) return;
                if (!available() || !consent.canRequestAds()) { remove(); return; }
                if (ad.getParent() != null) return;
                // Separate native layout row, never on top of WebView controls.
                LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-2, -2);
                p.gravity = Gravity.CENTER_HORIZONTAL;
                p.topMargin = p.bottomMargin = Math.round(8*scale);
                root.addView(ad, 1, p);
            }
            @Override public void onAdFailedToLoad(LoadAdError error) {
                if (ad != banner) return;
                nextAttempt = SystemClock.elapsedRealtime() + 60000;
                remove();
            }
        });
        ad.loadAd(new AdManagerAdRequest.Builder().build());
    }

    private void remove() {
        AdManagerAdView old = banner;
        banner = null;
        if (old != null) {
            root.removeView(old);
            old.destroy();
        }
    }
    void clear() { handler.removeCallbacks(expire); unit = null; remove(); }
    void keyboard(boolean visible) { if (typing != visible) { typing = visible; reconcile(); } }
    void resume() {
        active = true;
        if (banner != null) banner.resume();
        reconcile();
    }
    void pause() { active = false; if (banner != null) banner.pause(); }
    void destroy() { destroyed = true; handler.removeCallbacksAndMessages(null); clear(); }
}
