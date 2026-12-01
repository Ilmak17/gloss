#!/bin/sh
# Like fake-codex, but a queued message is never picked up.
[ "$1" = queue ] && exit 0
exec "$(dirname "$0")/fake-codex.mjs" "$@"
