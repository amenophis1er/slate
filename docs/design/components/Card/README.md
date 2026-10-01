Card is an item on the board: title, then one quiet meta row.

Use `Card` inside a `Column`. The consumer provides title, milestone, priority, tags, ref and link
counts, and the blocked flag with blocker titles. The card never shows details or status; status is
the column it sits in.

States: default, hover (border to `border-strong`), selected (`accent-subtle` fill, when open in the
drawer), blocked (2px dashed `warning` left edge, lock glyph), dragging (`shadow-drag`, 1.01 scale).
Only the meta row elements that have a value are rendered; a card with none has a single line.

Do not add avatars, status pills, progress bars, or a colored stripe for anything but blocked.
