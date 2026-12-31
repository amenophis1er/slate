---
description: Work a slate board item end to end - pick it (or the next one), branch for it with slate start, read its spec, implement, commit with its key, and move it to review. Use when asked to work on, pick up, start or continue a slate item (SLT-42, 42) or "the next thing on the board".
argument-hint: "[item key or number]"
---

Work one slate item from the board to a commit. The item is `$ARGUMENTS` (a key like `SLT-42`, a bare number, or an id); when empty, take the next one. Pass `cwd` (the working directory) to every slate MCP tool.

1. **Pick the item.**
   - Given one: `get_item` with it.
   - Given none: if the branch already names an item (`slate current` prints it; exit 1 means none), continue that one and skip step 2. Otherwise `get_next`. If it returns no item, say so (with `skipped_blocked`, if any) and stop.
   - Tell the user the key and title you are taking.

2. **Branch for it.** Run `slate start <KEY>`. It creates and checks out `slate/<KEY>-<title>` and moves the item to the first active column.
   - Uncommitted changes: it refuses. Show `git status --short` and ask whether to commit, stash or stop. Never discard changes yourself.
   - Branch already exists: check it out (`git switch <branch>`) and continue.

3. **Read it.** From `get_item`: details, `thread` (the last handoff: start from what it says is left, and check it against the code; answer or resolve open questions meant for an agent; `read_thread` has the rest), the project's messages (`project_messages` from `get_board`, `get_next` or `claim_item`, or printed by `slate start`: what changed for everyone, to check like any message), links (stop and tell the user if a `blocked_by` item is not done), and refs. `read_ref` each file ref (spec, plan) and open the sections it points at. Follow URL refs only when needed.

4. **Implement it.** Do what the details and refs ask, no more. Run the project's tests and typecheck before committing. If the spec is ambiguous in a way that changes the result, ask.

5. **Commit.** Conventional, focused commits.
   - Run `slate hooks status` once. If the hook is installed, it adds the `slate: <KEY>` trailer on this branch. If not, suggest `slate hooks install` once, and meanwhile end every message with a trailing line `slate: <KEY>`. A commit that is only one step of the item ends with `slate: <KEY> (part)` instead, so it does not finish the item.
   - Do not push or open a PR unless the user asks.

6. **Hand it over.**
   - Stopping before it is finished: `post_message` with `done`, `left` and `watch_out` (what the next one would lose time on), so whoever continues starts from there. A question for the user that need not stop you: `post_message` with `kind: "question"`. What everyone on the project must know now, beyond this item: `post_message` with `project_id` in place of the item.
   - Asked to have it reviewed, or to review: `start_review` before reading, `file_review` when done. Asked to fix what reviews found: `read_reviews`, check each finding against the code, fix or decline it, then `settle_findings` with the commit or the reason. A new commit needs a new review.
   - Asked to go on once another agent has answered or reviewed: run `slate wait <KEY> --as "<your name>"` as a background command, and go on from what it names when it ends (`--after` as it says; what you post or file on such a card also answers with an `after` to wait from). Refused (`wakes_off`): the user has not allowed it or its wake-ups are used up. Do not run `slate wait allow` yourself; tell the user.
   - Default: `move_item` with `status` set to the first column whose kind is `review` (see `get_board` for the columns). Leave `commit` out: `move_item` takes it only for a done column, and the `slate: <KEY>` trailer already links the commits. With no review column, leave it in its active column and say so.
   - When the user says it is finished (or asks to mark it done): `slate done --commit HEAD`.
   - Report the key, the branch, the commits, and where the item is now.
