#!/bin/bash
# Ask only this container's profile owner to perform a normal browser exit.
# A bounded wait leaves docker stop available if the process is unresponsive.
set -eu
lock=/opt/lord/runtime/browser/openclaw/user-data/SingletonLock
target=$(readlink "$lock") || exit 0
[[ $target =~ ^lord-workspace-([0-9]+)$ ]] || exit 0
pid=${BASH_REMATCH[1]}
[[ $pid -gt 1 && $(readlink "/proc/$pid/exe") == /usr/lib/chromium/chromium ]] || exit 0
kill -HUP "$pid" 2>/dev/null || exit 0
for i in {1..60}; do
  if [[ ! -e "/proc/$pid/exe" ]]; then exit 0; fi
  sleep .1
done
exit 1
