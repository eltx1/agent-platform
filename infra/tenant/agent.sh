#!/bin/bash
set -eu
# Match private Chromium's display backend so the same persistent profile
# works on both sides of a handoff. No VNC server runs alongside OpenClaw.
export DISPLAY=:91
mkdir -p /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
Xvfb "$DISPLAY" -screen 0 1280x800x24 -nolisten tcp &
for i in {1..50}; do [[ -S /tmp/.X11-unix/X91 ]] && break; sleep .1; done
test -S /tmp/.X11-unix/X91
exec node dist/index.js gateway --bind loopback --port 18789
