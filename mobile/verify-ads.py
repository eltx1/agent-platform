"""Check actual packaged Google Ad Manager metadata without contacting Google."""
import argparse
import json
from pathlib import Path
import plistlib
import zipfile
import re
import xml.etree.ElementTree as ET

SAMPLE = {
    "android": "ca-app-pub-3940256099942544~3347511713",
    "ios": "ca-app-pub-3940256099942544~1458002511",
}
ANDROID_NAMESPACE = "net.lordai.mobile"
ANDROID_PACKAGE = "new.ai.lordai.net"
FIREBASE_APP = "1:480979524885:android:0767631c6dd200183a1d1c"
IOS_BUNDLE = "app.superintelligent.workspace"


def require(condition, reason):
    if not condition:
        raise SystemExit("GAM verification failed: " + reason)


def config():
    path = Path(__file__).with_name("gam-app-ids.json")
    if not path.is_file():
        return dict.fromkeys(SAMPLE, "")
    values = json.loads(path.read_text(encoding="utf-8"))
    require(isinstance(values, dict) and set(values) == set(SAMPLE), "expected android and ios IDs")
    for os_name, value in values.items():
        require(isinstance(value, str), os_name + " identifier must be a string")
        if value:
            require(re.fullmatch(r"ca-app-pub-[0-9]{16}~[0-9]{10}", value)
                    and not value.startswith("ca-app-pub-3940256099942544~"),
                    "invalid or sample " + os_name + " application ID")
    require(not values["android"] or values["android"] != values["ios"], "each OS needs its own ID")
    return values


def android(path):
    root = ET.parse(path).getroot()
    require(root.get("package") == ANDROID_PACKAGE, "wrong Android package")
    prefix = "{http://schemas.android.com/apk/res/android}"
    require(root.get(prefix+"versionName") == "1.1.6" and root.get(prefix+"versionCode") == "10", "wrong Android version")
    for kind, component in [("activity", "WorkspaceActivity"), ("activity", "PreferencesActivity"), ("service", "LordMessaging")]:
        require(any(item.get(prefix+"name") == ANDROID_NAMESPACE+"."+component
                    for item in root.findall("./application/"+kind)), "wrong component " + component)
    metadata = {}
    for element in root.findall("./application/meta-data"):
        name = element.get(prefix + "name", "")
        if name.startswith("com.google.android.gms.ads."):
            require(name not in metadata, "duplicate ad metadata")
            metadata[name] = element.get(prefix + "value")
    return (metadata.get("com.google.android.gms.ads.APPLICATION_ID"),
            metadata.get("com.google.android.gms.ads.INTEGRATION_MANAGER"))


def verify_bundle(path):
    # AAB manifests are protobuf XML. Ensure the base manifest carries the
    # expected identifiers and has no sample or release signing material.
    with zipfile.ZipFile(path) as bundle:
        require(bundle.testzip() is None, "corrupt Android bundle")
        require("BundleConfig.pb" in bundle.namelist(), "missing bundle config")
        manifest = bundle.read("base/manifest/AndroidManifest.xml")
        require(ANDROID_PACKAGE.encode() in manifest and IOS_BUNDLE.encode() not in manifest,
                "wrong Android package")
        require(b"1.1.6" in manifest, "unexpected Android version in bundle")
        dex = [n for n in bundle.namelist() if re.fullmatch(r"base/dex/classes[0-9]*\.dex", n)]
        required = {b"Lnet/lordai/mobile/GoogleLogin;", b"LordGoogle", b"LordFileSave",
                    b"Lnet/lordai/mobile/WorkspaceFiles;", b"Lnet/lordai/mobile/VoiceSession;",
                    b"LordSpeech", b"LordVoice/2",
                    b"Lcom/google/android/libraries/identity/googleid/GetSignInWithGoogleOption;",
                    b"Landroidx/credentials/playservices/CredentialProviderPlayServicesImpl;"}
        for entry in dex:
            body = bundle.read(entry)
            required = {symbol for symbol in required if symbol not in body}
        require(not required, "missing sign-in, file export or voice components in bundle")
        require(FIREBASE_APP.encode() in bundle.read("base/resources.pb"), "wrong Android Firebase registration")
        shortcut = bundle.read("base/res/xml/shortcuts.xml")
        require(ANDROID_PACKAGE.encode() in shortcut and (ANDROID_NAMESPACE + ".PreferencesActivity").encode() in shortcut
                and IOS_BUNDLE.encode() not in shortcut, "incorrect Android shortcut target")
        require(not any(re.match(r"^META-INF/[^/]+\.(RSA|DSA|EC|SF)$", name, re.I)
                        for name in bundle.namelist()), "unexpected signature in unsigned artifact")
        expected = config()["android"]
        ids = re.findall(rb"ca-app-pub-[0-9]{16}~[0-9]{10}", manifest)
        require(ids == ([expected.encode()] if expected else []), "unexpected Google app ID in bundle")
        key = b"APPLICATION_ID" if expected else b"INTEGRATION_MANAGER"
        require(b"com.google.android.gms.ads." + key in manifest, "missing Android ad metadata")
    print("PASS unsigned Android bundle, package and GAM metadata")


def ios(path, mode):
    with path.open("rb") as stream:
        info = plistlib.load(stream)
    # Sample-only mode tests the generated source plist before Xcode expands it.
    expected_bundle = "$(PRODUCT_BUNDLE_IDENTIFIER)" if mode == "sample" else IOS_BUNDLE
    require(info.get("CFBundleIdentifier") == expected_bundle, "wrong iOS bundle")
    return info.get("GADApplicationIdentifier"), info.get("GADIntegrationManager")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("os", choices=SAMPLE)
    p.add_argument("mode", choices=["debug", "sample", "release", "sample-build", "bundle"])
    p.add_argument("manifest", type=Path)
    args = p.parse_args()
    if args.mode == "bundle":
        require(args.os == "android", "bundle is an Android build")
        verify_bundle(args.manifest)
        raise SystemExit(0)
    if args.mode == "sample-build":
        require(args.os == "ios", "sample-build is a simulator build")
    expected = {"debug": "", "sample": SAMPLE[args.os], "sample-build": SAMPLE[args.os],
                "release": config()[args.os]}[args.mode]
    actual = android(args.manifest) if args.os == "android" else ios(args.manifest, args.mode)
    required = (expected, None) if expected else (None, "webview")
    require(actual == required, f"{args.os} {args.mode} does not match its intended ad mode")
    if args.mode == "release" and not expected:
        print(f"::warning::{args.os} has no GAM application ID. Native ads remain disabled.")
    print(f"PASS {args.os} {args.mode} GAM metadata ({'native' if expected else 'WebView only'})")
