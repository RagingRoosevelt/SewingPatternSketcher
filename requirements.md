# Requirements

Status: requirements describe functionality present in the app as of 2026-12-22, except sections
marked "not yet implemented".

## Platform

- **PLT-1 Browser app.** The editor runs entirely in the browser as a single-page app.
- **PLT-2 Native kernel.** Geometry, region finding and constraint solving run in a Rust/WebAssembly
  kernel (`crates/`). The app rejects a kernel binary whose API version does not match.
- **PLT-3 Themes.** Light and dark color themes; the choice persists in `localStorage`.
- **PLT-4 Storage fallback.** When stored settings are invalid or storage is unavailable, the app
  keeps working with defaults.

## Drawing

- **DRW-1 Points.** Place points.
- **DRW-2 Lines.** Two-point and midpoint lines.
- **DRW-3 Rectangles.** Two-point, center, three-point and rounded rectangles.
- **DRW-4 Circles.** Center-diameter, two-point, three-point, two-tangent and three-tangent circles.
- **DRW-5 Polygons.** Circumscribed, inscribed and edge regular polygons.
- **DRW-6 Arcs.** Centerpoint, three-point and tangent arcs.
- **DRW-7 Slots.** Center-to-center, center-point and overall straight slots; three-point-arc and
  center-point-arc curved slots.
- **DRW-8 Splines.** Fit-point and control-point splines, open or closed.
- **DRW-9 Ellipses.** Ellipses and elliptical arcs.
- **DRW-10 Text.** Text in a box or along a path (line, circle, arc, ellipse, elliptical arc or
  spline), with font family, bold, italic, height, character spacing, alignment, placement, fit to
  path and flips.
- **DRW-11 Line types.** Solid, construction, centerline, hidden, phantom and cutting-plane lines;
  toggle construction with X.
- **DRW-12 Reference images.** Place raster images with position, pivot, scale, aspect, angle and
  opacity.
- **DRW-13 Image trace.** Trace a raster image into sketch geometry.
- **DRW-14 Project.** Project host-model edges and points into the sketch as fixed external
  references; only the link is stored. Without a host, the same tool projects from a ghost
  (PCE-15).

## Editing

- **EDT-1 Select and drag.** Select and drag entities; directional box selection.
- **EDT-2 Delete.** Delete geometry and constraints, confirming when constraints are affected.
- **EDT-3 Trim.** Trim curves at intersections.
- **EDT-4 Extend.** Extend the clicked end of a curve; a shared vertex stays on the extended curve,
  an expression-driven length keeps measuring the original endpoints, and closing an arc into a
  circle keeps its radius dimension and tangencies.
- **EDT-5 Break.** Split a line or circular arc at the intersections bounding the clicked section;
  pieces share endpoints, lines stay collinear, arcs share center and radius, dimensions keep the
  original span and tangencies follow their contact points.
- **EDT-6 Fillet.** Round corners.
- **EDT-7 Chamfer.** Equal-distance, two-distance and distance-and-angle chamfers.
- **EDT-8 Offset.** Offset connected chains on one or both sides.
- **EDT-9 Mirror.** Mirror geometry about a line. Pick the line (any line or an axis) first; the tool
  then moves on to the geometry to mirror. Geometry selected before starting is that geometry.
- **EDT-10 Patterns.** Circular (full, partial, symmetric) and rectangular (one-direction or
  symmetric per axis) patterns, with suppression of individual copies.
- **EDT-11 Transform / copy.** Move, rotate, scale or copy a selection.
- **EDT-12 Undo / redo.** Undo (Ctrl/Cmd+Z) and redo (Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y).
- **EDT-13 Select other.** With the Select tool, a right click that does not drag (dragging still
  pans) opens a Select menu listing every element under the pointer, points first and nearest
  first: for picking one of several stacked elements, such as a dart point on its tip. Entries
  name the element's part in a symbol where it has one (dart point, dart tip, dart leg end).
  When a constraint is under the pointer, a section named for it can delete it (asking first, as
  the Delete key does, when it created geometry) and, for a dimension, switch it between imposed
  and reference (CON-4).

## Constraints and dimensions

- **CON-1 Geometric constraints.** Fix, coincident, point on object (line, circle, ellipse,
  spline), midpoint, horizontal, vertical, parallel, perpendicular, collinear, tangent (line-circle,
  circle-circle), concentric, symmetric, equal length and equal radius.
- **CON-2 References.** The origin and axes can be used as constraint references.
- **CON-3 Dimensions.** Distance (aligned, horizontal, vertical), point-to-line distance, angle,
  radius and diameter. Between two circles or arcs: center distance, clearance (gap) or outside
  span, cycled with Tab / Shift+Tab. A spline's control lines and tangent handles take dimensions
  like any line: a handle's length, its angle to another line, or a distance to its tip.
- **CON-4 Reference and soft dimensions.** Dimensions can be driven or reference-only. A new
  dimension that the rest of the sketch already sets comes in as a reference. The inspector
  switches a selected dimension between imposed and reference, as does the right-click menu on it
  (EDT-13). A reference measures the geometry and drives nothing; imposed again, it keeps the
  value it measures, so nothing moves. One the rest of the sketch sets stays a reference, and the
  user is told why. Making a dimension a reference drops its formula (undo brings it back).
- **CON-5 Expressions.** Dimensions accept expressions (e.g. `width / 2`).
- **CON-6 Parameters.** Named parameters with expressions and comments (Project → Parameters…,
  Ctrl/Cmd+P); editing one updates every dimension that uses it.
  While a parameter name is typed in an expression field, the rest of the best match shows faintly
  after the caret and every matching name is listed under the field. Tab or a click takes the
  highlighted name, the up and down arrows move through the list, and Escape closes it. A word
  right after a number (a unit, as in `5mm`) is not completed.
  Hovering a dimension whose value is a formula shows the formula in a tooltip.
- **CON-7 Live solving.** The solver updates the sketch while dragging geometry or changing a
  dimension.
- **CON-8 Degrees of freedom.** The footer shows remaining DoF; clicking it toggles motion arrows
  (purple for point motion, orange for adjustable radii).
- **CON-9 Inspector.** A sidebar inspector edits properties of the selected entity or constraint.
  Below it, collapsible lists (closed by default) show every primitive and every constraint, with
  their values; clicking an entry selects it, hovering a primitive's entry highlights it on the
  canvas, and each has a delete button. A dart (SYM-9) is listed
  as one primitive, not as its points and lines; clicking it selects all its parts, which stay
  separate elements that can be constrained and dimensioned one by one. It has no delete button.
  A constraint entry names the elements it ties together; hovering or focusing one highlights it
  on the canvas, and clicking it selects it.

## Snapping and inference

- **SNP-1 Geometry snaps.** Snap to vertices, segment and arc midpoints, curve intersections and
  circle/ellipse quadrants; placing a point there adds matching constraints. Existing vertices take
  priority.
- **SNP-2 Smart alignment.** Dashed horizontal/vertical guides from visible vertices and centers;
  clicking a guide adds Horizontal or Vertical.
- **SNP-3 Line inference.** Parallel, perpendicular and equal-length suggestions while drawing a
  line, accepted with click or Enter; locked values take priority.
- **SNP-4 Circle inference.** Concentric and equal-radius suggestions while placing circles and arcs.
- **SNP-5 Extension snap.** Start or end a line on a segment's dashed extension to add Point on Line.
- **SNP-6 Tangent snaps.** Tangent from an external point, from a point on the curve, and common
  tangents between two circles (internal or external).
- **SNP-7 Bypass.** Holding Ctrl (Cmd on macOS) bypasses snapping; snapping can be toggled off.

## Workspace

- **WSP-1 Grid.** Adaptive grid, toggleable. Its spacing is a round number of the display unit,
  and the axis labels are shown in that unit.
