RoadmapRow is the compact line used in the Roadmap and Workspace views instead of a card.

Use it inside a milestone section with a `heading` title and a mono progress count ("3/8 done").
The consumer provides the item title, status label, project name (Workspace view only), priority
and blocked flag. Rows are 32px, `body`, separated by `hairline` rules, hover `bg-hover`. Done rows
show a `success` check and `fg-subtle` title. Blocked rows show the `warning` lock before the title.

Rows never wrap; the title truncates with an ellipsis and the full title appears on hover.
