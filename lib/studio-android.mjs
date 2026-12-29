// Only the validated draft and Lord's self-contained HTML renderer feed this
// exporter. App labels stay in XML resources, never in Gradle, Java or paths.
function label(title){
  return title.replace(/[\ufffe\uffff]/g,'\ufffd').replace(/[\\'"@?]/g,'\\$&')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function androidProject(spec,id,html){
  if(typeof id!=='string'||!/^app[0-9a-f]{1,64}$/.test(id)||typeof html!=='string'||!html)throw Error('app');
  const pkg='studio.offline.'+id;
  const accent={mint:'#056751',sunset:'#A33511',night:'#4648A1'}[spec.theme];
  if(typeof accent!=='string')throw Error('app');
  return {
    'README.md':spec.language==='ar'?arabic:english,
    '.gitignore':'/local.properties\n/.gradle/\n/.idea/\n**/build/\n*.jks\n*.keystore\n',
    'settings.gradle':`pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = 'StudioApp'
include ':app'
`,
    'build-local.sh':`#!/bin/sh
set -eu
cd "$(dirname "$0")"
gradle :app:assembleDebug
echo "app/build/outputs/apk/debug/app-debug.apk"
`,
    'app/build.gradle':`plugins {
    id 'com.android.application' version '8.13.2'
}
android {
    namespace '${pkg}'
    compileSdk 36
    defaultConfig {
        applicationId '${pkg}'
        minSdk 26
        targetSdk 36
        versionCode 1
        versionName '1.0'
    }
}
`,
    'app/src/main/AndroidManifest.xml':`<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:allowBackup="false" android:usesCleartextTraffic="false"
        android:label="@string/app_name" android:icon="@drawable/launcher"
        android:theme="@android:style/Theme.Material.Light.NoActionBar" android:supportsRtl="true">
        <activity android:name=".MainActivity" android:exported="true" android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
    'app/src/main/res/values/strings.xml':`<resources>
    <string name="app_name" formatted="false">"${label(spec.title)}"</string>
</resources>
`,
    'app/src/main/res/drawable/launcher.xml':`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48">
    <path android:fillColor="${accent}" android:pathData="M10,2 H38 Q46,2 46,10 V38 Q46,46 38,46 H10 Q2,46 2,38 V10 Q2,2 10,2 Z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M12,12 h24 v6 h-24 Z M12,22 h10 v14 h-10 Z M26,22 h10 v14 h-10 Z"/>
</vector>
`,
    'app/src/main/assets/index.html':html,
    ['app/src/main/java/'+pkg.replaceAll('.','/')+'/MainActivity.java']:`package ${pkg};

import android.app.Activity;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    // Stable origin for DOM storage. The full document comes from the APK.
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private FrameLayout root;
    private WebView app;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, window) -> {
                Insets safe = window.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        app = new WebView(this);
        root.addView(app);
        setContentView(root);
        WebSettings settings = app.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        app.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
        });
        try (InputStreamReader reader = new InputStreamReader(getAssets().open("index.html"), StandardCharsets.UTF_8)) {
            StringBuilder html = new StringBuilder();
            char[] buffer = new char[8192];
            int count;
            while ((count = reader.read(buffer)) != -1) html.append(buffer, 0, count);
            app.loadDataWithBaseURL(ORIGIN, html.toString(), "text/html", null, ORIGIN);
        } catch (IOException error) {
            throw new IllegalStateException("Missing app asset", error);
        }
    }

    @Override protected void onDestroy() {
        root.removeView(app);
        app.destroy();
        super.onDestroy();
    }
}
`
  };
}

const english=`# Build on your computer

1. Install JDK 17, Gradle 8.13 and the Android SDK with platform 36. Point ANDROID_HOME to the SDK folder.
2. Extract this folder. Open a terminal here and run \`gradle :app:assembleDebug\`. On macOS or Linux you can also run \`sh build-local.sh\`. The first build downloads the Android Gradle plugin and build tools if needed.
3. Copy \`app/build/outputs/apk/debug/app-debug.apk\` to an Android 8+ phone with an updated Android System WebView for testing.

To produce an unsigned Android App Bundle, run \`gradle :app:bundleRelease\`. Sign releases with your own key.

The Android app runs its bundled HTML in a WebView without Internet permission. Studio exports the design without the saved rows. Anyone with the project or APK can read the labels. New entries stay on this device. Clearing app storage or uninstalling removes them.
`;
const arabic=`# بناء التطبيق على الكمبيوتر

1. ثبّت JDK 17 وGradle 8.13 وAndroid SDK مع المنصة 36. اضبط ANDROID_HOME على مسار حزمة التطوير.
2. فك الضغط وافتح الطرفية في هذا المجلد وشغّل \`gradle :app:assembleDebug\`. على ماك أو لينكس يمكنك تشغيل \`sh build-local.sh\`. قد يحتاج البناء الأول إلى تنزيل أدوات البناء وإضافة Android Gradle.
3. انسخ ملف \`app/build/outputs/apk/debug/app-debug.apk\` لتجربته على هاتف أندرويد 8 أو أحدث مع تحديث Android System WebView.

لإنشاء حزمة AAB غير موقّعة شغّل \`gradle :app:bundleRelease\`. وقّع إصدارات النشر بمفتاحك الخاص.

يعمل التطبيق من خلال WebView بصفحة HTML مرفقة دون صلاحية الإنترنت. يصدّر الاستوديو التصميم دون الصفوف المحفوظة. يستطيع من يحصل على المشروع أو ملف APK قراءة العناوين والتسميات. تُحفظ الصفوف التي تضيفها بعد التثبيت على جهازك وتُحذف عند مسح بيانات التطبيق أو إزالته.
`;
