Column is one workflow status on the board: a `label` header with a mono count, then cards.

Use one `Column` per effective status, in position order. The consumer provides the status label,
the item count, the cards, and whether the column is collapsed. A `done` kind column renders
collapsed by default: header only, with a chevron, expanding on click.

The column background is `bg-subtle` with `radius-md` and no border. The drop indicator while
dragging is a 2px `accent` line between cards. An empty column shows nothing below its header.
Columns are `column-width` wide and never shrink; the board scrolls horizontally.
