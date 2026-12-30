# pdf-wizard branch: where the work stands

Notes for picking the work up in another session or on another computer. They describe work in
progress on this branch; remove this file before the branch is merged for a release. What each
change does for people is in `CHANGELOG.md` under `## Unreleased`; what the app must do is in
`requirements.md`. This file is the context those don't hold: open items, decisions, and how
the work has been checked.

## Working agreements

- Port 7000 is the user's own dev server: never use, stop or restart it. Agents and other
  sessions run their own Vite on 7001 or higher (`npx vite --port 7001 --strictPort`).
- The user's pattern PDFs are patterns they bought. Read them locally only: never upload, send
  or paste their contents anywhere, and never copy them into the repository or its tests. A
  temporary copy for checking in the browser may go in the git-ignored `public/kernel/` folder
  and must be deleted afterwards.
- Delegated work goes to background agents rather than separate sessions.
- Commit or push only when the user asks; `main` takes releases only (see `agents.md`).

## How the importer is checked

`scripts/pdf-corpus.mts` reads a list of PDFs (kept outside the repository) the way the import
wizard does and prints each piece's outlines, markings and texts. Run it before and after a
change to the importer and diff the two outputs: no piece, outline or marking should be lost.
The last full run covered 53 patterns plus a 35-page print-at-home pants pattern with its
assembly map (5 across × 7 down). See the script's header for the list format.

## Open items

Canvas speed (WSP-2)
- Pan, zoom and hover move what is drawn instead of drawing again (`moveView`). A full redraw
  still costs about 190 ms on a big imported pattern (about 4,400 points and lines): selecting,
  editing, dragging a point, and the one redraw after a zoom. Options not yet chosen: draw only
  what is on screen (blank edges for a moment while panning), or update existing nodes instead of
  rebuilding them all.

Notches (SYM-5)
- Direction is a Flip direction button; new notches point into the piece. Which side is out of
  the piece is exact for imported notches (from the outline) but guessed from the sketch's middle
  for notches placed by hand, which is wrong on a concave edge.
- Slot notches are 2 mm wide and 10 mm long; double and triple notches are still 2.5 mm apart.

Import Pattern PDF (PCE-13)
- Darts are not a notation type yet, so they come in as lines (on their own sizes).
- Some patterns draw a slot notch as three paths; where a slot spans two outlines its top tick
  takes the neighbouring size.
- Patterns whose size legend dashes don't match their samples (a few of the test patterns) get
  no sizes from the legend; matching dashes roughly would help.
- Size guesses for layers step 1 doesn't tick as sizes (SML/MED/LRG, 1X–7X) and graded ring marks
  in one dress pattern were not checked by eye.
- Long marks drawn on one size's outline only stay on all sizes (deliberately cautious).

Symbol graphics editor (SYM-14)
- Old graphics whose stretch was set as a range (file versions 4 and 5) draw as before but don't
  carry that range into the new scheme until re-saved from the editor.
- Text along a curve isn't offered in the editor; it has its own text, not the main canvas's.
- A notch graphic imported or made before, drawn pointing down, opens pointing up after the turn
  onto the piece side; the Transform tool can rotate it back.
- In the editor, constraint badges are drawn above points and texts, so a label sitting under a
  cluster of badges is picked beside them, not at its centre. Badges that would land on another
  move to the nearest free spot (in the shared renderer, so on the main canvas too).
- A drawing not yet used in the project counts as unsaved work (PWA-6) but is not kept for crash
  recovery (PWA-7), and editing the graphic the project uses doesn't update the project until
  "Use in this project".

Other
- Piece notes don't print yet (PCE-14 partly done).
- A saved project of the big imported pattern had an SVG extent of tens of metres (its pieces'
  groups are scaled by 96): noticed, not looked into.

## Symbol graphics editor

The Symbol Graphics dialog draws with the app's own sketch model, solver, renderer and tools on
its own canvas (`src/ui/symbolEditorDialog.ts`, `src/model/symbolDesign.ts`, saved format checked
by `src/model/symbolDesignFormat.ts`). Each symbol type has fixed anchors (a notch's point, edge
and normal; a line symbol's start and end; a button's centre and circle) and its own
instructions. On save the drawing is solved a second time at a longer line or bigger button, and
each coordinate keeps its rate of change, so placing a symbol needs no solving.

- Tools: the main canvas's drawing, modify and constraint tools (not Project, Symbol, Dart, Image
  or the main text tool), with each tool's options card at the top of the side panel. Escape
  ends the tool and goes back to the pointer; it never closes the dialog (it is held back on the
  window while the dialog is open, as Chrome closes a dialog on a second Escape even when its
  cancel event is prevented). Keys typed while it's open are the editor's wherever focus is, and
  never reach the main canvas; Delete off the drawing deletes the selection. A dimension's
  right-click menu shows in the dialog (`showSelectMenu`'s host).
- Fill: filling any printed part of a closed shape fills the smallest loop of printed lines and
  curves through it (so an arrowhead with curved sides fills from its straight back).
- A line symbol's label has its own wording, printed on every symbol of that type that has none
  of its own.
- The Dimension tool (here and on the main canvas) takes a curve's control lines and tangent
  handles. A fit curve's tangent handle runs through its curve point at its middle, so pick the
  handle away from its middle. Constraint tools and the Dimension tool skip constraint badges when
  picking, so what is beside a badge can still be picked.
