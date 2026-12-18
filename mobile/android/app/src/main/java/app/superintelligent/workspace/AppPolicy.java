package app.superintelligent.workspace;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.google.firebase.FirebaseApp;
import com.google.firebase.analytics.FirebaseAnalytics;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** The device grant and the administrator switch must both be on. */
final class AppPolicy {
    static final String CHANNEL = "lord_updates";
    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean pending, closed;
    private String screen, logged;

    AppPolicy(Activity activity) {
        this.activity = activity;
        activity.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Lord AI", NotificationManager.IMPORTANCE_DEFAULT));
    }

    static SharedPreferences settings(Context c) {
        return c.getSharedPreferences("app_policy", Context.MODE_PRIVATE);
    }
    static boolean available(Context c) {
        return !FirebaseApp.getApps(c).isEmpty();
    }
    static boolean permitted(Context c, String flag) {
        SharedPreferences p=settings(c);
        return p.getBoolean("admin_"+flag,false) && p.getBoolean(flag,false);
    }
    static boolean alerts(Context c) {
        return permitted(c,"notifications") && c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static void apply(Context c) {
        if (!available(c)) return;
        SharedPreferences p=settings(c);
        boolean analytics=permitted(c,"analytics"), notify=alerts(c);
        FirebaseAnalytics fa=FirebaseAnalytics.getInstance(c);
        fa.setAnalyticsCollectionEnabled(analytics);
        if (!analytics && p.getBoolean("measuring",false)) fa.resetAnalyticsData();
        FirebaseMessaging fcm=FirebaseMessaging.getInstance();
        fcm.setAutoInitEnabled(notify);
        if (notify) {
            // Firebase handles registration refresh. Do not store the token or send it to the WebView.
            p.edit().putBoolean("registered",true).apply();
            fcm.getToken();
        } else if (p.getBoolean("registered",false)) {
            fcm.deleteToken().addOnSuccessListener(ignored->{
                if (alerts(c)) fcm.getToken();
                else p.edit().putBoolean("registered",false).apply();
            });
        }
        p.edit().putBoolean("measuring",analytics).apply();
    }

    void refresh() {
        if (closed || pending || !available(activity)) return;
        apply(activity.getApplicationContext());
        pending=true;
        new Thread(()->{
            HttpsURLConnection conn=null;
            try {
                conn=(HttpsURLConnection)new URL("https://lordai.net/api/mobile/android").openConnection();
                conn.setConnectTimeout(5000);conn.setReadTimeout(5000);
                conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
                int status=conn.getResponseCode();
                if (status!=200 || conn.getContentType()==null ||
                    !conn.getContentType().startsWith("application/json")) return;
                ByteArrayOutputStream buf=new ByteArrayOutputStream();
                try (InputStream in=conn.getInputStream()) {
                    byte[] packet=new byte[512]; int n;
                    while ((n=in.read(packet))!=-1) {
                        if (buf.size()+n>2048) return;
                        buf.write(packet,0,n);
                    }
                }
                JSONObject json=new JSONObject(new String(buf.toByteArray(),StandardCharsets.UTF_8));
                if (!(json.opt("analytics") instanceof Boolean) || !(json.opt("screens") instanceof Boolean)
                    || !(json.opt("notifications") instanceof Boolean) || !(json.opt("version") instanceof Number)) return;
                long version=json.getLong("version");
                if(version<0) return;
                boolean a=json.getBoolean("analytics"),s=json.getBoolean("screens"),n=json.getBoolean("notifications");
                main.post(()->update(version,a,s,n));
            } catch (Exception unavailable) {
                // Keep the last verified decision. A transport error never grants permission.
            } finally {
                if (conn!=null) conn.disconnect();
                main.post(()->pending=false);
            }
        },"lord-policy").start();
    }

    private void update(long version, boolean a, boolean s, boolean n) {
        if (closed || activity.isFinishing()) return;
        SharedPreferences p=settings(activity);
        if (version<p.getLong("revision",-1)) return;
        p.edit().putLong("revision",version).putBoolean("admin_analytics",a)
            .putBoolean("admin_screens",s && a).putBoolean("admin_notifications",n).apply();
        apply(activity.getApplicationContext());
        offerPreferences();
        record(screen);
    }

    void offerPreferences() {
        if (closed || activity.isFinishing() || !activity.hasWindowFocus() || !available(activity)) return;
        SharedPreferences p=settings(activity);
        if (!p.getBoolean("chosen",false) &&
            (p.getBoolean("admin_analytics",false)||p.getBoolean("admin_notifications",false))) {
            // Treat a back gesture as a dismissal. Only Save grants either permission.
            p.edit().putBoolean("chosen",true).apply();
            activity.startActivity(new Intent(activity,PreferencesActivity.class));
        }
    }

    void record(String fragment) {
        // No dynamic IDs, URLs, document names, user handles or message text.
        String next="workspace";
        if ("social".equals(fragment)||"plans".equals(fragment)||"wallet".equals(fragment)) next=fragment;
        screen=next;
        if (!available(activity)||!permitted(activity,"analytics")||
            !settings(activity).getBoolean("admin_screens",false)||next.equals(logged)) return;
        logged=next;
        Bundle data=new Bundle();
        data.putString(FirebaseAnalytics.Param.SCREEN_NAME,next);
        data.putString(FirebaseAnalytics.Param.SCREEN_CLASS,"Workspace");
        FirebaseAnalytics.getInstance(activity).logEvent(FirebaseAnalytics.Event.SCREEN_VIEW,data);
    }
    void close() { closed=true;main.removeCallbacksAndMessages(null); }
}
