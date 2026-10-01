Header is the 40px bar across the top: workspace switcher, project name, view switch, search, settings.

The consumer provides the current workspace and project, the list of workspaces for the switcher,
the active view, and handlers. The view switch is a segmented control (`body-medium`, `radius-sm`,
selected segment on `bg-elevated` with a `border`). Search is a `Field` showing its `/` shortcut.
Settings is a `ghost` button. Nothing in the header is colored.

The header sits on `bg` with a `hairline` rule beneath it and never scrolls away.
