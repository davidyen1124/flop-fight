#!/bin/zsh
# One Blender at a time on this Mac (copied from CoinPier/blender/blender.sh): the Momo threads' shared lockf lock, then
# the older /tmp/blender.lock dir lock that every project's runner takes. Full speed inside: -b -t 0 --factory-startup,
# Cycles on the Metal GPU set by the scripts (util.gpu).
#   ./blender.sh -P person.py -- who=haha
B=/Applications/Blender.app/Contents/MacOS/Blender
cd "$(dirname "$0")"
mkdir -p "$HOME/Library/Caches/momo-threads" build
exec lockf -k "$HOME/Library/Caches/momo-threads/blender.lock" zsh -c '
  until mkdir /tmp/blender.lock 2>/dev/null; do
    if [ -f /tmp/blender.lock/pid ] && ! kill -0 "$(cat /tmp/blender.lock/pid)" 2>/dev/null; then rm -rf /tmp/blender.lock; continue; fi
    sleep 5
  done
  echo $$ > /tmp/blender.lock/pid; echo "HahaHehe 3D $$" > /tmp/blender.lock/owner
  trap "rm -rf /tmp/blender.lock" EXIT INT TERM
  "$0" -b -t 0 --factory-startup --python-exit-code 1 "$@"
' "$B" "$@"
