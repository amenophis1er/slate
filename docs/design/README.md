slate is a developer tool used many times a day for a few seconds at a time. The interface
behaves like a well-made native utility: quiet, dense, precise, fast. Nothing on screen asks for
attention unless it is blocked, high priority, or about to be deleted.

## Voice

- Write for the person at the keyboard. "Move to In motion", "Add blocker", "No items. Press n."
- Sentence case everywhere, including buttons and column labels as typed.
- Short imperatives on controls. The control says what happens: "Delete item", then the item is gone.
  No confirmation modals; a destructive button confirms inline by changing to "Delete? Yes / No".
- Errors say what went wrong and what to do: "Changed elsewhere. Reload to see the latest."
- No emoji anywhere in the chrome. No exclamation marks. No toasts for routine saves.

## Color

- The ground is `bg`. Columns are `bg-subtle`. Anything that is an object you can pick up or open
  (card, drawer, input, popover) is `bg-elevated` with a `hairline` border in `border`.
- Text is `fg`, then `fg-muted` for structure (section labels, icons), then `fg-subtle` for
  metadata (tags, ids, times). Do not introduce a fourth gray. All text meets 4.5:1 in both themes.
- Status colour follows the column's kind, never its key, so renamed and custom columns colour
  correctly: `done` (blue) for done, `doing-fill` (orange) for active, `check-fill` (light orange)
  for review, `left` (gray) for backlog. Fills are for bars and dots; `doing` is the orange for text.
- A status is never colour alone. It always carries the column's own label or an icon. Where no
  column is in play (legends, totals) the kinds read "Done", "Doing now", "Ready to check" and
  "Not started".
- The done blue is also the `accent`: primary button, focus ring, selected segment, links, the
  "You are here" marker. Selected things sit on `accent-subtle` with `fg` text.
- Red (`danger`, and `warning` which equals it) is reserved for high priority, blocked and delete.
- Milestones are never a filled chip: they are outlined with a flag icon, so a milestone named
  "Backlog" can't be mistaken for the Backlog column. "No milestone" is dashed.
- Both themes are first class. Surfaces step up in lightness toward the viewer
  (`bg` < `bg-subtle` < `bg-elevated`) in both themes.
- Never use gradients, blur, glow, colored shadows or a colored left border as decoration.

## Type

- `Atkinson Hyperlegible Next` for the interface, `Atkinson Hyperlegible Mono` for anything a
  developer would copy: paths, shas, ids. Mono counts set `font-variant-numeric: tabular-nums`.
- The slashed zero stays in body text as well as mono. Atkinson Hyperlegible Next draws it slashed
  on purpose (0 and O never look alike, which is the point of the face), and the files we ship
  (`@fontsource-variable/atkinson-hyperlegible-next` 5.3.0) have no plain-zero alternate: their
  GSUB features are `ccmp frac pnum tnum kern mark mkmk`, with no `zero`, `ssNN` or `cvNN`, and the
  only zero glyphs are `zero` and its tabular `zero.tf`, both slashed. Patching in another face's
  zero through `unicode-range` would mismatch weight and metrics, so we don't.
- Sizes: 13 (`caption`, `label`, meta), 15 (`body`, the default), 17 (`heading`, item titles in
  lists), 20 (`display`, sections and the drawer title), 28 (`title`, page titles).
- `label` is sentence case as typed, in `fg-muted`. It marks a region; it is never a button.
- Titles clamp to two lines on cards and in the overview lists, and never truncate in the drawer.

## Space and shape

- Everything sits on the 4px scale.
- Radii: `radius-xs` milestone chips and keys, `radius-sm` controls, `radius-md` cards, rows and
  columns, `radius-lg` panels, drawer and popovers. `radius-pill` only for status chips and
  "You are here".
- Borders are `hairline` in `border`. Hover and focus on a card move the border to `border-strong`
  rather than adding a shadow.
- `shadow-drag` appears only while a card is lifted; `shadow-popover` only on floating menus; `shadow-paper`
  only under a document's sheet, which has square corners (2px) like paper.

## Overview

