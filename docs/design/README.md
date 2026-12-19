# slate design

slate is a developer tool used many times a day for a few seconds at a time. The interface
behaves like a well-made native utility: quiet, dense, precise, fast. Nothing on screen asks for
attention unless it is blocked, high priority, or about to be deleted.

The visual system is **Index**, from Strata, Slate's design system. Strata lives in a private repository; Slate
vendors a build of it (`packages/ui/src/vendor/strata`). This folder keeps what Slate itself decides:
`tokens.json`, which resolves Slate's CSS token names to Strata's roles, and the rules below.

## Voice

- Write for the person at the keyboard. "Move to In motion", "Add blocker", "No items. Press n."
- Sentence case everywhere, including buttons and column labels as typed.
- Short imperatives on controls. The control says what happens: "Delete item", then the item is gone.
  No confirmation modals; a destructive button confirms inline by changing to "Delete? Yes / No".
- Errors say what went wrong and what to do: "Changed elsewhere. Reload to see the latest."
- No emoji anywhere in the chrome. No exclamation marks. No toasts for routine saves.

## Color

- Paper (`--st-paper`) is for work: pages, cards, rows, the item panel. Surface (`--st-surface`) groups
  navigation and lanes. Lines are `--st-line`; input boundaries `--st-control`.
- Text is `--st-ink`, then `--st-muted` for secondary text and metadata. There is no third gray.
- Green (`--st-accent`) is for the primary action, the active context and focus. Selected things sit on
  `--st-selection`.
- Red (`--st-danger`) is reserved for high priority, blockers and destructive actions. A blocker pairs the lock
  icon with the blocking item's key.
- Status follows the column's kind, never its key, so renamed and custom columns read correctly: done and active
  in the accent (with different icons), review in `--st-review`, backlog neutral. A status is never colour alone.
- Milestones are never a filled chip: a flag icon and the name.
- Both appearances are first class. Documents, sheets, drawings and designs keep their own colours in both.
- Never use gradients, blur, glow or coloured shadows.

## Type

- `Atkinson Hyperlegible Next` for the interface, `Atkinson Hyperlegible Mono` for anything a developer would copy:
  keys, paths, shas, and for counts and shortcuts.
- The slashed zero stays in body text as well as mono. Atkinson Hyperlegible Next draws it slashed
  on purpose (0 and O never look alike, which is the point of the face), and the files we ship
  (`@fontsource-variable/atkinson-hyperlegible-next` 5.3.0) have no plain-zero alternate: their
  GSUB features are `ccmp frac pnum tnum kern mark mkmk`, with no `zero`, `ssNN` or `cvNN`, and the
  only zero glyphs are `zero` and its tabular `zero.tf`, both slashed. Patching in another face's
  zero through `unicode-range` would mismatch weight and metrics, so we don't.
- Sizes: 13 (mono, meta), 14 (labels), 15 (reading, the default), 18 (section headings), 27 (page and item titles).

## Space, shape, motion

- A 4px scale. Radii 4, 6 and 8px. Controls 34px, touch targets at least 36px.
- 150ms ease-out for state changes; `prefers-reduced-motion` turns transitions off.
- Shadows only while something floats (a dragged card, a menu) and under a document's sheet.

## Logo

- Lucide's Layers glyph, as Strata's Index uses it: in the sidebar it is the bare glyph beside the name, in the
  accent. Elsewhere (favicon, home-screen icons, the site) it is drawn white on a pine (`#176855`) tile, so it reads
  at 16px and keeps its colours in both themes.
- The source is `packages/ui/public/favicon.svg`. After changing it, run `node scripts/icons.mjs` in `packages/ui`
  to regenerate `favicon.ico` and the home-screen PNGs (square tiles, the maskable one inside the 80% safe zone),
  and update the copies in `site/src/index.html`.
