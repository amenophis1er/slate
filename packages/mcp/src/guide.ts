import type { ArtifactKind } from "@slate/core";

/**
 * How to write each kind of artifact: get_artifact_guide returns one. Kept out of the tool descriptions, which a
 * client may load into every session, whether or not it ever makes an artifact.
 */
const CDNS =
  "With the project's artifact_cdns on (list_projects shows it; only the user decides to turn it on), scripts, styles, images and fonts may also come from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com and Google Fonts, and nothing else.";

export const ARTIFACT_GUIDES: Record<ArtifactKind, string> = {
  markdown: `# markdown: a document

Content is GitHub-flavored markdown. Raw HTML is shown as text. At most 1 MB.

A fenced block marked mermaid is drawn as a diagram the user can zoom, pan and open full screen: flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, architecture-beta, gantt and Mermaid's other types. To show how something is built or flows in a note, add such a block to it; do not make a separate html artifact.

Change part of a long one with update_artifact's edits rather than resending it. When it must become something else (a web page), pass update_artifact the new kind with the whole new content, rather than making a second artifact: its key, links and history stay.`,

  html: `# html: one web page

Content is one self-contained page, at most 1 MB, shown in a sandboxed frame: CSS and JavaScript inline, images as data: URIs. The frame has no network access: no fetch, no storage, no way to reach slate. Give the page a light background of its own.

${CDNS} There is still no fetch. With it off, inline what the page needs, or ask the user to turn on "load from public CDNs" for the project.

Change part of a long page with update_artifact's edits rather than resending it. For several files, use kind site.`,

  site: `# site: a static web site of several files

For a built app, or pages with their scripts, styles and images. Content is JSON, up to 5 MB, text files as text and binary ones as base64 data: URIs:

{"entry": "index.html", "files": {"index.html": "...", "assets/app.js": "...", "logo.png": "data:image/png;base64,..."}}

- slate serves it at /sites/<key>/ in a sandbox that may load and fetch only its own files. ${CDNS}
- Link between its files with relative paths: a Vite build needs --base ./, and src="/assets/..." breaks.
- To upload a folder, run \`slate site push <dir>\` (--to <key> replaces a site, --personal puts it in the personal space).
- Change it with ops: put_file {path, content, or content_file to send one file from disk}, remove_file {path}, set_entry {path}.`,

  sheet: `# sheet: a table the user can edit

Content is JSON:

{"columns": ["Name", {"name": "Price", "type": "number"}], "rows": [["Tea", 4.5]]}

A column type is text, number or checkbox (inferred when left out). A cell is text, a number, true, false or null.

Change it with ops rather than resending it: they land beside the user's own cell edits. Rows and columns are numbered from 1, and a column may be given by name:
set {row, column, value}, append {rows}, insert {at, rows}, remove_rows {rows: [n]}, add_column {name, type?, at?}, remove_column {column}, rename_column {column, name?, type?}.`,

  canvas: `# canvas: a drawing the user can edit (Excalidraw)

Content is JSON, {"elements": [...]}. An element may be Excalidraw's short form:

{"id": "api", "type": "rectangle", "x": 0, "y": 0, "width": 180, "height": 70, "label": {"text": "API"}}
{"type": "text", "x": 0, "y": -40, "text": "Title"}
{"type": "arrow", "x": 180, "y": 35, "start": {"id": "api"}, "end": {"id": "db"}, "label": {"text": "reads"}}

- Types: rectangle, ellipse, diamond, arrow, line, text. Optional strokeColor and backgroundColor are CSS colors.
- An arrow joins two elements by id, so give every element an id.
- Lay elements out on a grid with room between them (x and y are pixels).
- Once the user has edited it, the elements come back in Excalidraw's full form.
- Change one element with update_artifact's edits rather than resending the drawing.`,

  design: `# design: a board of frames

For logos, icons, cards and page mockups. Content is JSON:

{"note": "a line on the whole board", "sections": [{"name": "Round 1", "note": "..."}], "frames": [{"name": "Roaster's seal", "content": "<svg ...>...</svg>", "note": "the idea in one line", "section": "Round 1"}]}

note, sections and a frame's note and section are optional.

## Frames
- A frame is an SVG (its size taken from width/height or viewBox) or a self-contained HTML page with width and height (a desktop page is 1280x900).
- Make one frame per idea, so the user can open one, iterate on it and branch from it.
- In an SVG, give the shapes a person would change a data-name (or id): it names them in the user's layers panel, where they can also reorder, rename and hide them.
- Frames render in a sandbox with no network, so fonts are system ones, unless the project has artifact_cdns on: then an SVG may load a Google Font with <style>@import url('https://fonts.googleapis.com/css2?family=...');</style>. Give a system fallback in font-family, which PNG downloads use.

## HTML frames
- The user views a page at desktop, tablet and phone widths (1280, 820, 390): make one page that adapts to all three with media queries, its menu collapsing on a phone, not a frame per screen.
- It opens as a working page, so make a prototype, not a picture of one: navigation switches between views in the page, menus and dialogs open, tabs, toggles and forms respond (scripts and styles inline).
- Write the text people see into the HTML itself and let scripts only show, hide and toggle it, not build it from data, so the user can edit every word in place.

## Building it
- Go step by step: create the board with the first frame or two, then add each next one with the add_frame op.
- Rather than pasting a long SVG, write it to a file and pass content_file: add_frame and update_frame take it in place of content.
- Results carry a picture of the frames as slate draws them, pages included; update_artifact's shows the frames it drew anew. Check your work there rather than rendering it yourself, and fix what looks wrong. read_artifact with draw: ["<frame>"] draws one frame larger, and with widths: [820, 390] a page at tablet and phone width too.
- Open a page's address (frame_urls) in a browser of your own only to try its interactions.
- slate draws pages with the Chrome, or other Chromium browser, on the user's machine. When there is none, the result says so: tell the user.

## Changing it, with ops
A frame is named by its id or its name.
- add_frame {name, content, kind?, width?, height?, parent?, section?, note?}: parent makes it a variant of that frame.
- update_frame {frame, content?, change?, name?, width?, height?, note?, section?, quiet?}: the old content is kept as an iteration the user can step back to; change says in a few words what this change does; note replaces the frame's one-line idea; quiet (hiding or showing a shape) keeps no iteration.
- duplicate_frame {frame, name?, iteration?}, remove_frame {frame}, choose_frame {frame, chosen?}, restore_iteration {frame, iteration}.
- set_section {name, note?, rename?, at?}, describe_board {note}.

Present the work as a designer would: a board note; a section for each round ("Round 1: six directions", "Round 2: B and F, refined", "Chosen: B2, tuned"), each with a line on what it is; frames of one round at the same size; a new section for each new round rather than appending to the first.

When the user says "this one", "it" or "make it rounder", call get_focus first.`,
};
