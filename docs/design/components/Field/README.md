Fields are text inputs, the search box, and inline selects that look like text until hovered.

Use `Field` for the drawer title (borderless, `display` size), details (monospace while writing),
tags, and the search bar. Inline selects (status, milestone, priority) render their value in
`body-medium` with a chevron and gain a `border` only on hover, so the drawer reads as a document
rather than a form.

Inputs are 28px tall, `radius-sm`, `bg-elevated`, `hairline` border that moves to `border-strong`
while focused in addition to the focus ring. Labels above fields use `label`. Helper and error
text use `caption`; errors are `danger` text, never a red border alone.