- **WSP-2 View.** Pan, zoom, and fit to the sketch or selection. Panning, zooming and hovering
  stay smooth on a big pattern (thousands of lines, as an imported PDF pattern has): while the
  view moves, what is drawn is moved and scaled to follow it, lines keeping their width, and it is
  drawn properly once the view stays put for a moment or the pan ends; hovering redraws the
  region fills only when the hovered region changes.
- **WSP-3 Display toggles.** Independently toggle closed-region fills, constraint badges and
  dimension labels.
- **WSP-4 New sketch.** Starting a new sketch asks for confirmation when unsaved content would be
  lost.
- **WSP-5 Help menu.** A Help menu opens one dialog with three tabs, bundled with the app so they
  work offline: About (what the app is, its source and license, and credits for the work and
  libraries it builds on), Changelog (CHANGELOG.md: each version's changes, major ones first) and
  Roadmap (ROADMAP.md: plans for the next versions, with a note that plans change). The header's
  GitHub button opens this project's repository.

## Files

- **FIL-1 Open.** Open a project or any SVG from a file picker or by dropping it on the canvas.
  Where the browser has its own open dialog (Chrome, Edge), it offers PD S.CAD patterns
  (`.pdscad.svg`, FIL-5) and SVG images as separate choices, patterns first; on a Mac, whose
  dialogs match only a file's last extension, SVG images come first. Other browsers show one
  dialog with every SVG. Import Pieces (PCE-9) offers pattern PDFs as a third choice.
- **FIL-2 Plain SVG import.** SVGs without Sketcher metadata import their supported shapes and
  paths as sketch geometry.
- **FIL-3 Round trip.** Exported SVGs embed the editable sketch (geometry, constraints, parameters,
  text, image references) and the saved view in metadata, and reopen fully editable.
- **FIL-4 Export.** Save (Ctrl/Cmd+S) as SVG with a choice of units (px, mm, cm, m, in, ft, yd;
  starting as the project's units, UNT-3), line width, and which layers are drawn in the SVG (solid
  geometry, engineering lines, region fills, reference images, dimensions and angles). The layer
  choice only affects what is drawn: the whole project is saved in the file either way. Line width
  and layers persist in `localStorage`. When the project has print layouts (PRJ-5), Arrange pieces
  chooses between a row (PCE-3) and one of the layouts: the pieces, each size group its own element
  (PCE-11), are placed and turned as that layout places them, and the SVG defines the layout's
  printed pages as Inkscape pages (whole sheets, margins included, numbered as the PDF numbers
  them; other SVG tools ignore them). The view box covers every page. The choice is saved with the
  project, so the next save starts from it; a layout that is removed falls back to a row.
- **FIL-5 Project files.** A project saves as `name.pdscad.svg`: to the operating system it is
  still an SVG (its thumbnails, previews and other SVG tools keep working), and the inner
  extension marks it as a project, for FIL-1's open dialog. Whatever name the file was opened or
  typed as, it saves with that extension, and the header shows the name without either. An editor
  embedded in a host exports plain `.svg` names.

## Units

Set under Project → Project Settings… → Units. Modify-tool parameter fields (offset, fillet, chamfer, pattern spacing)
are number inputs: they show and take decimals in the display unit, not fractions.

- **UNT-1 Supported units.** Lengths can be entered in inches (`in`, `inch`, `inches`),
  feet (`ft`, `foot`, `feet`), yards (`yd`, `yard`, `yards`), millimeters (`mm`), centimeters
  (`cm`) and meters (`m`).
- **UNT-2 Entered unit is kept.** Every typed measurement (dimension value, parameter, inspector
  field) is stored as typed, so `5 1/2 in` stays inches and is not saved as 139.7 mm (fraction
  input: UNT-9). A typed value without a unit gets the current display unit added when it is
  entered (`5` in inch mode is stored as `5 in`, `waist/4 + 1` as `waist/4 + 1 in`), so later
  display-unit changes do not change its meaning. A bare number in saved text means millimeters,
  so text typed in millimeters is stored unchanged. Geometry that was not typed (point coordinates, dragged or snapped sizes) is stored in
  millimeters.
- **UNT-3 Display unit.** A view setting chooses the unit used to show lengths (dimension labels,
  inspector fields, coordinates): inches, feet, yards, millimeters, centimeters or meters. Changing
  it changes only how lengths are shown, never the sketch geometry or the stored units of typed
  values.
- **UNT-4 Saved with the project.** The display unit and its format settings (UNT-6 to UNT-8,
  UNT-10) are saved in the file's Sketcher metadata and restored when the file is reopened.
  A new sketch starts with the user's last-used display settings, kept in `localStorage` and
  starting at inches.
- **UNT-5 File format.** UNT-2 and UNT-4 change the file format: [file-schema.json](file-schema.json)
  must be updated and `SKETCH_FILE_VERSION` incremented. The next version is 3, because the
  loader already accepts 2 as a legacy number. The file loader (FMT-1) upgrades older files,
  treating every stored length as millimeters entered in millimeters, with millimeters as the
  display unit.
- **UNT-6 Feet format.** In feet display mode only, a setting chooses decimal feet (`3.375'`) or
  feet, inches and a fraction (`3' 4 1/2"`).
- **UNT-7 Inch format.** In inch display mode only, a setting chooses decimal inches (`4.5"`) or
  whole inches and a fraction (`4 1/2"`).
- **UNT-8 Fraction precision.** When a fractional format (UNT-6 or UNT-7) is chosen, a setting
  chooses the fraction lengths are rounded to: 1/4", 1/8", 1/16" or 1/32". Fractions are shown
  reduced (`1/2"`, not `8/16"`), and a zero fraction is left off (`4"`).
- **UNT-9 Fraction input.** Inch and foot lengths can be entered as decimals (`4.5in`) or with
  fractions: a whole number and a fraction separated by a space (`4 1/2in`, `4 1/2"`), a fraction
  alone (`3/8in`), and feet with inches (`3' 4 1/2"`, `3ft 4 1/2in`). `'` and `"` are accepted
  as feet and inch marks. A hyphen is always subtraction: `4-1/2"` is 4 minus 1/2 inch. Fraction
  input works in expressions and is not limited to the rounding precision of UNT-8.
- **UNT-10 Decimal precision.** In any decimal format, a setting chooses the number of decimal
  places shown, default 3. Trailing zeros are dropped.

## Print

File → Print PDF…. The PDF always holds solid geometry; region fills, dimensions (with their
arrowheads), construction lines and each engineering line type are optional, chosen under Draw
(PRT-1). Not yet done: reference
images are not printed (the SVG export links them by file name, so the PDF would have to embed the
image data itself).
Since print layouts (PRJ-5), the page map and placement (PRT-4, PRT-5) live in the layout editor,
and poster mode prints the chosen page size's layout.

Reference for the tiling interface: the Poster Tiler page (`theodorelindsey_io/apps/poster_tiler.html`).

- **PRT-1 Printable PDF.** Export the sketch as a PDF at true scale (1:1 in sketch millimeters), as
  vector geometry. Line types and layer choices follow the SVG export (FIL-4). Construction geometry
  is left out unless Draw → Construction lines is on; then it prints dashed and thin. Draw also
  has a checkbox per engineering line type: fold lines, stitch lines, centerlines, hidden lines,
  phantom lines and cutting plane lines. Fold and stitch lines are on by default and the others
  off; the choice is saved with the project, like the rest of Draw. Leaving a line type out never
  moves a piece: the layout places each piece with all its line types (PRJ-5). Spline
  handles and the coordinate axes never print.
- **PRT-2 Output modes.** The print dialog's page size choice always starts with full size (one
  page sized to the sketch, for plotters and print shops), followed by the project's page sizes
  (PRJ-4), each printing its tiled layout (poster mode). A project starts with no page sizes; until
  one is added the dialog says that tiled layouts can be added in Project → Print Layouts….
  Everything that changes the layout (orientation, margins, joins and overlap width) is set in the
  layout editor; the print dialog only chooses what is printed: sizes, pieces, overlap shading,
  cut lines, alignment marks, join labels and the scale box. Its Draw options never move a piece
  or change the pages (PRJ-5); at full size the page grows to hold everything drawn.
