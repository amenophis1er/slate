#!/bin/sh
# Claude Code status line: `slate: <KEY> · <title> · <column>` for the item the checked-out branch
# names, or nothing. Off slate/<KEY>-... branches it costs one git call and never runs slate.
# On one it runs `slate current` (never starting a server), killed after SLATE_STATUS_TIMEOUT
# seconds (default 2). Set it as statusLine.command in Claude Code settings; see plugin/README.md.

. "$(dirname "$0")/lib.sh"

main() {
  dir=$(slate_cwd)
  slate_branch_key "$dir" >/dev/null || return 0
  cd "$dir" 2>/dev/null || return 0
  # `KEY  title  [status]`; exit 1 when the branch names no item of the project.
  line=$(slate_run "${SLATE_STATUS_TIMEOUT:-2}" current) || return 0
  printf '%s\n' "$line" | sed -n 's/^\([^ ][^ ]*\)  \(.*\)  \[\([^]]*\)\]$/slate: \1 · \2 · \3/p' | head -n 1
}

main
exit 0
