# slate UI — design brief

Reference implementations, built on the same tokens, are at docs/design/: `tokens.json` (the token
source of truth), `README.md` (the brand book with usage rules), and `mockup.html` (an interactive
static mockup of the app shell: board, drawer, roadmap, light and dark). Match the mockup's look;
the brief below is the rationale.


The UI is a developer tool used many times a day for seconds at a time. It should feel like
a well-made native utility: quiet, dense, precise, fast. References for tone: Linear,
Height, Things 3, Raycast, GitHub's new project boards. Not a marketing site, not a dashboard.

## What to avoid (hard rules)

- No gradients, no glassmorphism, no blur backdrops, no glow, no colored drop shadows.
- No purple/violet/indigo default accent. No "AI product" look.
- No emoji anywhere in the chrome. Icons are a single consistent set (Lucide), 16px, stroke 1.5.
- No large radii. Max 6px on cards and inputs, 4px on chips, 8px on the drawer.
- No colored badges for everything. Color is reserved for: the single accent, priority high,
  blocked state, destructive actions. Everything else is neutral.
- No hero text, no illustrations in empty states, no onboarding tours, no toasts for routine saves.
- No skeleton loaders. Everything is local and under 50ms; render when data arrives.
- No generic card-on-card nesting. Cards live on a flat column background.
- No centered layouts. Left-aligned, full-width, edge-to-edge app shell.

## Foundations

- Typography: Atkinson Hyperlegible Next (@fontsource-variable/atkinson-hyperlegible-next) for the
  interface, Atkinson Hyperlegible Mono (@fontsource-variable/atkinson-hyperlegible-mono) for ids,
  paths, commit shas. Base 15px/22px. Sizes: 13, 15, 17, 20, 28 (see docs/design/README.md).
- Color and all other tokens are DEFINED in docs/design/tokens.json (copied from the published
  design system). Use exactly those names and values as CSS variables on :root, dark theme under
  `prefers-color-scheme: dark` guarded by `:root:not([data-theme="light"])` and again under
  `:root[data-theme="dark"]`. Do not invent new colors. Token names: bg, bg-subtle, bg-elevated,
  bg-hover, border, border-strong, fg, fg-muted, fg-subtle, accent, accent-fg, accent-subtle,
  danger, warning, success, shadow-drag, shadow-popover, space-1..8, radius-xs/sm/md/lg,
  header-height, sidebar-width, column-width, drawer-width.
- Spacing scale 4px. Column gutter 12px. Card padding 10px 12px.
- Motion: 150ms ease-out for state, 200ms for drawer. `prefers-reduced-motion` disables all.
  Card moved by an agent: FLIP-animate from old position to new in 200ms, no bounce.
- Focus: visible 2px accent outline offset 2px on every focusable element. Keyboard first.

## Layout

```
┌─────────────────────────────────────────────────────────────────────────┐
│ [workspace ▾]  project-name     Board · Roadmap · Workspace     ⌘K  ⚙ │  40px header
├──────────┬──────────────────────────────────────────────────────────────┤
│ projects │  BACKLOG 4    PLANNED 2    IN MOTION 1    TO TEST 0   DONE ▸ │
│ sidebar  │  ┌────────┐  ┌────────┐   ┌────────┐                        │
│ 220px    │  │ card   │  │ card   │   │ card   │                        │
│          │  └────────┘  └────────┘   └────────┘                        │
│          │                                                              │
└──────────┴──────────────────────────────────────────────────────────────┘
```

- Header: workspace switcher (popover list), project name, view segmented control, search (/), settings.
- Sidebar: project list, each row = name + small mono count of open items (every column but done),
  preceded by the count in motion (active and review columns) in --doing and a middot when it is
  > 0: `24` for a quiet project, `2·24` for a busy one; the tooltip spells it out ("2 in motion,
  24 open"). A project with nothing open reads a dimmed `0`. Blocked count in --warning if > 0. Collapsible to icons at narrow widths (< 900px).
- Columns: header is the `label` style (13px, sentence case) in --fg-muted + count. Column background
  --bg-subtle, no border, 6px radius. Done column collapsed to a header by default; click expands.
- Card: --bg-elevated, 1px --border, --radius-md. Title in `body` --fg, clamp 2.
  Second row (only if present): milestone chip (neutral, mono 11px), priority glyph
  (▲ for high in --danger, ▲ muted for medium, nothing for low/none), tags as plain text
  separated by middots in --fg-subtle, ref count as a paperclip icon + number.
  Blocked: 2px dashed left border in --warning and a small lock icon; hover shows blocker titles.
  Dragging: lift with 0 2px 8px rgba(0,0,0,.12) shadow and 1.01 scale, drop target shows a
  2px accent line between cards, not a ghost.
- Drawer: slides from the right, 520px, full height, --bg-elevated, 1px left border.
  Sections in order: title (editable), the next step for its status as buttons (Start; Ready to
  check and Mark done; Send back and Mark done; Reopen), Status / Milestone / Priority as labelled
  outlined selects (status with its kind dot, milestone with a flag), tags input, details
  (markdown; rendered by default when there is text, a click on it or Write edits it as plain
  text in the body font, saved on blur), refs list (type icon,
  label or target in mono, click opens file viewer or external link; a commit ref shows short sha in mono,
  subject ellipsized, date in mono-sm fg-subtle at the right, author and full sha on hover, and an
  unknown sha a "not found" caption; a commit from another project's repository in the workspace shows
  that project's name in mono-sm fg-muted before the date, and its path on hover), commits (discovered
  commits whose message mentions the item id, from every project repository in the workspace, newest
  first, same row with a "discovered" mono tag and an Attach action revealed on hover; empty: "No commits
  mention this item yet. Include its id in commit messages."), links (Blocked by / Blocks /
  Related, each with an item picker: type to search, Enter to add), footer with id in mono,
  created/updated times, delete (text button in --danger, confirms inline, no modal).
  Conflict: a 1-line bar at the top "Changed elsewhere. Reload" with a button.
- Roadmap view: milestone sections with a left-aligned heading and progress "3/8 done" in mono,
  items as compact rows (not cards) grouped by status kind. The path grows with the window up to
  1200px beside a 300px progress panel (left-aligned, like everything else); below 1100px the panel
  moves under the path.
- Workspace view: table-like rows across projects: project (mono), title, status, milestone.
- Settings: statuses editor (drag to reorder, kind select, default radio, remap dialog when
  removing a key in use), milestones order, workspace management, service status.
- Empty column: nothing. Empty project: one line "No items. Press n." in --fg-subtle.

## Behavior

- All data via the REST API; SSE at /events triggers refetch of the visible project.
- Optimistic UI for drag and drop and quick edits, with rollback on error.
- Keyboard: n new item, / search, j/k navigate cards, e open drawer, 1..9 move to nth column,
  b add blocker, Esc close. ⌘K opens a command palette listing actions and items (M4 if time is short).
- State: React Query (TanStack) for server state, URL for view + project selection,
  localStorage only for last workspace and theme override.

## Implementation notes

- Vite + React 18 + TypeScript strict. Tailwind is fine but tokens must be CSS variables and
  Tailwind config maps to them; do not use Tailwind's default palette names in markup.
  Alternatively CSS modules with the tokens. Either way, no inline style soup.
- @dnd-kit for drag and drop. react-markdown + remark-gfm + rehype-sanitize for details.
- Components small and flat: AppShell, Header, Sidebar, Board, Column, Card, Drawer, RefList,
  LinkPicker, MarkdownField, StatusSelect, etc. No "ui kit" folder of 40 generic components.
- Build output served by the Hono server from packages/ui/dist.
