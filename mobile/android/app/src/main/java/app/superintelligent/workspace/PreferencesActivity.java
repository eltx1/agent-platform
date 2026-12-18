package app.superintelligent.workspace;

import android.Manifest;
import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;
import java.util.Locale;

public final class PreferencesActivity extends Activity {
    private boolean ar;
    private String text(String en,String arabic) {return ar?arabic:en;}
    private Switch choice(LinearLayout root,String label,String flag) {
        SharedPreferences p=AppPolicy.settings(this);
        Switch toggle=new Switch(this);
        toggle.setText(label);toggle.setTextSize(17);toggle.setMinHeight(dp(62));
        toggle.setEnabled(p.getBoolean("admin_"+flag,false) && AppPolicy.available(this));
        toggle.setChecked(toggle.isEnabled()&&p.getBoolean(flag,false));
        root.addView(toggle,-1,-2);
        return toggle;
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ar=Locale.getDefault().getLanguage().equals("ar");
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);root.setGravity(Gravity.CENTER_VERTICAL);
        root.setPadding(dp(24),dp(54),dp(24),dp(50));
        TextView heading=new TextView(this);
        heading.setText(text("Your choices in Lord AI","خصوصيتك في Lord AI"));heading.setTextSize(24);
        root.addView(heading);
        TextView intro=new TextView(this);
        intro.setTextSize(16);intro.setPadding(0,dp(18),0,dp(16));
        intro.setText(text("Receive app updates or share app usage with Google Firebase. Both are optional. We exclude messages and task content from analytics. To change these settings, press and hold the app icon and select App privacy.",
            "اختار لو حابب توصلك إشعارات التطبيق أو تشارك إحصائيات الاستخدام مع Google Firebase. الاختيارين اختياريين. الرسائل ومحتوى المهام خارج الإحصائيات. للتعديل اضغط مطولًا على أيقونة التطبيق واختار خصوصية التطبيق."));
        root.addView(intro);
        Switch push=choice(root,text("Notifications","الإشعارات"),"notifications");
        Switch analytics=choice(root,text("Usage analytics","إحصائيات الاستخدام"),"analytics");
        Button save=new Button(this);save.setText(text("Save and continue","حفظ ومتابعة"));
        save.setOnClickListener(v->{
            AppPolicy.settings(this).edit().putBoolean("chosen",true)
                .putBoolean("analytics",analytics.isChecked()).putBoolean("notifications",push.isChecked()).apply();
            if(push.isChecked() && Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},12);
            } else complete();
        });
        root.addView(save,-1,-2);
        android.widget.ScrollView scroll=new android.widget.ScrollView(this);
        scroll.setFillViewport(true);scroll.addView(root);setContentView(scroll);
    }
    private void complete(){AppPolicy.apply(getApplicationContext());finish();}
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=12)return;
        if(results.length==0||results[0]!=PackageManager.PERMISSION_GRANTED)
            AppPolicy.settings(this).edit().putBoolean("notifications",false).apply();
        complete();
    }
}
