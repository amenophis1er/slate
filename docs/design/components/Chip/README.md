Chips carry item metadata inline on a card or in the drawer: milestone, tags, priority, ref count, blocked.

Use `Chip` for a milestone (mono, `radius-xs`, `bg-subtle` fill), plain `fg-subtle` text separated by
middots for tags, a glyph for priority, and a glyph plus mono count for refs and links. Only the
milestone has a fill; everything else is bare text so the meta row reads as one quiet line.

The consumer provides the text; the chip never truncates. Do not add colored fills or borders for
tags, and do not stack more than one row of chips on a card.
