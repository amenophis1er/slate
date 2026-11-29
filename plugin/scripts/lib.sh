# Shared by session-start.sh, stop.sh and statusline.sh. POSIX sh; needs only git and the slate CLI.

# slate_run <seconds> <args...>: runs `slate <args>` with SLATE_NO_START=1 (never launch a server),
# printing its stdout; kills it after <seconds>. Returns slate's exit status, or 124 on a timeout.
slate_run() {
  _secs=$1
  shift
  command -v slate >/dev/null 2>&1 || return 127
  _out=$(mktemp "${TMPDIR:-/tmp}/slate-plugin.XXXXXX") || return 1
  SLATE_NO_START=1 slate "$@" >"$_out" 2>/dev/null </dev/null &
  _pid=$!
  # The watchdog writes nowhere, so a leftover `sleep` never holds Claude Code's stdout pipe open.
  (
    sleep "$_secs"
    kill "$_pid" 2>/dev/null && : >"$_out.timeout"
  ) >/dev/null 2>&1 </dev/null &
  _dog=$!
  wait "$_pid"
  _code=$?
  kill "$_dog" 2>/dev/null
  if [ -e "$_out.timeout" ]; then
    _code=124
  else
    cat "$_out"
  fi
  rm -f "$_out" "$_out.timeout"
  return "$_code"
}

# slate_branch_key <dir>: the item key a slate/<KEY>-... branch checked out at <dir> names, or fails.
# One git call, so callers skip slate entirely off item branches.
slate_branch_key() {
  _branch=$(git -C "$1" symbolic-ref --quiet --short HEAD 2>/dev/null) || return 1
  case $_branch in
    slate/*) ;;
    *) return 1 ;;
  esac
  _key=$(printf '%s\n' "${_branch#slate/}" | sed -n 's/^\([A-Za-z][A-Za-z]*-[0-9][0-9]*\).*/\1/p')
  [ -n "$_key" ] || return 1
  printf '%s\n' "$_key"
}

# slate_cwd: the session's directory from the hook or status line JSON on stdin, else $PWD.
slate_cwd() {
  if [ -t 0 ]; then
    _json=
  else
    _json=$(cat 2>/dev/null)
  fi
  _dir=$(printf '%s' "$_json" | sed -n 's/.*"current_dir"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$_dir" ] || _dir=$(printf '%s' "$_json" | sed -n 's/.*"cwd"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  if [ -z "$_dir" ] || [ ! -d "$_dir" ]; then _dir=$PWD; fi
  printf '%s\n' "$_dir"
}
