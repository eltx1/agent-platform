#!/bin/sh
set -eu
# Leave the source plist and the WebView-only build unmodified. An invalid
# production ID must fail the build rather than crash on the user's phone.
app=''
if [ "$CONFIGURATION" = Release ]; then
  app="${GAM_APP_ID:-}"
  if [ "$app" = from-file ]; then
    app=''
    ids="$SRCROOT/../gam-app-ids.json"
    if [ -f "$ids" ]; then
      app=$(/usr/bin/plutil -extract ios raw -expect string -o - "$ids")
    fi
  fi
  if [ -n "$app" ]; then
    if [ "${#app}" -ne 38 ] || ! printf '%s\n' "$app" | grep -Eq '^ca-app-pub-[0-9]{16}~[0-9]{10}$' || [ "${app%~*}" = 'ca-app-pub-3940256099942544' ]; then
      echo "error: GAM_APP_ID must be an iOS production GAM application ID or empty" >&2
      exit 1
    fi
  fi
elif [ "$CONFIGURATION" = Debug ] && [ "${GAM_TEST_ADS:-NO}" = YES ]; then
  app='ca-app-pub-3940256099942544~1458002511'
fi
cp "$SCRIPT_INPUT_FILE_0" "$SCRIPT_OUTPUT_FILE_0"
if [ -n "$app" ]; then
  /usr/bin/plutil -remove GADIntegrationManager "$SCRIPT_OUTPUT_FILE_0"
  /usr/bin/plutil -insert GADApplicationIdentifier -string "$app" "$SCRIPT_OUTPUT_FILE_0"
  /usr/bin/plutil -insert GADDelayAppMeasurementInit -bool YES "$SCRIPT_OUTPUT_FILE_0"
fi

# The iOS OAuth client and callback must be present together. An unconfigured
# build keeps email/password login and does not expose a Google handler.
client="${LORD_GOOGLE_IOS_CLIENT_ID:-}"
if [ -n "$client" ]; then
  case "$client" in
    *[!a-zA-Z0-9._-]*) echo 'error: invalid iOS OAuth client ID' >&2; exit 1 ;;
  esac
  if ! printf '%s\n' "$client" | grep -Eq '^[0-9]{5,24}-[A-Za-z0-9_-]{8,160}\.apps\.googleusercontent\.com$'; then
    echo 'error: LORD_GOOGLE_IOS_CLIENT_ID must be an iOS OAuth client ID' >&2
    exit 1
  fi
  scheme="com.googleusercontent.apps.${client%.apps.googleusercontent.com}"
  /usr/bin/plutil -insert GIDClientID -string "$client" "$SCRIPT_OUTPUT_FILE_0"
  /usr/bin/plutil -insert CFBundleURLTypes -json "[{\"CFBundleURLSchemes\":[\"$scheme\"]}]" "$SCRIPT_OUTPUT_FILE_0"
fi
