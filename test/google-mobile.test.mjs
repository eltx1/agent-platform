import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const src = 'mobile/android/app/src/main/java/net/lordai/mobile/';
const read = path => readFileSync(path,'utf8');

test('Android Google login validates envelopes and discards stale picker results', t => {
  if(spawnSync('java',['-version']).error?.code === 'ENOENT')return t.skip('JDK not installed');
  const dir = mkdtempSync(join(tmpdir(),'lord-google-'));
  try {
    for (const args of [
      ['-m','jdk.compiler/com.sun.tools.javac.Main','-source','17','-target','17','-d',dir,
        src+'GoogleLoginPolicy.java','mobile/android/test/GoogleLoginPolicyTest.java'],
      ['-cp',dir,'net.lordai.mobile.GoogleLoginPolicyTest']
    ]) {
      const run = spawnSync('java',args,{encoding:'utf8',timeout:30000});
      assert.equal(run.status,0,run.stdout+run.stderr);
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('Google credentials travel only over first-party main-frame reply channels', () => {
  const activity = read(src+'WorkspaceActivity.java');
  const android = read(src+'GoogleLogin.java');
  const ios = read('mobile/ios/Workspace/GoogleLogin.swift');
  const bridge = activity.slice(activity.indexOf('addWebMessageListener(web, "LordGoogle"'),
    activity.indexOf('addWebMessageListener(web, "LordSpeech"'));
  for (const guard of ['Collections.singleton("https://" + origin.getEncodedAuthority())',
    'mainFrame && sameOrigin(source) && workspace()', 'view == web && view.hasWindowFocus()',
    'message.getType() == WebMessageCompat.TYPE_STRING']) assert.ok(bridge.includes(guard),guard);
  for (const guard of ['GetSignInWithGoogleOption.Builder(client)', '.setNonce(nonce)',
    'clearCredentialStateAsync', 'policy.finish(turn, web.getUrl())', 'reply.postMessage']) assert.ok(android.includes(guard),guard);
  for (const guard of ['message.frameInfo.isMainFrame','message.webView === web','source.protocol == "https"',
    'source.host.lowercased() == origin.host?.lowercased()','(source.port == 0 ? 443 : source.port)',
    'url.path == "/" || url.path.isEmpty', 'serverClientID: server', 'nonce: nonce', 'self.turn == id',
    'self.checkNavigation()', 'sdk.signOut()']) assert.ok(ios.includes(guard),guard);
  assert.doesNotMatch(android+ios,/evaluateJava[Ss]cript|addJavascriptInterface|Log\.|print\(/);
});

test('iOS OAuth generates a matched client and callback, or leaves an unconfigured build alone', () => {
  const dir = mkdtempSync(join(tmpdir(),'lord-google-ios-'));
  try {
    const input='mobile/ios/Workspace/Info.plist', output=join(dir,'Info.plist');
    const script=join(dir,'configure.sh');
    // Capture the argument vector of the macOS-only plist utility on Linux.
    writeFileSync(script,read('mobile/ios/configure-ads.sh').replaceAll('/usr/bin/plutil','printf "%s\\n"'));
    const run = client => spawnSync('/bin/sh',[script],{encoding:'utf8',env:{
      PATH:process.env.PATH,CONFIGURATION:'Debug',SCRIPT_INPUT_FILE_0:input,SCRIPT_OUTPUT_FILE_0:output,
      LORD_GOOGLE_IOS_CLIENT_ID:client
    }});
    const empty=run('');
    assert.equal(empty.status,0,empty.stderr);
    assert.equal(empty.stdout,'');
    assert.equal(read(output),read(input));
    const client='123456789012-abcd1234.apps.googleusercontent.com';
    const configured=run(client);
    assert.equal(configured.status,0,configured.stderr);
    const args=configured.stdout.trim().split('\n');
    assert.deepEqual(args.slice(0,8),['-insert','GIDClientID','-string',client,output,'-insert','CFBundleURLTypes','-json']);
    assert.deepEqual(JSON.parse(args[8]),[{CFBundleURLSchemes:['com.googleusercontent.apps.123456789012-abcd1234']}]);
    for (const invalid of [client+'.bad',client+'\n','a','client"','123.invalid'])assert.equal(run(invalid).status,1);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