- **PRT-3 Page setup.** Poster mode offers the project's page sizes (PRJ-4); orientation
  portrait, landscape or "fewest pages" (picks whichever needs fewer pages); and a margin on each
  page edge, in inches or millimeters. The sketch stays inside the margin; labels and marks print
  in it.
  A page of the grid that no piece touches is not printed; the printed pages are numbered in
  reading order, and the page map leaves the empty ones out (nothing is drawn for them).
- **PRT-4 Page map.** A page map shows the page grid with numbered pages and the sketch on top, and
  updates live as settings change. A caption gives the page count (across × down), orientation,
  paper and join type.
- **PRT-5 Placement.** Pieces start in a row from the first page's corner. Drag them on the page
  map, or select one and use the arrow keys (Shift for bigger steps) and R to rotate it; Line up all
  pieces resets their places. The grid grows or shrinks to the fewest pages that hold the sketch at
  its current place, and a dragged place is kept when the grid is redrawn.
  Shift-click picks more than one piece (Shift-click again drops one; Ctrl+A or ⌘A picks all, a
  click on empty map picks none); dragging any picked piece moves them all, and so do the arrow
  keys. The 90° buttons and R (Shift+R the other way) turn each picked piece about its own box's
  center. With one piece picked, an angle slider (−180° to 180°) turns it to any angle in steps
  chosen beside it (0.1°, 0.5°, 1°, 5°, 15° or 45°); while it moves the pages hold still, as in a
  drag. Align is always shown, greyed out until two or more pieces are picked. With two or more
  picked, Align lines up their boxes' left edges, centers or right edges
  across, or their top edges, centers or bottom edges down, on the box around them all; with three
  or more it also spaces them evenly across or down, the outermost two staying put.
- **PRT-6 Joins.** Choose overlap (with an overlap width, and optional shading of the strip the
  next page covers) or trim and butt. Optional dashed cut lines. In a tiled layout only joins a
  piece crosses (its box covers both pages) get shading, cut lines, alignment keys and join
  labels; pages that need not be joined there show none.
- **PRT-7 Alignment marks.** Optional alignment keys, by default at a quarter and three quarters
  along each join; in the layout editor each key can be dragged along its join, right-clicking it
  removes it, and right-clicking a page adds one on the page's nearest join (saved per layout).
  Keys are crosshairs, diamonds whose halves meet across a trimmed join, or circles; plus join labels
  naming the neighboring page numbers, and a scale box on each page to check the print scale: a
  white square labeled with its size. Sizes come in pairs, 1 in / 2.5 cm, 1 1/2 in / 4 cm,
  2 in / 5 cm and 4 in / 10 cm; the PDF prints the one for the layout's unit, and the layout
  editor draws both on one center and labels both (the size in the project's units solid, the
  other dashed). In the layout editor each
  page's box can be dragged anywhere on the page's printable area, and right-clicking it chooses
  its size or removes it from that page; right-clicking a page without a box adds one
  there; unmoved, it sits at the bottom left, clear of the overlap, 2 in / 5 cm. A full-size print keeps a scale bar (1 in or 20 mm) in its margin.
- **PRT-8 Preview and instructions.** Show a preview of the PDF before download, with assembly
  instructions that include printing at 100% (actual size), not "fit to page".
- **PRT-9 Offline.** PDF generation runs locally with no network access, using the bundled
  `pdf-lib` dependency (approved 2026-12-22), never a CDN copy.
