import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const src = 'mobile/android/app/src/main/java/net/lordai/app/';
test('Android exports accept only authenticated artifacts and enforce bounded, cancellable transfers', t => {
  const java = spawnSync('java',['-version']);
  if (java.error?.code === 'ENOENT') return t.skip('JDK not installed');
  const target = mkdtempSync(join(tmpdir(),'lord-android-'));
  try {
    for (const args of [['-m','jdk.compiler/com.sun.tools.javac.Main','-source','17','-target','17','-d',target,
      src+'DocumentPolicy.java','mobile/android/test/DocumentPolicyTest.java'],
      ['-cp',target,'net.lordai.app.DocumentPolicyTest']]) {
      const run = spawnSync('java',args,{encoding:'utf8',timeout:30000});
      assert.equal(run.status,0,run.stdout+run.stderr);
    }
  } finally { rmSync(target,{recursive:true,force:true}); }
});

test('WebView uses the document picker without opening local URL or microphone access', () => {
  const activity = readFileSync(src+'WorkspaceActivity.java','utf8');
  const files = readFileSync(src+'WorkspaceFiles.java','utf8');
  for (const tag of ['setWebChromeClient(files)','setDownloadListener(files)','files.result(code, result, data)',
    'setAllowContentAccess(false)','setAllowFileAccess(false)','mainFrame && sameOrigin(source) && workspace()',
    'android.Manifest.permission.RECORD_AUDIO.equals(permissions[0])']) assert.ok(activity.includes(tag),tag);
  for (const tag of ['onShowFileChooser','ACTION_OPEN_DOCUMENT','ACTION_CREATE_DOCUMENT','EXTRA_ALLOW_MULTIPLE',
    'host.checkUriPermission','Intent.FLAG_GRANT_READ_URI_PERMISSION','Intent.FLAG_GRANT_WRITE_URI_PERMISSION',
    'setInstanceFollowRedirects(false)','workspace.getAsBoolean()']) assert.ok(files.includes(tag),tag);
  assert.doesNotMatch(files,/onPermissionRequest|takePersistableUriPermission|addJavascriptInterface/);
});
