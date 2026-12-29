import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {appHTML,fromBrief,readApp} from '../public/interactive-app.js';
import {androidProject} from '../lib/studio-android.mjs';

const source=fromBrief('اعملي تطبيق متعدد الصفحات للمبيعات والمخزون والمهام وحاسبة النسبة',a=>a);
source.title='@x "أسعار" 15% & 25% </string> \\ Alex\'s ?test 🪴';
source.rows=[['</script><script>sample()</script>','in',765]];
const body=JSON.stringify(source);
const spec=readApp(body),html=appHTML(body,undefined,'app01bcdef0');
const files=androidProject(spec,'app01bcdef0',html);
const main='app/src/main/';
const manifest=files[main+'AndroidManifest.xml'];
const activity=files[main+'java/studio/offline/app01bcdef0/MainActivity.java'];

test('Android project keeps the complete rendered app local, permissionless and isolated',()=>{
  assert.equal(files[main+'assets/index.html'],html);
  assert.doesNotMatch(html,/<script>sample/);
  assert.match(html,/localStorage\.setItem/);
  assert.match(files['app/build.gradle'],/applicationId 'studio.offline.app01bcdef0'/);
  assert.match(files['README.md'],/أندرويد/);
  assert.doesNotMatch(manifest,/uses-permission|android:scheme/);
  assert.match(manifest,/android:allowBackup="false"/);
  assert.match(activity,/^package studio\.offline\.app01bcdef0;/);
  assert.match(activity,/getAssets\(\)\.open\("index.html"\)/);
  assert.match(activity,/loadDataWithBaseURL/);
  assert.match(activity,/setBlockNetworkLoads\(true\)/);
  assert.match(activity,/setDomStorageEnabled\(true\)/);
  assert.match(activity,/setAllowFileAccess\(false\)/);
  assert.match(activity,/setAllowContentAccess\(false\)/);
  assert.doesNotMatch(activity,/addJavascriptInterface|loadUrl\(|getIntent\(/);
});

test('Android labels remain text and cannot change the app structure or build steps',()=>{
  const strings=files[main+'res/values/strings.xml'];
  assert.equal(strings.match(/<\/string>/g).length,1);
  assert.ok(strings.includes(String.raw`\@x \"أسعار\" 15% &amp; 25% &lt;/string&gt; \\ Alex\'s \?test 🪴`));
  const plain=androidProject({...spec,title:'Example'},'app01bcdef0',html);
  for(const [path,file] of Object.entries(files)){
    if(!path.endsWith('/strings.xml'))assert.equal(file,plain[path]);
  }
  for(const id of ['../app1','app1/a','app1.','app0\n',"app1'","app1\x00",'app','app1'+'0'.repeat(64),['app1']]){
    assert.throws(()=>androidProject(spec,id,html));
  }
});

// This opt-in build only runs the local compiler. No device, account or upload.
test('Android SDK builds a debug APK containing the original offline app',{
  skip:process.env.LORD_CHECK_ANDROID!=='1'
},t=>{
  const sdk=process.env.ANDROID_HOME;
  assert.ok(sdk,'Set ANDROID_HOME for the Android SDK build');
  const cwd=mkdtempSync(join(tmpdir(),'studio-android-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  for(const [path,file] of Object.entries(files)){
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    writeFileSync(join(cwd,path),file);
  }
  execFileSync('sh',['build-local.sh'],{cwd,stdio:'inherit',timeout:900000});
  const apk='app/build/outputs/apk/debug/app-debug.apk';
  assert.equal(execFileSync('unzip',['-p',apk,'assets/index.html'],{cwd,encoding:'utf8'}),html);
  const analyzer=join(sdk,'cmdline-tools/latest/bin/apkanalyzer');
  const xml=execFileSync(analyzer,['manifest','print',apk],{cwd,encoding:'utf8'});
  assert.match(xml,/studio\.offline\.app01bcdef0\.MainActivity/);
  assert.doesNotMatch(xml,/android\.permission\.INTERNET/);
});