- **PRT-10 Saved print settings.** Print settings (output mode, paper, orientation, margin, units,
  join type and overlap, marks and labels, and the sketch's place on the pages) are saved in the
  file's Sketcher metadata and restored when it is reopened. Files without them open with default
  print settings. The new field must be added to [file-schema.json](file-schema.json).

## Offline and install

Done except PWA-5. Recovered work (PWA-7) lacks reference images, as a saved file does: they are
relinked with Replace Image. PWA-5: the app has no routes yet, and it is built with relative asset paths, so a deep
link below the app's folder would not find its assets. Add routing and an absolute base together.

- **PWA-1 Offline.** After the first visit the whole app (HTML, scripts, styles, WASM kernel,
  fonts, icons) is precached by a service worker and works with no network connection.
- **PWA-2 No runtime fetches.** The app makes no server calls and loads nothing from a CDN at run
  time. The only exception is a user-initiated download from a resource repository.
- **PWA-3 Installable.** A web app manifest (name, icons, theme color, standalone display) lets
  the app be installed from the browser and launched as its own window.
- **PWA-4 Update prompt.** When a new version is deployed, the app shows a prompt to reload into
  it. It never reloads on its own, so unsaved work is not lost.
- **PWA-5 Clean URLs.** History-mode routing with clean URLs. Deep links work through SPA
  fallbacks: `docs/404.html` copy of `index.html` (GitHub Pages), `try_files` (nginx), and the
  service worker's `navigateFallback` (offline).
- **PWA-6 Unsaved work.** The app warns before discarding unsaved changes: closing or reloading
  the tab, opening another file, and starting a new sketch (WSP-4). A symbol drawing in Symbol
  Graphics… changed since it was last used in the project or saved to the library counts as
  unsaved work too.
- **PWA-7 Recover unsaved work.** Unsaved changes are kept in `localStorage`
  as the user works (drawing changes and settings saved with the file, such as print layouts and
  print options), in the same format as a saved file, so a crash, a closed tab or an update
  reload does not lose them. On the next start the app offers to restore them or discard them.
  Saving, opening a file or starting a new sketch clears the stored copy. If storage is full or
  unavailable the app keeps working and says that recovery is off.

## Project settings

Done except PRJ-6. Page sizes, print layouts and the pattern info box (PRJ-7) are edited in Project → Print Layouts…, a full-window editor;
the print dialog's Arrange pieces… button opens it on the chosen page size, and the editor's Print
PDF… button goes the other way: back to the print dialog it was opened from, or into it on the page
size last shown. The editor looks like the print dialog: the same side panel of fieldsets beside the
map, and its Close and Print PDF… buttons at the foot.

- **PRJ-1 Project menu.** A Project menu in the header holds the settings that belong to the whole
  file. Its first item, Project Settings…, opens one dialog with a Units section (moved from
  View → Units…, UNT-3 to UNT-8), seam allowance (PRJ-3), page sizes and their print layouts
  (PRJ-4, PRJ-5) and sizes (SIZ-1 to SIZ-4, SIZ-7).
- **PRJ-2 Saved with the file.** Project settings are saved in the file's Sketcher metadata. The
  user's last units choice still seeds a new sketch (UNT-4).
- **PRJ-3 Seam allowance.** A project setting gives the default seam allowance, a length in the
  display unit (default 5/8 in, or 1.5 cm when the display unit is metric). It is available in
  expressions as the built-in parameter `seam_allowance`, and it is the default distance of the
  Offset tool. Changing the setting updates every expression that uses it.
- **PRJ-4 Page sizes.** The project lists the page sizes it supports: any of the standard sizes
  (Letter, Legal, Tabloid, A4, A3, and A0 for plotters) and custom sizes the user defines by width
  and height. Each supported page size has its own print layout (PRJ-5).
- **PRJ-5 Print layout per page size.** For each supported page size the user arranges the pattern
  pieces on that size's multi-page tiling: a page map like PRT-4 shows the page grid and every
  piece, and the user drags or rotates pieces to place them relative to each other and to the
  pages. The grid grows to the fewest pages that hold all placed pieces; while a piece is being dragged
  the pages and the map's scale hold still, and they change only when the drag ends. Each layout keeps its own
  orientation, margins and join settings (PRT-3, PRT-6); with overlap joins the map shades the
  overlap strip wherever a piece crosses from one page to the next. A Show margins toggle draws
  each whole sheet behind its printable area, so the margins show; it is a view choice and is not
  saved. The map zooms with the scroll wheel about the pointer and pans with the middle button;
  Fit shows the whole grid again. Each piece's name prints on the piece, upright (18 pt Helvetica by default); on the map it shows at its print
  size and can be dragged anywhere inside the piece's box, and right-clicking it picks its font
  (Helvetica, Times or Courier) and size (12 to 72 pt); spot, font and size are saved per layout.
  What Print PDF's Draw options add never moves a piece or changes the pages: pieces are placed,
  and the grid, its printed pages and its joins (overlap shading, keys, labels) are worked out, by
  each piece's layout box, which leaves out its dimensions and construction lines. Region fills lie
  inside their pieces. A Show dimensions toggle (a view choice, on when dimensions print) draws
  each dimension where it prints; drag one to move it, saved per layout in the piece's own frame,
  and right-click it to put it back. A dimension that would print off the printed pages is moved by
  the least onto the nearest printed page, on the map and in the PDF. Construction lines that run
  off the printed pages are drawn on the map, and Print PDF warns which pieces they are on and
  suggests making room in Arrange pieces….
  Each page size is a chip with a
  trash button to remove it. Layouts are saved with the file, and the
  print dialog starts from the layout of the chosen page size, so a pattern prints the same way
  every time.
  The page map gets most of the window (a full-size editor, not a panel squeezed beside the
  settings), so pieces and pages are big enough to place precisely; the print dialog's current
  page map is too cramped for this.
- **PRJ-6 Placed artwork.** Not yet implemented. The user uploads SVG files (branding, a logo, a
  cover) to the project and places them on print layout pages in the layout editor, moved and
  sized like a scale box; they print on those pages at that size, as vectors. The SVG is
  untrusted: it is cleaned of scripts, links and external references before it is shown or
  saved, and it is stored in the file.
- **PRJ-7 Pattern info box.** The layout editor's Pattern info section holds the pattern's own
  text, written in the Markdown subset of the Help pages (# headings, **bold**, *italic*, - lists,
  with one indented level), and a legend whose parts are turned on one by one: the size legend
  (each printed size's line style and color with its name, SIZ-5), the page count (with the grid,
  as "6 pages · 3 across × 2 down") and an overview map (the printed pages, numbered in their
  corners, with each piece's box and name on them). More legend parts can join later. The text and
  legend are the project's, the same on every page size; the box shows once either has something
  in it. Each layout keeps the box's place: a page (the first page by default, top left) and its
  width (90 mm by default, set in the section). It is dragged on the map onto any page, even one no
  piece is on or past the grid's last row or column: that page then prints, as a piece's would,
  and the grid grows to hold it (while it is dragged the pages hold still, as for a piece). It is
  kept inside its page's printable area, and counts only on its own page, not in a neighbor's
  overlap strip. It is picked like a piece: Shift-click adds it to the selection, Ctrl/Cmd+A takes
  it too, the arrow keys nudge it, and Align and Space evenly line it up with the pieces picked
  (as an unturned box). The map draws it as the PDF prints it: both lay it out the same way, with
  the PDF's Helvetica fonts, and a character those fonts lack prints as "?". Print PDF's page
  count, the PDF and Save's layout pages (FIL-4) all count its page, and Save draws it there.
  Tiled prints only; when the box shows the size legend, the first page's one-line legend is left
  out. Saved in the file with the print layouts.

## Pattern pieces

Done except PCE-12, PCE-13 and PCE-14. Switching pieces starts a new undo history.

- **PCE-1 Several pieces per file.** A file holds any number of named pattern pieces (for example
  Front, Back, Sleeve, Facing). A new sketch starts with one piece.
- **PCE-2 One group per piece.** Each piece is exported as its own SVG `<g>` group, with the piece
  name as its label, so other tools (Inkscape, a cutter, a marker program) see the pieces apart.
- **PCE-3 Own coordinates, lined up on export.** Each piece is drawn in its own coordinate frame.
  The SVG export lines the pieces up left to right in list order, tops level, 20 mm apart, worked
  out afresh on every export, so pieces never overlap however they grow and there is nothing to
  place by hand (placing pieces on pages is the print layouts' job, PRJ-5), unless Save is set to
  arrange them as a print layout does (FIL-4). Files keep a
  `placement` per piece for compatibility; it is no longer used.
- **PCE-4 Saved view per piece.** Each piece keeps its own saved view (pan and zoom), so switching
  to a piece shows it as it was last edited.
- **PCE-5 Piece list.** A list in the sidebar shows the pieces; from it the user adds, renames,
  duplicates, deletes, reorders and switches pieces. Editing works on the active piece; the other
  pieces are not shown (to see one alongside, add a ghost, PCE-10).
- **PCE-6 Parameters are shared.** Parameters (CON-6) belong to the project, so one measurement
  such as `waist` drives every piece. Constraints connect geometry within one piece only.
  Renaming a parameter updates every formula that uses it, in every piece.
- **PCE-7 Printing pieces.** The print dialog prints the pieces as the chosen page size's layout
  places them (PRJ-5), all of them or chosen ones. Each page names the pieces on it.
- **PCE-8 File version.** Pieces, sizes and pattern symbols (SYM) change the file payload: they
  need file version 4 and [file-schema.json](file-schema.json) updates. The upgrade from version 3 puts the whole sketch in
  one piece named "Piece 1", on all sizes, with no size range defined.
- **PCE-9 Import pieces from another file.** File → Import Pieces… reads another project file and
  lists every piece in it (a file from before pieces, version 3 or earlier, counts as one piece);
  the user picks which to bring in. Each chosen piece is added as a new piece with its geometry,
  symbols and saved view, its name numbered if
  taken. Like the other piece actions it is not undoable (pieces keep their own undo histories).
  Differences are resolved by fixed rules for now: parameters the project lacks are added, and a
  parameter both files define keeps the project's definition; sizes are matched by name, and
  elements only on sizes the project lacks go on all sizes. The user is told what was kept or
  changed. Open question: let the user choose instead of these rules.
- **PCE-10 Ghost pieces.** While editing a piece the user can add a ghost of another piece: a
  dimmed copy of it that cannot be selected or edited (the Project tool picks from it, PCE-15),
  placed by X, Y and rotation in the edited piece's own frame, for
  example to line up matching seams. A piece can have several ghosts. Ghosts follow later changes
  to the piece they show, are saved in the file's metadata with the piece being edited, and are
  never part of any output (SVG artwork, PDF). Deleting a piece removes its ghosts. Beside each
  ghost's remove button, an eye button hides it and shows it again: a hidden ghost keeps its
  placement and is saved as hidden, is not drawn, and cannot be projected from (PCE-15), though
  what was projected from it keeps following it.
- **PCE-15 Project from a ghost.** The Project tool (DRW-14) is available whenever the edited
  piece has a ghost: the user picks a point, line, circle, arc or spline of a ghost to project it
  into the piece; ellipses are not projected.
  Projected geometry is the piece's own, held where its source is by a projected link.
  - *Shown as a constraint.* The link is listed with the constraints (CON-9), naming the piece and
    element it comes from, and badged on the canvas like one; hovering it highlights it and
    clicking it selects it.
  - *Not negotiable.* The solver does not weigh the link against other constraints: it holds the
    geometry exactly where the source is, as Fix holds a point. A constraint, dimension or drag
    that would need the geometry to move is refused, never the link.
  - *Live.* The geometry follows later changes to the source piece, solved at the active size
    (SIZ-8), so a projection grades with its source, and follows the ghost while that exists
    (moving the ghost moves it). Each link keeps the ghost's placement and the source's last
    shape, so removing the ghost changes nothing.
  - *Line types.* A projected line, circle, arc or spline takes its source's line type (DRW-11:
    solid, construction, fold, stitch and the rest; a spline's is solid or construction) and
    follows later changes to it, until its line type is changed in the edited piece, which keeps
    that one. Projecting in construction mode (X) makes it construction, which does not follow
    either. The link's "Line type follows the source" checkbox in the inspector makes it follow
    again.
  - *Removing the link.* Deleting the link leaves the geometry where it is, as ordinary
    geometry; deleting the geometry deletes its link.
  - *Removing the source.* An edit that would remove an element another piece projects from
    (Delete, Trim, Break, deleting the piece) warns first, naming the pieces that project it.
    Trim and Break warn whenever they cut a projected element, though one that keeps its id
    stays linked. If
    the user goes ahead, the projection keeps its last shape, still held there, and its link
    shows as unlinked; deleting the unlinked link frees the geometry. An undo that brings the
    source back links it again.
  - A projection of a projected element takes that element's stored shape, so pieces cannot
    depend on each other in a loop.
  - Links are new to the file payload: file version 6 and [file-schema.json](file-schema.json)
    updates.
- **PCE-11 Size groups in print layouts.** In a project with sizes, the pieces panel sets how the
  active piece's sizes print as layout elements: all sizes as one element, nested (the default);
  each size as its own element; or groups of sizes the user makes, each one element (a size in one
  group only; a new size joins the first group). Each element is placed in print layouts like a
  piece, and the first keeps the piece's existing places. For every group of two or more sizes an
  Arrange editor shows its sizes overlaid, in their colors, and the user drags a size to place it
  against the others: it snaps vertex to vertex, or else a straight edge onto the line of a
  parallel edge of another size (co-linear), with a guide showing the snap. Nest all puts them
  back. The arrangement is saved with the piece and printed. Not yet: rotating a size within its
  group.
- **PCE-13 Import pieces from a pattern PDF.** So a user can alter a PDF pattern they own (for
  example with future fit wizards that guide fit changes), File → Import Pieces… also reads a
  vector PDF pattern, read here and never sent anywhere, through an import wizard, also opened
  from File → Import Pattern PDF…. A PDF encrypted against editing or copying that opens without
  a password (RC4 or AES, the standard security handler) is read too; one that needs a password
  to open, or can't be read, is refused with a message saying why. A file whose pages are taped
  together into sheets (a copy-shop file whose pieces run from page to page, or a print-at-home
  file of many small pages) is read as those sheets, each path and text once: pages that draw the
  same paths, shifted by about a page's width or height, are tiles of one sheet, as each page
  draws whole every path that crosses it. A text two pages split into runs differently, lines
  they group into paths differently, or a line one page fills as well as strokes (a fill that
  covers nothing is no fill), come in once, and a piece as big as a page that crosses
  pages (a waistband) is not taken for a page's frame. What each page draws in one place on
  itself to be taped to the others (its frame, the halves of alignment marks, scissors, its page
  number, the labels naming its joins) is not part of the pattern: a path or text that at least
  two of a sheet's pages, and a quarter of them, draw at the same place on their page. Step 1
  draws it faintly; it is no piece's marking in step 3 and is not imported. Step 1 says which pages were put together,
  and warns
  when a page's drawing carries on over an edge with no page beside it (not for page frames,
  tiling guides, hairlines or artwork far off the pages). The user can then say how the pages
  fit, as the pattern's assembly map shows them: rows of page numbers, gaps, sheets, and a rough
  overlap; each page is moved to line up with what it shares with the pages beside it, and
  Automatic goes back to fitting the pages by themselves. Done except: darts and cut lines in steps 3 and 4; notes come
  in as plain text on their piece until PCE-14 exists; profiles and curves. Each size keeps the
  line style (dash pattern) its outlines have in the PDF (SIZ-5).
  1. *Layers.* The PDF's layers are listed beside the page drawn in them, sizes in their size
     colors; the user confirms which are sizes, prefilled from names like XS, M, 2XL or 36, and
     can hide layers to inspect the others. Other layers are drawn on all sizes. A PDF that draws
     every size on one layer (or has no layers) and tells them apart by line style has its sizes
     read from its size legend: each size's name beside a short line in its style, the legend
     maybe split over pages or in another of the pattern's files. Each size's lines then become
     a layer of that size, listed with the others; a size whose style is the sheet's plain line
     keeps its lines with the rest, and its outline is the one in that style in each piece the
     other sizes draw. A legend is used only where the sheet draws its sizes' styles about equally
     often, as each size draws its own outline of every graded piece: some PDFs fit each line's
     dashes to its length, so their outlines don't match the legend's samples. The wizard's
     title names the PDF. Several PDFs can be chosen at once, for a pattern whose sizes are split
     across files: layers of the same name are one layer, and pieces of the same name in
     different files are one piece with all their sizes.
  2. *Pieces and their sizes.* A piece is a large closed outline, chained from stroked paths. The
     chaining follows outlines drawn in pieces: a dashed line exported as separate dashes, dots
     and corners with gaps between them (corners may be shorter than the gaps), a line broken by
     a short straight gap, a dart's cap that stops just short of the seam, a notch drawn in the
     outline's own line, an outline path that draws a notch before carrying on, a side drawn on
     past the corner where the next side starts, and an outline drawn as one path that runs on
     past its start. Gaps are drawn closed, and an outline goes the
     outermost way (round a dart's cap, not across its mouth), as it is the cutting line. The
     wizard lists the pieces it found, named from their label (the text with a "Cut 2 Self" or
     "Cut two" line, less the pattern's title), and assigns each outline of a piece to a size from its layer and
     its line style, as the sheet's size legend ties styles to sizes. The order of a piece's
     nested outlines is only a hint (graded outlines do not always nest in size order) and never
     settles a size on its own. A piece whose signals disagree or leave a size open, or whose
     outline count differs from the size count, is flagged. A small loop on a layer drawn on all
     sizes inside a piece the size layers draw (a circled piece number) is a marking, not an
     outline. The user can rename a piece, set any outline's size, drop an
     outline from a piece, or merge pieces, seeing the outlines overlaid in their size colors, and
     turn a piece a quarter turn either way, for a PDF that draws it on its side: step 3 shows it
     turned, and it comes in turned, with its markings and text.
  3. *Notations.* For each notation type (piece label, size labels, notes text, grainline, place
     on fold, notches, buttons, buttonholes, darts, lengthen and shorten lines, fold and stitch
     lines, cut lines, hardware callouts, placement marks, scale test squares) the user presses the type's button and
     picks one example on the sheet, or skips the type. A piece's markings are what its outlines
     hold, by a mark's first point; a mark starting up to 2 mm outside a piece is on it when its
     middle or last point is, so a line drawn from a cutting line to the far one (a lengthen line)
     is on its piece though it starts a hair outside. Each type has its own color, on its
     button and on its elements in the sheet. Hardware callouts and placement marks come in as
     drawn until pattern symbols exist for them. Types that take text and lines (a mark and its
     wording) match text by its wording as well, numbers aside, since one layer and text size
     often hold every small label on the sheet. The wizard
     selects every element like it (same layer, line style and shape kind, or the same text size
     and layer) and highlights them; the user adds or removes elements before confirming.
     Grainline, place on fold and lengthen and shorten lines take text as well as lines: their
     wording (for example "Cut on fold") is part of the symbol. Fold and stitch lines take text
     too; it comes in as text beside the line. Scale test squares are left out, as print layouts
     place their own scale boxes (PRJ-5).

     *Sizes of markings.* Coming to step 3, the wizard guesses each marking's and text's sizes
     where its layer doesn't say (a layer drawn on every size, or a PDF told apart by line style
     whose plain-line size keeps its lines with the sheet's others); when unsure it leaves every
     size. Notches and darts first: a mark whose open end (both ends, for a V or a slot), or two
     points of a closed one, sit within 1.5 mm of some sizes' outlines and not the others' is
     theirs, where the outlines run within a hair of each other it sits on them all, and one that
     runs well across an outline doesn't sit on it. A mark alone (no alike copy beside it on another
     size's outline or size layer) keeps those sizes only if it is short (15 mm at most) and runs
     across no other size's outline: one lengthen line drawn across all the outlines to the largest
     is every size's. A notch reaching from its outline to the next (graded outlines as far apart
     as it is long) is on the outline it points away from, as the piece's clear notches point (in
     or out). Graded copies of a mark (alike, side by side, a few per size at most) are then shared
     out: by the size labels beside them ("30", "Size M"), matched copy to label for the least
     distance in all; one per size in a stack where the outlines run together; by elimination,
     when copies come as many per size as each other; and, one per size in a row, in the order
     the outlines nest, whichever way keeps each copy as deep inside its own outline and as far
     across its bounds as the others, the copies no farther apart than the outlines grow from size
     to size (so buttons the same for every size are left alone). A small mark off the outlines at
     the end of sized marks (a dart's point at its legs' tip) takes their sizes, and text naming
     sizes is on them. Step 3's Sizes view shows the markings colored by size (black on every size,
     dashed on a few) over the outlines in their size colors, by default only notches and darts
     (marks meeting the outlines, and those classified as notches), or everything. The user picks
     elements (click, Shift-click, or drag a box round them; Pick all like these) and sets their
     sizes with All sizes and a checkbox per size, as the inspector's size checkboxes work (SIZ-2),
     or puts them back to the guess; each size shows how many shown elements are on it, and
     hovering it shows that size alone. The user's choices stay when going back to step 2 and on;
     the guesses are made again, as step 2 may change an outline's size.
  4. *Conversion.* Confirmed notations become the matching pattern symbols (SYM) and text on their
     piece and sizes (step 3's, guessed or set); a symbol's wording becomes the label of the nearest symbol of its type. A
     notch sits on the nearest outline edge of one of its sizes (or drawn on every size), within
     1.5 mm, and points the way the PDF draws it: out of the piece when most of its points off the
     edge are outside that outline, else into it. Notes text becomes notes (PCE-14); for each note the user picks whether it
     belongs to the project or to the piece it sits on. Anything left unclassified comes in as
     plain lines.
  5. *Import.* A preview shows the converted pieces; the chosen ones are added through PCE-9's
     picker, and a project without sizes takes the PDF's.

  *Designer profiles.* The step 3 picks can be kept as a profile for a designer (their layers,
  size legend styles and notation styles), so later PDFs from that designer start with step 3
  filled in. After an import the wizard asks whether to learn from it: create a profile, update
  the one used, or not. A settings dialog lists the profiles, and lets the user rename or delete
  one and review or change its notation types. Profiles are kept in this browser (localStorage)
  and never sent anywhere.

  The user chooses the profile for a PDF; the wizard suggests the one whose layers and styles best
  match it.

  *Curves.* Outlines and markings drawn as runs of short straight segments are curves flattened by
  the PDF's maker. The wizard finds such runs, shows each one with the curve it would fit, and the
  user confirms which to replace with curves (all, none or chosen ones); a run with a corner keeps
  the corner.

  Not yet: pieces split across pages that each draw only their own part (paths cut at the page
  edge, as print-at-home files may), rather than whole paths joined as tiles.
- **PCE-14 Notes.** Partly done. Notes are formatted text the user writes, belonging to
  the project or to one piece. A project can have several project notes, each placed and moved on
  print layout pages in the layout editor (PRJ-5) like a piece name. A piece note is placed within
  the piece in its sketch and edited in the piece's section of the sidebar. Notes keep newlines
  and support bold, italic, headings and lists, written in a Markdown subset in a plain text box
  with a preview (the subset Help's pages use), and print with that formatting.

  Done: the piece notes text box. While a piece is edited, its section of the sidebar has a Notes
  box with a preview under it, formatted as the print draws Markdown (`code` and links as their
  text). The notes are kept as typed, with the piece in the file and the recovery copy; like the
  piece's name they are outside undo history (the box has its own undo). A duplicated or imported
  piece keeps its notes. Not yet: placing a piece note within the piece in its sketch, printing
  notes, and project notes.
- **PCE-12 Project reference images.** Not yet implemented. Reference images (DRW-12) can belong
  to the project instead of one piece, and any piece's sketch can show them. They come in through
  an import wizard with tools to set the image's orientation (for example a line that should be
  level or plumb) and its scale (a known length on the image).

## Sizes

All done. In the right-click menu (EDT-13) a Sizes section puts the element under the pointer,
or the selection when the click is on it, on all sizes or on chosen ones. The SVG export nests every shown size; the print dialog chooses the sizes. Reference
images come from one size only.

- **SIZ-1 Size range.** The project defines an ordered list of sizes, each with a name and a
  display color. The list is a template or DIY (add, rename, reorder, delete sizes). Templates:
  - Letter sizes: XS, S, M, L, XL, 2XL, 3XL, 4XL.
  - US women's (misses): 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24.
  - US women's plus: 14W, 16W, 18W, 20W, 22W, 24W, 26W, 28W, 30W, 32W.
  - European women's: 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56.
  - US men's pants (waist, in): 28, 29, 30, 31, 32, 33, 34, 36, 38, 40, 42, 44.
  - European men's: 42, 44, 46, 48, 50, 52, 54, 56, 58, 60.
  - US children's: 2T, 3T, 4T, 5, 6, 7, 8, 10, 12, 14, 16.
  A template fills the list; after that the user can edit it like a DIY one.
- **SIZ-2 Sizes as layers.** Every size is a layer available in every pattern piece. A CAD element
  is on all sizes by default, or on a chosen set of sizes. The user sets this from the element's
  inspector and from its right-click menu, for one element or a selection. In the inspector, with
  "All sizes" checked, checking a size puts the selection on that size alone, without unchecking
  "All sizes" first.
- **SIZ-3 Show and hide.** The user shows or hides each size. Elements on a hidden size are not
  drawn and cannot be selected; elements on all sizes are always shown. The active size (SIZ-8) is
  always shown and has no show checkbox; its own show choice is kept, and applies again (with its
  checkbox back) once another size is active. The menu's button shows every size, or, when every
  size is already shown, hides them all (the active size stays shown). Elements on chosen sizes
  are drawn in their size's color (or a mix when on several), pattern symbols (SYM) such as
  notches and darts too, from the sizes of the points and lines they are drawn on.
- **SIZ-4 Editing a size range.** Deleting or renaming a size updates every element that uses it.
  Deleting a size that elements use asks first and says how many elements would be removed.
- **SIZ-5 Print by size.** The print dialog chooses which sizes to print: one, several or all.
  Each printed size uses its own line style (dash pattern) as well as its color, so sizes stay
  apart on a black-and-white printer, and a legend on the first page names them. A size's line
  style is set in Project Settings › Sizes: Auto (a named style by its place in the range), one
  of the named styles, or its own dash pattern (as brought in from a PDF, PCE-13).
- **SIZ-6 Export by size.** The SVG export puts each size's elements in their own group, nested in
  the piece's group (PCE-2), so other tools can show or hide sizes.
- **SIZ-7 Per-size parameters.** A parameter can be marked per size. It then has a value or
  expression for each size in the range instead of one (for example `waist` is 24 in for size 0
  and 26 in for size 4). The parameters dialog shows such a parameter as a row of values, one per
  size, and can fill them from a base size plus a grade step.
- **SIZ-8 Active size.** The editor has an active size, chosen next to the size layers. Per-size
  parameters take the active size's values, so the drawing shows that size's geometry. Changing the
  active size re-solves the sketch.
- **SIZ-9 Graded output.** Printing or exporting several sizes solves the sketch once per size and
  draws each size's geometry in its own style (SIZ-5) and group (SIZ-6), so the sizes nest on one
  page.

## Views

A pattern's views are its variations (View A with a pocket, View B without):
which pieces and marks each one uses. Views work like sizes (SIZ-2, SIZ-3) and are independent of
them: an element can be on size M and in View B.

- **VIEW-1 View list.** Project Settings lists the project's views, each with a name and color;
  the user adds, renames, reorders and deletes them. With no views, everything is in one implicit
  view. Deleting a view takes it out of every piece and element; those only in it are then in
  every view.
- **VIEW-2 What is in a view.** Pieces and elements (lines, curves, points, text, images, and the
  marks built from them: symbols, placement marks, hardware) are each in one view, several, or
  all; all is the default. Elements are set from the inspector and the right-click menu, as sizes
  are; pieces from the piece's section of the pieces panel.
- **VIEW-3 Active and shown views.** A header picker beside the size picker chooses the view being
  edited and, with a checkbox per other view, which views are shown, as sizes do (SIZ-3): the
  active view is always shown, and elements only in hidden views are not drawn and cannot be
  selected. Pieces in no shown view are dimmed in the pieces panel.
- **VIEW-4 Printing by view.** The print dialog chooses which views to print. Only pieces in a
  chosen view are printed, with only their elements in a chosen view.
- **VIEW-5 The word.** Project Settings chooses the word the app uses for views: View, Version,
  Variation, or the user's own. It names them in the header picker, the settings, the inspector,
  the pieces panel and the print dialog.
- **VIEW-6 File.** File version 5. Views add optional fields to the file payload: the project's view settings and
  a view list on pieces and elements. Files without them open with no views.

Open: per-view parameter values (for example a different `length` per view), like per-size
parameters (SIZ-7).

## Pattern symbols

SYM-1 to SYM-12 are done, except: copying geometry does not copy its symbols, curved dart legs
(contour darts, SYM-9) and moving a dart (SYM-9d) are not built, and a dart cap on a curved edge
or on a dart not split from a line takes the edge as straight across the opening. Darts split
lines only; constraints on the split line are dropped. Fold and stitch lines are line types (the
line-type menu); a fold line's label is a text element. Custom graphics (SYM-13 to SYM-15) are in
Project → Symbol Graphics…; darts keep their drawn geometry. An imported SVG keeps its shapes'
geometry, fill and stroke and its text as plain characters (no colors, line widths, dashes or
fonts). Not built in the symbol editor: text along a curve, dashed curves and ellipses (lines,
circles and arcs can be dashed), and per-dimension choices of what stretches (a line symbol's
drawing stretches along its line only, never across it). A symbol graphic saved
before the sketch editor (paths only) is turned into sketch geometry when it is opened in the
editor; its dimensioned parts become dimensioned lengths and radii, which keep their size as before
for shapes held at an anchor, but an old stretch range (versions 4 and 5) is not carried over: the
graphic draws as it did until it is saved again from the editor.

- **SYM-1 Symbols are sketch elements.** Pattern symbols are elements of a pattern piece. They can
  be selected, moved, copied and deleted like other elements, can be put on chosen sizes (SIZ-2),
  and appear in the SVG export (in their own group inside the piece's group) and in the PDF.
  Symbols that attach to geometry follow it when it moves, and the solver can constrain their
  anchor points like any point.
- **SYM-2 Size of a symbol.** Symbol graphics (arrowheads, scissors, button dots, labels) keep a
  fixed printed size, so they read the same on every pattern; only the parts that span geometry
  (a grainline's shaft, a fold bracket's length) stretch. A custom graphic says which of its parts
  keep their size by dimensioning them, and how its parts follow the anchors by constraining them
  (SYM-14).
- **SYM-3 Grainline.** A straight line with an arrowhead at each end, placed and rotated freely or
  constrained parallel to a line. An optional label prints along it (for example "Grain" or
  "Bias").
- **SYM-4 Place on fold.** A bracket along a piece edge with arrows pointing at the edge and the
  label "Place on fold". It attaches to the edge and stretches along it.
- **SYM-5 Notches.** Single, double or triple notches on a piece edge, at a point on that edge and
  square to it. Its style (shape) and direction are set apart: a triangle or a slit line, 3 mm
  deep, or a slot (2 mm wide and 10 mm long, open at the edge), each pointing out of the piece or
  into it. A new notch
  points into the piece, whatever its shape; one saved without a direction reads as a triangle
  pointing out or a slit or slot cutting in. Files before version 6 kept one combined style
  (triangle outward or inward); it reads as a triangle and its direction. Clicking a notch's
  drawing with the Select tool (or hovering it) picks its point, as for a button or cut line, so it
  can be dragged along its edge, and the sidebar's notch card sets its count and style, says which
  way it points, and has a Flip direction button: the one control for which side of its line a
  notch is drawn on. Changing its style keeps its direction. A notch drawn with the project's own
  graphic (SYM-14) is drawn on the piece side of the edge, as a notch into the piece: one pointing
  out of the piece is that drawing flipped across the edge, and a double or triple notch repeats it
  side by side, as far apart as it is wide (at least 2.5 mm). A graphic saved before that (drawn
  pointing up, out of the piece) turns to point the way the notch does. Which side is
  out of the piece is worked out when the notch is placed: from the piece's outline for a notch
  imported from a PDF (PCE-13), else as the side facing away from the sketch's middle.
- **SYM-6 Buttons.** A circle of the button's diameter with two dots or an X inside. The style is
  a project setting; a user setting (stored in `localStorage`) gives the default for new projects.
- **SYM-7 Buttonholes.** A line of the buttonhole's length with a bar across each end, or across
  one end for a keyhole buttonhole. It can be placed at a button so the two stay lined up.
- **SYM-8 Lengthen/shorten line.** Two parallel lines across the piece with the label
  "Lengthen or shorten here", attached across two edges of the piece.
- **SYM-9 Dart template.** A dart is a placeable template, not loose lines. It can be placed on
  its own and attached to a piece edge later, or placed on a line, which splits the line there
  and adds the dart. Its inputs, each of which can be dimensioned or driven by a parameter
  (including per-size parameters, SIZ-7): position on the edge, apex (the tip of the dart's
  triangle, for example a bust point), intake (width at the edge, or angle), and optionally curved
  legs (contour darts). The template generates the two legs, kept equal in length so the seam
  matches, and the dashed center (fold) line along the dart's axis, and keeps them updated when
  the edge or inputs change.
- **SYM-9a Fold direction.** Each dart stores its intended fold (press) direction: toward one
  side, toward the other, or split evenly to both sides. The default follows sewing convention:
  vertical darts toward the piece's center, horizontal darts downward. The direction is shown on
  the pattern (an arrow on the intake) and saved with the file.
- **SYM-9b Dart cap.** From the fold direction the template computes the dart cap: the shape of
  the edge across the dart opening that gives a smooth cut edge when the dart is sewn and pressed.
  It closes the dart, mirrors the edge on the pressed side across the near leg, and unfolds the
  result. This works for straight and curved edges, and updates whenever the edge, the dart or its
  fold direction changes.
- **SYM-9c Double-pointed darts.** A fisheye dart has its own tool button but the same template
  underneath, with two apexes (each with its own dart point, SYM-9e) and its width at the middle.
  Both ends are inside the piece, so it has no cap, but it still stores its fold direction.
- **SYM-9d Moving a dart (later).** Pivot a dart's intake from one edge to another (for example
  shoulder to side seam), rotating the piece's outline around the apex, as pattern makers do by
  hand.
- **SYM-9e Dart point.** Every dart includes a dart point, where the stitching ends. It starts at
  the apex and can be dragged along the dart's axis toward the edge (pattern makers usually stop a
  dart short of the bust point). The dart is drawn from the dart point to the exit (the opening at
  the edge): the legs and the center line end at the dart point, and the axis on to the apex is a
  construction line, kept as a guide but not printed. Its distance from the apex can be
  dimensioned or driven by a parameter.
- **SYM-10 Fold lines.** A dash-dot line between two points with an optional label, for a fold
  inside the piece (a facing or hem fold).
- **SYM-11 Stitch lines.** A short-dash line for a sewing line, drawn freely or as an offset of a
  piece edge (by default the seam allowance, PRJ-3, inside the cut line).
- **SYM-12 Cut line.** A scissors symbol that attaches to a line or curve, at a point along it and
  pointing along it, to mark the cutting line.
- **SYM-13 Custom symbol graphics.** For each symbol type the user can supply their own SVG
  instead of the built-in graphic. Custom graphics are kept in the user's library (stored locally,
  in the browser) and in the project file that uses them, so a file opens the same anywhere.
