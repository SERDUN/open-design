# Design boards

A design board is a `*.board.json` file in a project. It shows the project's
HTML pages, and the documents and sketches you add, on one canvas. The board stores layout only: positions,
sizes, device frames, notes, shapes, groups,
arrows and pages. Pages stay ordinary project
files, so editing a page never changes the board.

- Rules shared by the daemon, CLI and web app: `packages/contracts/src/api/boards.ts`
- HTTP routes: `apps/daemon/src/routes/project/boards.ts`
- CLI: `od board --help` (`apps/daemon/src/board-cli.ts`)
- Canvas: `apps/web/src/components/design-board/`

## Behaviour worth knowing

- **Saving is compare-and-write.** `PUT /api/projects/:id/board` takes the
  revision the edit was based on and answers `409` when the file has moved on.
  The canvas and the CLI then merge and retry, so parallel edits both survive.
  Undo takes back one change on top of the current board.
- **Where it is.** The Board tab next to Design Files opens `main.board.json`, or
  the project's first other board, and makes one with every page on first use.
  In a page's preview, Board is the third view next to Preview and Source and
  opens the board at that page.
- **Playing.** Play (Ctrl or Cmd+Enter) shows one screen at a time with working
  controls. Links to other pages of the project lead to their screens, arrows step
  through the board page in reading order. While a page is in use on the board, a
  link moves on to the linked screen. Pages report links and Escape as messages
  (`board-page-messages.ts`); only a plain project path is accepted.
- **Tweaks.** Controls a component page declares in `data-props` show in its
  editor while nothing is selected. Changing one rewrites its `default`.
- **Components.** What a `<dc-import>` became is picked as a whole and carries
  `data-od-component`; its look is changed in its own file. Copies made by a loop
  share one place in the source, so all of them are outlined.
- **Documents and sketches** (`.md`, `.sketch.json`, `.svg`) are added from the
  plus menu or with `od board add`, never by themselves. A card shows the file as
  it is now; a double-click opens the file in its own editor. Arrows, groups,
  duplicating and the PNG export work as for pages, the PDF holds screens only.
- **The board is the front page.** A project that has a board opens on it unless a
  tab was left open. A new board is laid out as the project's Claude Design
  `canvas.json`, of either generation; without one it takes the pages in rows and
  leaves out `index.html` or `project.html` when that is only a list of links
  (`apps/daemon/src/design/board-start.ts`). The plus menu lays an existing board out
  as a canvas in one undoable step, `od board create --replace` keeps a copy.
- **Links** (`type: "link"`) open another board of the project or another project.
- **Making a screen from a document or a sketch.** The agent gets the selected
  cards as attachments, a sketch together with a PNG of it, and the name of the new
  page. The board keeps a place for that page (`awaited`) with an arrow from each
  source, and the page appears there when its file is written.
- **What arrows mean to the agent.** When a page, document or sketch is attached to
  a task, from the board, a comment or the chat, the daemon adds the documents,
  sketches and notes that arrows connect to it, also through one another
  (`apps/daemon/src/design/board-context.ts`). Arrows between pages are a flow and
  add nothing. `od board related` prints the same list.
- **New pages join by themselves** unless `autoAdd` is off. A page removed from
  the board is listed in `hiddenFiles` and stays off until it is added by hand.
- **Variants** are named `<page>-variant-<n>.html` and are placed under their page.
- **At most 12 pages run at once.** On a larger board the rest are shown as pictures.
- **Tasks for the agent** carry the page as a file attachment, not as a preview
  comment. Comments limit the agent to one element, which would forbid variants.
- **Editing a page.** A double-click opens the page's elements in place, with
  layers and the same properties panel as the file preview. An element is saved
  when another one is selected or the page is closed; each save is one file
  version and one undo step. If the file changed meanwhile, the stored version
  wins and the page is reloaded with a notice.
- **Comments** are the project's ordinary preview comments, so the ones made on
  the board and in the file preview are the same list. Sent to the agent, a
  comment is limited to its element, unlike a task about a whole page.
- **Arranging.** A moved item settles on the edges and centres of its
  neighbours; Ctrl or Cmd places it freely, and a Ctrl/Cmd+click picks one
  member of a group. Duplicating a page copies its file.
  Shortcuts: Ctrl/Cmd+D duplicate, Ctrl/Cmd+G group, `[` and `]` send to back
  and bring to front, arrows move by 10, with Shift by 50.
- **Board pages** are separate canvases in one board. `pages` is empty until a
  second one is added; from then on every item has a `page`. New files join the
  page of their variant source or folder neighbours, else the first page. A
  screen is on one page at a time. Export covers the open page.
- **Import.** Importing a ZIP of a Claude Design canvas ("New project" → import,
  or `od board import`) makes a board: artboards, pages, titles, notes,
  rectangles, ovals, lines, arrows, pen strokes and sections. Pictures and link
  cards placed directly on the canvas are left out, and so is a stroke's rotation. Artboards stay `.dc.html` component pages
  and run on `support.js`, a small runtime written next to them when the ZIP has
  none (`apps/daemon/src/design/dc-page-runtime.ts`). It covers holes, `sc-if`,
  `sc-for`, `dc-import`, events and state, but not `x-import`.
- **Drawing.** Rectangles, ellipses, lines and text (R, O, L, T; Shift keeps
  them even), and for the canvas only arrows and freehand lines (A, P). On the canvas they are `shape` items of the board. While a page is
  being edited the same tools add ordinary elements to that page: absolutely
  positioned, inside the positioned section they were drawn over, or in the body.
- **Several elements.** Shift+click in a page, or Shift, Ctrl or Cmd+click in its
  layers. Grouped elements share a `data-od-group` name and stay where they are
  in the document, since a wrapper would break page styles. A click picks the
  whole group, a double click one element of it. Flipping sets `scale` and
  `translate`, so it does not touch `transform`. The board's shortcuts for undo,
  duplicate, group and delete work on elements while a page is being edited.
- **Export** makes a PNG of the board or the selection, a PDF with one page per
  screen, or a ZIP of the project. PNG and PDF are saved into the project. A PDF
  page is a picture of the screen with the words laid over it unseen, so the
  text can be selected and searched.
