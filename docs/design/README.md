roadboard is a developer tool used many times a day for a few seconds at a time. The interface
behaves like a well-made native utility: quiet, dense, precise, fast. Nothing on screen asks for
attention unless it is blocked, high priority, or about to be deleted.

## Voice

- Write for the person at the keyboard. "Move to In motion", "Add blocker", "No items. Press n."
- Sentence case everywhere, including buttons and column labels as typed. Column headers are
  rendered uppercase through `label`, never typed in caps.
- Short imperatives on controls. The control says what happens: "Delete item", then the item is gone.
  No confirmation modals; a destructive button confirms inline by changing to "Delete? Yes / No".
- Errors say what went wrong and what to do: "Changed elsewhere. Reload to see the latest."
- No emoji anywhere in the chrome. No exclamation marks. No toasts for routine saves.

## Color

- The ground is `bg`. Columns are `bg-subtle`. Anything that is an object you can pick up or open
  (card, drawer, input, popover) is `bg-elevated` with a `hairline` border in `border`.
- Text is `fg`, then `fg-muted` for structure (column headers, section labels, icons), then
  `fg-subtle` for metadata (tags, ids, times). Do not introduce a fourth gray.
- `accent` is the only hue in normal use: primary button, focus ring, selected segment, the drop
  indicator line between cards, links. Selected things sit on `accent-subtle` with `fg` text.
- Semantic color is scarce and each has one job. `warning` means blocked and nothing else.
  `danger` means high priority or destructive. `success` marks done in the roadmap view.
  There is no "info" color; information is just text.
- Both themes are first class. Dark is not an inversion: surfaces step up in lightness toward the
  viewer (`bg` < `bg-subtle` < `bg-elevated`) in both themes, and `accent` lightens in dark so it
  stays readable, with `accent-fg` turning dark to match.
- Never use gradients, blur, glow, colored shadows or a colored left border as decoration.

## Type

- `IBM Plex Sans` for the interface, `IBM Plex Mono` for anything a developer would copy: paths,
  shas, ids, counts. Mono counts set `font-variant-numeric: tabular-nums`.
- Five sizes only: 11, 12, 13, 15, 18. `body` at 13px is the default for everything.
- `label` is always uppercase with its 0.06em tracking, in `fg-muted`. It marks a region
  (column, drawer section); it is never a button.
- Titles clamp to two lines on cards and never truncate in the drawer.
- Headings and the drawer title use `display` and `heading` with -0.01em tracking.

## Space and shape

- Everything sits on the 4px scale. Card padding is `space-2` vertical, `space-3` horizontal.
  Columns have `space-3` between them and `space-4` inside.
- Radii are small: `radius-xs` chips, `radius-sm` controls, `radius-md` cards and columns,
  `radius-lg` drawer and popovers. Nothing is a pill or a circle except the service status dot.
- Borders are `hairline` in `border`. Hover and focus on a card move the border to `border-strong`
  rather than adding a shadow.
- `shadow-drag` appears only while a card is lifted; `shadow-popover` only on floating menus.
  The drawer has a border, not a shadow.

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

---

Files in this folder: `tokens.json` is the token source of truth (light and dark), `mockup.html` is a
static interactive mockup of the app shell built on the same tokens (open it in a browser), and
`components/<Name>/preview.html` are per-component reference renderings with their guidelines in
`README.md`. The published design system lives at https://claude.ai/artifact/KkYynox8YwmTHTcWH6m6s9
and the mockup at https://claude.ai/artifact/5DV4s4dBUJgjWiehYKn5er.
