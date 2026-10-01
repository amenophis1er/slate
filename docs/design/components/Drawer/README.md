Drawer is the item detail panel that slides in from the right over the board.

Use `Drawer` at `drawer-width` on `bg-elevated` with a `hairline` left border and no shadow. The
consumer provides the item with its refs and links, the effective statuses and milestones, and
save, move, link and delete handlers. Sections appear in a fixed order: title, status row, tags,
details, refs, links, footer. Section labels use `label`.

Everything edits in place: the title is a borderless `display` field, the status row is three inline
selects, details toggles between Write (mono) and Preview (sanitized markdown). The footer shows the
id in `mono-sm`, created and updated times, and the `danger` text button for delete with inline
confirm. A `conflict` from the server shows a one-line bar above the title in `caption` with a
Reload button.

The board behind the drawer stays interactive. `Esc` closes.
