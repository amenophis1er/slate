Buttons are small and rare. Most actions on the board happen by drag, keyboard or inline edit.

Use `primary` once per surface at most (Add item in an empty project, Save in settings).
`secondary` is the default for everything else. `ghost` is for icon buttons in the header and
drawer. `danger` is a text button that confirms inline by swapping to "Delete? Yes / No"; there is
no modal. Buttons are 28px tall, `body-medium`, `radius-sm`.

The consumer provides the label and handler. Disabled buttons drop to 50% opacity and keep their
label; never hide a button because it is disabled.
