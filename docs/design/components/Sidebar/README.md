Sidebar lists the projects of the current workspace with their active and blocked counts.

Use `Sidebar` at `sidebar-width` on `bg`. The consumer provides the project list with name,
active count and blocked count, the selected project, and the workspace actions. Rows are 28px,
`body`; the selected row is `body-medium` on `accent-subtle`; hover is `bg-hover`. Counts are mono
and right-aligned; a blocked count greater than zero shows in `warning` with a lock glyph.

Archived projects are hidden behind a "Show archived" row at the bottom. Below 900px the sidebar
collapses to a 48px rail with initials.
