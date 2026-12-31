# slate UI — design brief

The interface follows **Index**, the direction of Strata, Slate's design system. Strata is kept in a private
repository and vendored as a build in `packages/ui/src/vendor/strata` (see `packages/ui/scripts/vendor-strata.mjs`):
a React library of patterns plus one stylesheet. Screens compose its exports (IndexRoot, IndexScreen, Sidebar,
BoardHeader, KanbanLane, Drawer, CommandPalette, PageSurface, …) with Slate's data. `docs/design/tokens.json` maps
Slate's CSS token names onto Strata's roles; `docs/design/README.md` has the usage rules.

The UI is a developer tool used many times a day for seconds at a time. It should feel like
a well-made native utility: quiet, dense, precise, fast.

## What to avoid (hard rules)

- No gradients, no glassmorphism, no blur backdrops, no glow, no colored drop shadows.
- No emoji anywhere in the chrome. Icons are Lucide, 16px, stroke 1.65.
- Radii are Strata's: 4, 6 and 8px.
- Color is reserved: the single green accent for the primary action and the active context, red for risk,
  blockers and destructive actions, the review amber for items waiting to be checked. Everything else is neutral.
  A status is never color alone: it carries its column's label or icon.
- No hero text, no illustrations in empty states, no onboarding tours, no toasts for routine saves.
- No skeleton loaders. Everything is local and under 50ms; render when data arrives.
- Prefer separators over nested cards. Documents and designs keep their own colors in both themes.

## Foundations

- Typography: Atkinson Hyperlegible Next for the interface, Atkinson Hyperlegible Mono for ids, paths,
  commit shas and counts. 15px reading, 14px labels, 18px section headings, 27px page titles, 13px mono.
- Color: Strata's semantic roles (`--st-paper`, `--st-surface`, `--st-ink`, `--st-muted`, `--st-line`,
  `--st-control`, `--st-accent`, `--st-on-accent`, `--st-selection`, `--st-hover`, `--st-danger`, `--st-review`,
  `--st-ring`). Slate's older names (`--bg`, `--fg`, `--accent` …) resolve to them. Do not add raw colors.
