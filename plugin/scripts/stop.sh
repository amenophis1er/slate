#!/bin/sh
# Stop hook: in a repository that asked for it (`slate hooks install --shipped-check`, git config
# slate.shippedCheck), when the newest tag reachable from HEAD names slate items that are not done
# (`slate shipped --check`), tell Claude before it ends its turn: exit 2 with the list on stderr, so
# it moves them (`slate shipped <tag>`) once that release is out, or says why not.
# Silent and exit 0 otherwise: the check is off, nothing is left, no slate CLI, no server, an error or
# a timeout, and always on the second try of the same stop (stop_hook_active), so it never loops.
# A session is told about the same list once: later stops in it stay silent until the list changes
# (a mark in the git dir, slate-stop-check, keyed by session_id).
# Never starts a server and never takes longer than SLATE_HOOK_TIMEOUT seconds (default 3).

. "$(dirname "$0")/lib.sh"

main() {
  json=$(cat 2>/dev/null)
  printf '%s' "$json" | grep -q '"stop_hook_active"[[:space:]]*:[[:space:]]*true' && return 0
  dir=$(printf '%s' "$json" | slate_cwd)
  [ "$(git -C "$dir" config --bool --get slate.shippedCheck 2>/dev/null)" = "true" ] || return 0
  cd "$dir" 2>/dev/null || return 0
  # (2>/dev/null: dash reports a killed slate as "Terminated" on stderr, which Claude would read.)
  left=$(slate_run "${SLATE_HOOK_TIMEOUT:-3}" shipped --check 2>/dev/null)
  [ $? -eq 3 ] || return 0
  [ -n "$left" ] || return 0
  sid=$(printf '%s' "$json" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  if [ -n "$sid" ]; then
    seen=$(git rev-parse --git-path slate-stop-check 2>/dev/null)
    mark="$sid $(printf '%s' "$left" | cksum)"
    if [ -n "$seen" ]; then
      [ -f "$seen" ] && grep -qxF "$mark" "$seen" && return 0
      { [ -f "$seen" ] && tail -n 49 "$seen"; printf '%s\n' "$mark"; } >"$seen.tmp" 2>/dev/null && mv "$seen.tmp" "$seen" 2>/dev/null
    fi
  fi
  printf '%s\n\nIf that release is out and verified, run the command above (or move the items yourself). If it is not out yet, or an item is rightly still open, say so and stop.\n' "$left" >&2
  return 2
}

main
exit $?
