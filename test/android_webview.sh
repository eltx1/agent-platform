#!/usr/bin/env bash
# Run only on the disposable CI emulator. No Play, Firebase or release inputs.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${ANDROID_HOME:?}"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
adb version
export ANDROID_SERIAL=emulator-5554
tmp=$(mktemp -d "$RUNNER_TEMP/lord-guest.XXXXXXXX")
cleanup() {
    if [[ -n ${web_pid:-} ]]; then kill "$web_pid" 2>/dev/null || true; fi
    if [[ -n ${avd_pid:-} ]]; then
        timeout 5 adb reverse --remove tcp:8443 >/dev/null 2>&1 || true
        timeout 5 adb emu kill >/dev/null 2>&1 || kill "$avd_pid" 2>/dev/null || true
    fi
    rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# The debug overlay and single-use CA exist only in the temporary build tree.
cp -R mobile "$tmp/mobile"
debug="$tmp/mobile/android/app/src/debug"
mkdir -p "$debug/res/raw" "$debug/res/xml"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Lord ephemeral guest CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign' \
    -keyout "$tmp/ca.key" -out "$debug/res/raw/guest_ca.pem" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=localhost' \
    -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
openssl x509 -req -in "$tmp/server.csr" -CA "$debug/res/raw/guest_ca.pem" \
    -CAkey "$tmp/ca.key" -set_serial 1 -days 1 -out "$tmp/server.pem" \
    -extfile <(printf '%s\n' 'subjectAltName=DNS:localhost' 'extendedKeyUsage=serverAuth' 'basicConstraints=CA:FALSE')
rm "$tmp/ca.key"
cat > "$debug/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/guest_trust">
    <service android:name="net.lordai.mobile.EmulatorMic" android:exported="true" android:permission="android.permission.BIND_SPEECH_RECOGNITION_SERVICE">
      <intent-filter><action android:name="android.speech.RecognitionService"/></intent-filter>
    </service>
    <service android:name="net.lordai.mobile.EmulatorSpeech" android:exported="true">
      <intent-filter><action android:name="android.intent.action.TTS_SERVICE"/></intent-filter>
    </service>
  </application>
</manifest>
XML
cat > "$debug/res/xml/guest_trust.xml" <<'XML'
<network-security-config>
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="false">localhost</domain>
    <trust-anchors><certificates src="@raw/guest_ca"/></trust-anchors>
  </domain-config>
</network-security-config>
XML

# Only inject provider selection into the copy. Keep production callbacks,
# first-party checks, microphone permission checks and bridge unchanged.
mkdir -p "$debug/java/net/lordai/mobile"
cp test/Emulator{Speech,Mic}.java "$debug/java/net/lordai/mobile/"
espeak -w "$tmp/running.wav" 'running'
python3 - "$tmp/running.wav" "$debug/res/raw/running.pcm" <<'PYTHON'
import sys, wave
with wave.open(sys.argv[1]) as sample:
    assert (sample.getframerate(), sample.getsampwidth(), sample.getnchannels()) == (22050, 2, 1)
    open(sys.argv[2], 'wb').write(sample.readframes(sample.getnframes()))
PYTHON
voice=$(find "$tmp/mobile/android/app/src/main" -name VoiceSession.java)
sed -i 's/createSpeechRecognizer(activity);/createSpeechRecognizer(activity,new android.content.ComponentName(activity,EmulatorMic.class));/; /speaker = new TextToSpeech/,/^            }));/s/^            }));/            }),activity.getPackageName());/' "$voice"
grep -q 'activity.getPackageName()' "$voice"
export ANDROID_AVD_HOME="$tmp/avd"
mkdir -p "$ANDROID_AVD_HOME"
device="$ANDROID_AVD_HOME/lord_guest.avd"
echo no | "$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd \
    -n lord_guest -k 'system-images;android-35;google_apis;x86_64' -d pixel_6 -p "$device"
test -s "$device/config.ini"
# CLI tools and the Linux emulator can default to different preferences roots.
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$device" > "$ANDROID_AVD_HOME/lord_guest.ini"
"$ANDROID_HOME/emulator/emulator" -list-avds | grep -Fx lord_guest
# Keep the D8 peak separate from the emulator and free the Gradle VM first.
gradle --no-daemon --max-workers=2 -Dorg.gradle.jvmargs="-Xmx3072m -Dfile.encoding=UTF-8" \
    -p "$tmp/mobile/android" assembleDebug -PworkspaceOrigin=https://localhost:8443
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd lord_guest -port 5554 -no-window -no-audio \
    -cores 2 -memory 2048 -no-snapshot -no-boot-anim -gpu swiftshader -accel on > "$tmp/emulator.log" 2>&1 &
avd_pid=$!
timeout 240 bash -c 'until [[ $(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r") == 1 ]]; do kill -0 "$1" || exit 1; sleep 2; done' _ "$avd_pid" ||
    { tail -n 12 "$tmp/emulator.log"; exit 1; }
adb shell wm dismiss-keyguard
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb install -t "$tmp/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
adb shell pm grant new.ai.lordai.net android.permission.RECORD_AUDIO
adb reverse tcp:8443 tcp:8443
HOST=127.0.0.1 PORT=4173 APP_ORIGIN=https://localhost:8443 DB_PATH="$tmp/guest.sqlite" node server.mjs &
web_pid=$!
curl -fsS --retry 12 --retry-connrefused --retry-delay 1 http://127.0.0.1:4173/health >/dev/null
python3 test/android_webview.py "$tmp" "$RUNNER_TEMP/lord-android-guest.png" || {
    adb logcat -d -t 500 'LordProbe:I' 'chromium:E' 'AndroidRuntime:E' '*:S' | tail -n 30
    exit 1
}
