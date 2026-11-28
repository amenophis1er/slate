#!/bin/sh
# SessionStart hook: when the checked-out branch names a slate item (slate/<KEY>-...), print the item
# (key, title, column, details, refs; `slate show`) so Claude starts with it in context.
# Silent and exit 0 otherwise: no item branch, no slate CLI, no server, an error or a timeout.
# Never starts a server and never takes longer than SLATE_HOOK_TIMEOUT seconds (default 3).

. "$(dirname "$0")/lib.sh"

main() {
  dir=$(slate_cwd)
  key=$(slate_branch_key "$dir") || return 0
  cd "$dir" 2>/dev/null || return 0
  shown=$(slate_run "${SLATE_HOOK_TIMEOUT:-3}" show) || return 0
  [ -n "$shown" ] || return 0
  printf 'The checked-out branch is for slate item %s (the slate board is the roadmap; /slate:work continues it):\n\n%s\n' "$key" "$shown"
}

main
exit 0