- **SYM-14 Symbol editor.** A drawing editor for a symbol type's graphic (a wizard), previewed on
  sample geometry: a short and a long line for a line symbol, three sizes for a button, a notch
  into the piece, one out of it and a double notch.
  - A sketch: the drawing is a small sketch of its own (points, lines, circles, arcs and curves with
    constraints and dimensions), solved by the app's own solver and drawn and edited with the main
    canvas's renderer and tools, in the dialog's own canvas. It is in mm, on a grid and with
    dimensions in the project's length unit (UNT-1).
  - Anchors: each type's reference geometry is fixed in place, drawn in the fixed color and named on
    the drawing; it cannot be moved or deleted, is never part of the symbol, and drawing snaps and
    constrains to it like the origin and axes of a piece. Notches: the anchor point on the edge,
    the edge (the piece's cutting line, left to right), and the normal line through the anchor,
    square to the edge; the piece is the shaded side, below the edge. Line symbols (grainline,
    place on fold, buttonhole, lengthen/shorten): Start, End and the line between them, Start at
    the origin. Buttons: the center and the reference circle, the button at its drawn diameter, and
    the axes through the center. Cut lines: the anchor point and the cutting line it points along.
  - Instructions: the top of the editor says, for the chosen type, what is fixed, what to draw and
    attach it to, what dimensions do there, and what construction lines are for. For a notch: draw
    it on the piece side of the edge, constrained to the anchor and the normal line.
  - Tools (the main canvas's, with its icons and names): select, point, line (and paths of lines),
    rectangle, circle, polygon, arc, slot, curve (spline), ellipse (and elliptical arc) and the
    editor's text; trim, extend, break, offset, fillet, chamfer, mirror, transform (move, rotate,
    scale, copy) and circular and rectangular patterns; and the constraints: dimension (a line's
    length, two points' distance, a point's distance to a line, a radius or diameter, an angle),
    coincident, point on line, fix, horizontal or vertical, equal, parallel, collinear,
    perpendicular, tangent, concentric, midpoint and symmetric, each attaching to the anchors too,
    with the main canvas's badges. The active tool's options card (its ways of drawing, a
    pattern's count, a transform's values) shows in the side panel, and Alt and a digit pick a way
    of drawing, as on the main canvas. Points print nothing: they are handles to constrain to. Not
    the main canvas's text (the editor has its own), symbols, darts, images or projections. A
    constraint's badge is drawn over the points, and so takes its own clicks even where it sits on
    a point or an anchor; a badge or dimension is selected and deleted like any element, and
    double-clicking a dimension edits its value (an expression in the project's unit). The
    solver's state shows under the drawing: degrees of freedom left, or over-constrained, with the
    conflicting geometry red. Undo and redo cover every change in the editor. Escape never closes
    the editor (its buttons do): it ends what the tool is doing and switches to Select, and on
    Select it clears the selection; a popup in the editor (a dimension's value, a typed length)
    closes on its own Escape.
  - Styles: lines, circles and arcs can be dashed; closed shapes can be filled, with or without an
    outline, and a shape inside another filled one is a hole. Filling any printed part of a closed
    shape fills the shape: the smallest loop of printed lines and curves through that part, so an
    arrowhead with curved sides fills from its straight back. Construction geometry (X) is a guide:
    it holds other parts in place, shows dashed and never prints, on the pattern, in print or in a
    saved SVG.
  - Dimensions and size (SYM-2): a line symbol's drawing is solved a second time with End farther
    along the line, and a button's with its circle bigger; first everything stretches with it (along
    the line, or about the center), then the solver restores what the constraints hold. So
    dimensioned parts keep their printed size, parts attached to an anchor follow it, and the rest
    stretches or scales. Each coordinate keeps the rate it moved at, and on the pattern it is placed
    at any length or diameter from those rates, without solving. Nothing stretches across a line
    symbol's line. Notches and cut lines have no size on the pattern, so they print as drawn.
  - Text: fixed text, centered on a point of the drawing, which can be constrained like any point,
    with its height and angle. It keeps its printed size and always reads left to right or bottom
    to top, whichever way the symbol turns; on a button it can scale with the button instead.
  - Labels: a line symbol's label goes on a point of the drawing, shown at the printed label size
    (4 mm), reading along the line. Selected (by clicking it or its point), its wording and its
    angle from the line can be set. The wording prints on every symbol of the type that has no
    label of its own; a symbol's own label (its sidebar card) takes over, and left empty the type's
    built-in wording prints ("Place on fold", "Lengthen or shorten here"; none for a grainline or
    buttonhole). The editor shows the wording, else the built-in one, else "Label".
  - Starting points: an empty drawing; the built-in graphic as a drawing (its arrowheads and bars
    dimensioned, points on the anchors attached to them); an imported SVG (SYM-15), its straight
    segments as lines, its curves as curves with handles to edit, curves drawn as circles as
    circles, points in the same place joined, points on an anchor attached to it and points on the
    edge or the normal held there, a line symbol's short parts dimensioned; or a graphic from the
    library or the project. The editor opens on the project's graphic for the type, or else on the
    built-in one.
  - Saving: the graphic keeps its drawing (constraints, dimensions, texts, fills) to edit again,
    and the paths and texts it prints with, so placing it needs no solving.
  - Older graphics: graphics saved before the sketch editor (paths with dimensioned parts, or a
    stretch range from file versions 4 and 5) draw as they did. Opened in the editor they become a
    drawing as an imported SVG does, their dimensioned parts dimensioned; an old notch, drawn
    pointing up out of the piece, is turned onto the piece side; an old button graphic gets a
    reference circle at the size it drew on a 15 mm button.
- **SYM-15 Safe custom SVG.** Imported symbol SVGs are cleaned before use: scripts, event
  handlers, external references (links, images, fonts, stylesheets) and anything that would fetch
  from the network are removed, so a symbol file cannot run code or break the offline rule (PWA-2).
  Text comes in as plain characters (at most 200 to a text, no control characters), drawn in the
  app's font. A graphic's saved drawing (SYM-14) read from a file or the library is checked the
  same way: plain ids, finite numbers, references only to its own geometry or its type's anchors,
  only the constraint kinds the editor makes (not a projection from another piece), and plain
  values (a pattern's or offset's records hold only ids, numbers, flags and the kinds of element,
  under plain keys); a drawing that fails is dropped and the graphic still prints from its paths.

## File format

- **FMT-1 Versioned file loader.** A file loader module must open a file of any previously
  published version by upgrading it, step by step, to the current version (`SKETCH_FILE_VERSION`,
  described by [file-schema.json](file-schema.json)) before the sketch is restored.
- **FMT-2 Backward compatibility tests.** Loading every previously published file version must be
  covered by automated tests.
- **FMT-3 Version fixtures.** For each previously published version, the tests must use a fixture
  file that contains every component of that version's definition: each entity type, each
  constraint type, and each optional field.
- **FMT-4 Version history.** Versions 1 and 2 share one format (2 is a legacy number found on some
  files); both need fixtures and both upgrade to 3. Version 3 is the first version this project
  defines (UNT-5, with print settings PRT-10).