- The default view of a project. A summary line ("43 of 63 done (68%). You're on Housekeeping…"),
  the milestone ribbon, then "Doing now" (left out when empty), "Ready for you to check" with
  Mark done and Send back, and "Up next in <current milestone>": its not-started items, five at
  most, the rest on the Roadmap.
- The ribbon lists milestones in the project's order in equal segments, as many per row as fit,
  with "No milestone" last. The current milestone is the first with open items and is marked
  "You are here"; two or more finished milestones before it fold into one "N finished" segment.
  On narrow screens the ribbon scrolls sideways and starts at the current one.
- Commits: a card or roadmap row whose item has commits (attached, or mentioning its id) shows a
  `done`-blue commit glyph with the count; hover names the newest. Overview lists "Recent commits"
  with the items each one names. The index is polled every 30 s, since a commit sends no event.
- Board and Roadmap carry the same ribbon in a compact strip under the header, on one line. Clicking a
  milestone anywhere opens the Roadmap at that milestone, unfolding it if it is finished.
- The Roadmap is a vertical path: a filled node with a check for finished milestones, a ringed
  node for the current one, an empty node for the rest. Open items show; done items fold behind
  "Show N done".
- Mark done moves to the first done column; Send back moves to the first active column, or the
  first backlog column when there is none.

## Layout

- App shell: `header-height` header on `bg`, `sidebar-width` sidebar on `bg`, board area on `bg`
  with `space-6` padding. Columns are `column-width` wide and the board scrolls horizontally; columns
  never shrink to fit.
- Done is collapsed to a header by default and expands on click.
- The drawer slides in from the right at `drawer-width`, pushing nothing; it overlays the board
  and the board stays interactive.
- Left-aligned, edge to edge. No centered content, no max-width container.

## Motion

- 150ms ease-out for state changes, 200ms for the drawer. A card moved by another client animates
  from its old position to its new one in 200ms with no overshoot.
- `prefers-reduced-motion` turns every transition off.

## States

- Hover: `bg-hover` on rows and menu items; `border-strong` on cards. No lift.
- Focus: a `focus-ring` outline in `accent`, offset 2px, on every focusable element. Keyboard is
  a first-class input: `n`, `/`, `j`/`k`, `e`, `1..9`, `b`, `Esc`.
- Selected: `accent-subtle` fill with `fg` text. The card open in the drawer is selected.
- Blocked: a 2px dashed left edge in `warning` plus a lock glyph in the meta row. Hover shows the
  blocker titles in `caption`. This is the only time a card edge carries color.
- Dragging: `shadow-drag`, scale 1.01, cursor grabbing. The drop target is a 2px `accent` line
  between cards, never a ghost card.
- Empty: a single `caption` line in `fg-subtle`. No illustration, no button.
- Loading: nothing. Data is local; render when it arrives.

## Iconography

- Lucide, 16px, stroke 1.5, in `fg-muted` unless the icon carries state (`warning` lock,
  `danger` triangle). Icons are always beside a label or have a tooltip; an icon is never the
  only label on a primary action.
- Priority is a glyph, not a badge: `▲` in `danger` for high, `▲` in `fg-muted` for medium,
  nothing for low or none.

## Logo

- Three milestones on a rising path in a `done` blue tile: two passed (white), the last one a
  `doing-fill` ring, the "you are here" of the roadmap. It keeps its own colours in both themes.
- The source is `packages/ui/public/favicon.svg`; `Logo.tsx` draws the same paths for the header.
  After changing it, run `node scripts/icons.mjs` in `packages/ui` to regenerate `favicon.ico`,
  the home-screen PNGs (square tiles, the maskable one inside the 80% safe zone) and keep
  `manifest.webmanifest` in step.

---

Files in this folder: `tokens.json` is the token source of truth (light and dark), `mockup.html` is a
static interactive mockup of the app shell built on the same tokens (open it in a browser), and
`components/<Name>/preview.html` are per-component reference renderings with their guidelines in
`README.md`. The published design system lives at https://claude.ai/artifact/KkYynox8YwmTHTcWH6m6s9
and the mockup at https://claude.ai/artifact/5DV4s4dBUJgjWiehYKn5er.
