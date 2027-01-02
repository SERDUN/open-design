# Design boards

A design board is a `*.board.json` file of a Design Studio project. It shows the
project's pages on one canvas and stores layout only: positions, sizes, device
frames, notes, arrows and groups. Pages stay ordinary project files, so editing a
page never changes the board.

- Format and rules, shared by server and Studio: `shared/design-board.ts`
- HTTP routes: `shared/design-boards/http.ts`
- What a page gets so that the board can talk to it: `shared/design-board-page.ts`
- Canvas: `studio/src/design-board/`; where it meets Studio: `studio/src/design-board/host/`

Boards work for projects kept on this computer. The cloud keeps projects elsewhere
and refuses them.

## Behaviour worth knowing

- **Layout is not content.** Saving a board adds no version and leaves the
  project's revision alone, so an Agent that edits a page meanwhile gets no
  conflict. Going back to an earlier version leaves the board as it is. The file is
  part of ZIP exports and copies.
- **Saving is compare-and-write.** `PUT projects/:id/board` takes the revision the
  edit was based on and answers `409` when the file has moved on. The canvas then
  merges and retries, so parallel edits both survive. Undo takes back one change on
  top of the current board.
- **New pages join by themselves** unless that is turned off in the plus menu. A page
  removed from the board stays off until it is added by hand.
- **At most 12 pages run at once.** On a larger board the rest are shown as pictures.
- **Tasks for the Agent** go to the chat when the editor is open in one, otherwise
  they are copied as a brief to paste.
- **Editing a page.** A double-click opens the page's elements in place, with layers
  and a properties panel. An element is saved when another one is selected or the
  page is closed; each save is one version and one undo step. If the file changed
  meanwhile, the stored version wins and the page is reloaded with a notice.
- **Comments** are the project's own, so the ones made on the board and in the
  preview are the same list.
- **Arranging.** A moved item settles on the edges and centres of its neighbours;
  Ctrl or Cmd places it freely. Duplicating a page copies its file. Shortcuts:
  Ctrl/Cmd+D duplicate, Ctrl/Cmd+G group, `[` and `]` send to back and bring to
  front, arrows move by 10, with Shift by 50.
- **Export** downloads a PNG of the board or the selection, a PDF with one page per
  screen, or a ZIP of the project. A PDF page is a picture with the words laid over
  it unseen, so the text can be selected and searched.
- **Drawing.** Rectangles, ellipses, lines and text (R, O, L, T; Shift keeps them
  even). While a page is being edited the same tools add ordinary elements to it.
  Grouped elements share a `data-od-group` name and stay where they are in the
  document, since a wrapper would break page styles.
- **Board pages** are separate canvases in one board. New files join the page of
  their variant source or folder neighbours, else the first page. A screen is on one
  page at a time. Export covers the open page.
- **Import.** A ZIP or folder of a Claude Design canvas becomes a project with a
  board. Artboards stay `.dc.html` component pages and run on `support.js`, a small
  runtime written next to them when the source has none
  (`shared/design-boards/dc-page-runtime.ts`). It does not cover `x-import`. Pictures
  and link cards placed directly on the canvas are left out.
- **Where it is.** Board stands before the pages in the editor's header. Coming back
  from a page shows that page on the board.
- **Arrows and freehand lines** (A, P) are for the canvas only.
- **Playing** (Ctrl or Cmd+Enter) shows one screen at a time with working controls.
  Links to other pages lead to their screens, arrows step in reading order.
- **Tweaks.** Controls a component page declares in `data-props` show in its editor
  while nothing is selected. A component is picked as a whole and changed in its file.
- **Documents** (`.md`, `.svg`) are added from the plus menu, never by themselves.
  Studio has no sketch editor, so a `.sketch.json` from an import shows only its name.
- **A screen from a document.** The Agent gets the selected cards and the name of the
  new page. The board keeps a place for it until the file is written.
- **What arrows mean to the Agent.** Reading the project (`action=get`) also returns
  `boardConnections`: the documents and notes that arrows connect to each page.
- **The board is the front page.** A project that has a board opens on it. A new board
  is laid out as the project's Claude Design `canvas.json`; without one it takes the
  pages in rows and leaves out an index page that is only a list of links.
