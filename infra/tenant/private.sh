#!/bin/bash
set -eu
export DISPLAY=:91
mkdir -p /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
Xvfb "$DISPLAY" -screen 0 1280x800x24 -nolisten tcp &
for i in {1..50}; do [[ -S /tmp/.X11-unix/X91 ]] && break; sleep .1; done
x11vnc -display "$DISPLAY" -localhost -rfbport 5900 -nopw -forever -nosel -quiet >/dev/null 2>&1 &
websockify 127.0.0.1:6080 127.0.0.1:5900 >/dev/null 2>&1 &
output=/dev/null
if [[ ${LORD_EMPTY_CI_FIXTURE:-} == 1 ]]; then output=/dev/stderr; fi
/usr/local/bin/browser.sh --window-size=1280,800 --window-position=0,0 about:blank >"$output" 2>&1 &
browser=$!
trap 'kill -TERM "$browser" 2>/dev/null || true; wait "$browser" || true' TERM INT
wait "$browser"