- Appearance: System, Light or Dark (Settings › Appearance, the sidebar's sun/moon toggles light and dark).
  `theme.ts` sets `data-strata` on the root element; `index.html` sets it before first paint.
- Spacing on a 4px scale: 4 or 8px between related controls, 12 or 16px within groups, 24 or 32px between sections.
- Motion: 150ms ease-out, off under `prefers-reduced-motion`. Card moved by an agent: FLIP-animate from old
  position to new in 200ms, no bounce.
- Focus: a visible 2px ring on every focusable element, also on selected rows. Keyboard first.

## Layout

- Shell: IndexRoot > IndexScreen with the sidebar (242px) and the content column. The sidebar holds the brand
  (Home), the theme toggle and collapse, Search (⌘K), All projects, the pinned projects, the workspace and project switchers, the
  project's pages (Overview, Board, Roadmap, Statistics, Messages, Issues with its open count, Architecture and Artifacts when available), the board's milestones,
  then Workspace, Settings and Shortcuts. A workspace of one project shows no project switcher. On phones
  (≤ 800px) the sidebar is a sheet behind a menu bar. The project switcher shows each project's workload:
  open items, preceded by the count in motion when it is > 0 (`24`, `2·24`).
- Pinned projects: a row is its place (the digit of its `g 1` shortcut), the name on one line, then the items in motion
  and the open issues with their icons, each left out at zero. Under the mouse the place becomes the drag handle and the
  counts become Unpin; without a mouse the handle always shows. The open project's row has the active fill. Beside a
  folded sidebar the pins are their keys, with a dot when there is work in motion or an open issue. The pin toggle is
  filled and accent when on; on Home the ones that are off show on hover and focus only.
- Versions: one notice at the foot of the sidebar, above Settings, the most pressing first: an update is running, another
  version is installed than the one that runs (`slate restart`), this tab is of another version than the server (Reload),
  the update failed (Try again), a newer version is out (Update, What's new). Beside a folded sidebar it is an icon; over
  an open artifact, which has no sidebar, only a running update and the reload show, in the bottom left corner. A form with a Save of its own tells `useUnsaved` while it holds something, so that a reload waits.
- Home (All projects): the directory, with tabs All / Needs you / In motion / Completed, a sort, one line per
  project and "Your space". The sidebar can scope it to one workspace.
- Board: BoardHeader (title, count, search, Blocked filter, New item), List / Kanban / Table, one lane per
  configured column in order, empty lanes kept at equal width. The board search narrows the current board only;
  the sidebar's milestones filter it. Rows and cards show the key, title, tag, milestone, high priority and
  "Waiting on <key>" for a blocked item. An unfinished item with pull requests shows the state's glyph and the checks'
  one, in words on hover and to screen readers; of several, the one to look at first and how many more. Drag and drop works in List and Kanban; the drop target is a 2px
  accent line. Keyboard hints run along the bottom.
- Minimised items sit in a rail below the content, every one of them, scrolling sideways. Restore and remove
  are separate controls; removing never deletes the item.

- Item: Strata's Drawer, as a side panel (638px, resizable), a modal or full screen, one editing session
  across the three; at phone width always full screen. The page behind it is inert. Sections in order: title (editable), the next step for its status as buttons (Start; Ready to
  check and Mark done; Send back and Mark done; Reopen), Status / Milestone / Priority as labelled
  outlined selects (status with its kind dot, milestone with a flag), tags input, details
  (markdown; rendered by default when there is text, a click on it or Write edits it as plain
  text in the body font, saved on blur; a task's checkbox ticks it, which is no click to edit), refs list (type icon,
  label or target in mono, click opens file viewer or external link; a commit ref shows short sha in mono,
  subject ellipsized, date in mono-sm fg-subtle at the right, author and full sha on hover, and an
  unknown sha a "not found" caption; a commit from another project's repository in the workspace shows
  that project's name in mono-sm fg-muted before the date, and its path on hover; a pull request whose status is
  known has its state's glyph for the type icon, then "Open", "Draft", "Merged" or "Closed" and "Checks passing",
  "failing" or "running", red only for failing checks of one still open), commits (discovered
  commits whose message mentions the item id, from every project repository in the workspace, newest
  first, same row with a "discovered" mono tag and an Attach action revealed on hover; empty: "No commits
  mention this item yet. Include its id in commit messages."), links (Blocked by / Blocks /
  Related, each with an item picker: type to search, Enter to add), footer with id in mono,
  created/updated times, delete (text button in --danger, confirms inline, no modal).
  Conflict on a move: a 1-line bar at the top "Changed elsewhere. Reload" with a button. An edit that was not saved, as
  someone else changed the same field, has a bar of its own that says so, with "Copy your version" for a title or details
  and Dismiss; with no item open it is at the top of the page and names the item. So does one that says slate is not
  answering while edits wait for it.
- Overview: what needs attention: Ready to check (Send back, Mark done), In motion with its next step, Up next
  in the current milestone, Blocked items, Recent commits, and a side column with progress and milestones.
- Statistics (also from Home, for every project or a workspace's): first what waits, is stuck, blocked or untouched, as
  numbers; then what the most items wait for, two charts of the last twelve weeks (made and finished; open), how long
  items take, and the open ones by age, column, priority, milestone and tag. Every number is a button that opens its
  items under its section, and pressing it again closes them. The two chart colours are only the charts'.
- Roadmap: milestones in the project's order, the first unfinished one current, each with counts, a bar, its
  open items and its finished ones folded; a milestone's board button opens the board filtered to it.
- Issues: a planning page with Open / Closed tabs and one row per report: key, title, ×count, then reporter, origin and
  last seen in muted text. A row opens in place, one at a time, to its details, facts and actions (Accept…, Duplicate of…,
  Dismiss; Reopen when closed). Accept and Duplicate ask in place, Esc backs out to the button. After a decision a line
  above the list says what became of it, takes the focus and offers the next step (open the card, or undo).
  Open, with two or more: a checkbox before each row, and over the list a bar that stays in view while it scrolls, with
  Select all, Select from… (one reporter's) and Dismiss with the number selected. Undo opens exactly those again.
- Thread: the last block of an item's main column. Each message leads with its icon and kind, then author, age and key in
  muted text; an open question to the user sits on --st-selection with Answer… and Resolve without an answer. Note and
  Question open a field in place (Cmd/Ctrl+Enter sends; Esc closes it only while empty). Delete confirms inline.
  Its last line, muted, says whether agents may wait on the card and how many wake-ups are left, with Allow, Allow more or Turn off beside it.
- Messages: a page of the project, its thread under a page title, with Note and Question beside the title. One muted line
  says what it is for and what agents see of it. The sidebar has the open questions to the user on it, as beside All projects.
- Reviews: above the thread, only when there are some. One line says how the latest commit stands. A review leads with its
  verdict icon, who, and what they say ("says clear" is a reviewer's word, never an approval), the open count in accent,
  then commit, round, age and key in muted text; it unfolds to its summary and findings. A finding has a rule at its left,
  accent while open, and its severity, High in danger colour. Settled ones go muted and stay where they are.
- Waiting for you: on Home, above the projects, the open questions to the user, two lines of text each, then item,
  project, author and age; nothing at all while there are none. A click opens the item, or the project's Messages
  for one asked on the project itself, which has no item on its line.
  A project's Overview starts with its own ones, as a queue, without the project's name. How many there are in every project
  is beside All projects in the sidebar (an icon and a number in accent), beside the folded sidebar, where a click goes
  Home, and on the phone's navigation button; nowhere at zero.
- Workspace view: the workspace's items in motion and to test, across projects.
- Settings: sections Project, Workspace, Appearance, Agents & MCP, Shortcuts and About (the service, and the
  browser that draws HTML frames and makes PDFs, or how to get one). Statuses editor (drag to
  reorder, kind select, default, remap when removing a key in use), milestones order, workspace management. Workspace
  starts with New project: a name, and a repository folder that may stay empty ("No repository"); the palette's New
  project goes there. A project without a repository has no Architecture page, no File reference and none of the
  repository settings; its Repository folder field is empty until it gets one.
- Architecture and Artifacts: resource pages (PageSurface, ResourceHeader, Inspector). An open artifact takes
  the window with its own bar and a way back; its content is drawn in `.slate-island`, out of Strata's base rules.
- Empty board: "No items yet" with Create your first item. No matches: "No matching items" with Clear filters.

## Behavior

- All data via the REST API; SSE at /events triggers refetch of the visible project.
- Optimistic UI for drag and drop and quick edits, with rollback on error.
- Keyboard: n new item, / search, j/k navigate cards, e open drawer, 1..9 move to nth column,
  b add blocker, Esc close. ⌘K opens a command palette listing actions and items (M4 if time is short).
- State: React Query (TanStack) for server state, URL for view + project selection, localStorage for the
  last workspace, appearance, item layout and width, the rail, the board view, the folded sidebar and the version whose notice was dismissed.

## Implementation notes

- Vite + React 18 + TypeScript strict. CSS modules over Strata's roles; no inline style soup.
- Strata's screen stylesheet is scoped to `.st-index` and restyles bare `button`, `input`, `label`, `header`,
  `aside` … inside it. A CSS-module class wins over those rules; content Slate draws itself (Markdown, artifacts,
  editors) sits in `.slate-island` (`src/styles/island.css`), which undoes them.
- To update Strata: `node packages/ui/scripts/vendor-strata.mjs <path to a Strata checkout>`, then review the diff.
- @dnd-kit for drag and drop. react-markdown + remark-gfm + rehype-sanitize for details.
- Components small and flat: App, Shell (sidebar and rail), Board, Column, Card, Drawer, RefList,
  LinkPicker, MarkdownField, etc. Generic controls come from Strata, not from a local kit.
- Build output served by the Hono server from packages/ui/dist.
