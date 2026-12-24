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
  references; only the link is stored.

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
- **EDT-9 Mirror.** Mirror geometry about a line.
- **EDT-10 Patterns.** Circular (full, partial, symmetric) and rectangular (one-direction or
  symmetric per axis) patterns, with suppression of individual copies.
- **EDT-11 Transform / copy.** Move, rotate, scale or copy a selection.
- **EDT-12 Undo / redo.** Undo (Ctrl/Cmd+Z) and redo (Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y).
- **EDT-13 Select other.** With the Select tool, a right click that does not drag (dragging still
  pans) opens a Select menu listing every element under the pointer, points first and nearest
  first: for picking one of several stacked elements, such as a dart point on its tip. Entries
  name the element's part in a symbol where it has one (dart point, dart tip, dart leg end).

## Constraints and dimensions

- **CON-1 Geometric constraints.** Fix, coincident, point on object (line, circle, ellipse,
  spline), midpoint, horizontal, vertical, parallel, perpendicular, collinear, tangent (line-circle,
  circle-circle), concentric, symmetric, equal length and equal radius.
- **CON-2 References.** The origin and axes can be used as constraint references.
- **CON-3 Dimensions.** Distance (aligned, horizontal, vertical), point-to-line distance, angle,
  radius and diameter. Between two circles or arcs: center distance, clearance (gap) or outside
  span, cycled with Tab / Shift+Tab.
- **CON-4 Reference and soft dimensions.** Dimensions can be driven or reference-only.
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
- **WSP-2 View.** Pan, zoom, and fit to the sketch or selection.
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

- **FIL-1 Open.** Open an SVG from a file picker or by dropping it on the canvas.
- **FIL-2 Plain SVG import.** SVGs without Sketcher metadata import their supported shapes and
  paths as sketch geometry.
- **FIL-3 Round trip.** Exported SVGs embed the editable sketch (geometry, constraints, parameters,
  text, image references) and the saved view in metadata, and reopen fully editable.
- **FIL-4 Export.** Save (Ctrl/Cmd+S) as SVG with a choice of units (px, mm, cm, m, in, ft, yd;
  starting as the project's units, UNT-3), line width, and which layers are drawn in the SVG (solid
  geometry, engineering lines, region fills, reference images, dimensions and angles). The layer
  choice only affects what is drawn: the whole project is saved in the file either way. Line width
  and layers persist in `localStorage`.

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

File → Print PDF…. The PDF always holds solid geometry and engineering lines; region fills,
dimensions (with their arrowheads) and construction lines are optional, chosen under Draw (PRT-1). Not yet done: reference
images are not printed (the SVG export links them by file name, so the PDF would have to embed the
image data itself).
Since print layouts (PRJ-5), the page map and placement (PRT-4, PRT-5) live in the layout editor,
and poster mode prints the chosen page size's layout.

Reference for the tiling interface: the Poster Tiler page (`theodorelindsey_io/apps/poster_tiler.html`).

- **PRT-1 Printable PDF.** Export the sketch as a PDF at true scale (1:1 in sketch millimeters), as
  vector geometry. Line types and layer choices follow the SVG export (FIL-4). Construction geometry
  is left out unless Draw → Construction lines is on; then it prints dashed and thin. Spline
  handles and the coordinate axes never print.
- **PRT-2 Output modes.** The print dialog's page size choice always starts with full size (one
  page sized to the sketch, for plotters and print shops), followed by the project's page sizes
  (PRJ-4), each printing its tiled layout (poster mode). A project starts with no page sizes; until
  one is added the dialog says that tiled layouts can be added in Project → Print Layouts….
  Everything that changes the layout (orientation, margins, joins and overlap width) is set in the
  layout editor; the print dialog only chooses what is printed: sizes, pieces, overlap shading,
  cut lines, alignment marks, join labels and the scale box.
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
  the tab, opening another file, and starting a new sketch (WSP-4).
- **PWA-7 Recover unsaved work.** Unsaved changes are kept in `localStorage`
  as the user works (drawing changes and settings saved with the file, such as print layouts and
  print options), in the same format as a saved file, so a crash, a closed tab or an update
  reload does not lose them. On the next start the app offers to restore them or discard them.
  Saving, opening a file or starting a new sketch clears the stored copy. If storage is full or
  unavailable the app keeps working and says that recovery is off.

## Project settings

Done except PRJ-6. Page sizes and print layouts are edited in Project → Print Layouts…, a full-window editor;
the print dialog's Arrange pieces… button opens it on the chosen page size.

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

## Pattern pieces

Done except PCE-12 and PCE-13. Switching pieces starts a new undo history.

- **PCE-1 Several pieces per file.** A file holds any number of named pattern pieces (for example
  Front, Back, Sleeve, Facing). A new sketch starts with one piece.
- **PCE-2 One group per piece.** Each piece is exported as its own SVG `<g>` group, with the piece
  name as its label, so other tools (Inkscape, a cutter, a marker program) see the pieces apart.
- **PCE-3 Own coordinates, lined up on export.** Each piece is drawn in its own coordinate frame.
  The SVG export lines the pieces up left to right in list order, tops level, 20 mm apart, worked
  out afresh on every export, so pieces never overlap however they grow and there is nothing to
  place by hand (placing pieces on pages is the print layouts' job, PRJ-5). Files keep a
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
  dimmed, unselectable copy of it, placed by X, Y and rotation in the edited piece's own frame, for
  example to line up matching seams. A piece can have several ghosts. Ghosts follow later changes
  to the piece they show, are saved in the file's metadata with the piece being edited, and are
  never part of any output (SVG artwork, PDF). Deleting a piece removes its ghosts.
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
  from File → Import Pattern PDF…. Done except: darts and cut lines in steps 3 and 4; notes come
  in as plain text on their piece until PCE-14 exists; profiles and curves. Each size keeps the
  line style (dash pattern) its outlines have in the PDF (SIZ-5).
  1. *Layers.* The PDF's layers are listed beside the page drawn in them, sizes in their size
     colors; the user confirms which are sizes, prefilled from names like XS, M, 2XL or 36, and
     can hide layers to inspect the others. Other layers are drawn on all sizes. The wizard's
     title names the PDF. Several PDFs can be chosen at once, for a pattern whose sizes are split
     across files: layers of the same name are one layer, and pieces of the same name in
     different files are one piece with all their sizes.
  2. *Pieces and their sizes.* A piece is a large closed outline, chained from stroked paths. The
     wizard lists the pieces it found, named from their label (the text with a "Cut 2 Self" line,
     less the pattern's title), and assigns each outline of a piece to a size from its layer and
     its line style, as the sheet's size legend ties styles to sizes. The order of a piece's
     nested outlines is only a hint (graded outlines do not always nest in size order) and never
     settles a size on its own. A piece whose signals disagree or leave a size open, or whose
     outline count differs from the size count, is flagged. The user can rename a piece, set any outline's size, drop an
     outline from a piece, or merge pieces, seeing the outlines overlaid in their size colors.
  3. *Notations.* For each notation type (piece label, size labels, notes text, grainline, place
     on fold, notches, buttons, buttonholes, darts, lengthen and shorten lines, fold and stitch
     lines, cut lines, hardware callouts, placement marks, scale test squares) the user presses the type's button and
     picks one example on the sheet, or skips the type. Each type has its own color, on its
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
  4. *Conversion.* Confirmed notations become the matching pattern symbols (SYM) and text on their
     piece and sizes; a symbol's wording becomes the label of the nearest symbol of its type. Notes text becomes notes (PCE-14); for each note the user picks whether it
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

  Not yet: pieces split across pages.
- **PCE-14 Notes.** Not yet implemented. Notes are formatted text the user writes, belonging to
  the project or to one piece. A project can have several project notes, each placed and moved on
  print layout pages in the layout editor (PRJ-5) like a piece name. A piece note is placed within
  the piece in its sketch and edited in the piece's section of the sidebar. Notes keep newlines
  and support bold, italic, headings and lists, written in a Markdown subset in a plain text box
  with a preview (the subset Help's pages use), and print with that formatting.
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
  inspector and from its right-click menu, for one element or a selection.
- **SIZ-3 Show and hide.** The user shows or hides each size. Elements on a hidden size are not
  drawn and cannot be selected; elements on all sizes are always shown. The active size (SIZ-8) is
  always shown and has no show checkbox; its own show choice is kept, and applies again (with its
  checkbox back) once another size is active. Elements on chosen sizes are drawn in their size's
  color (or a mix when on several).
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

Not yet implemented. A pattern's views are its variations (View A with a pocket, View B without):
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
geometry, fill and stroke only (no colors, line widths or text).

- **SYM-1 Symbols are sketch elements.** Pattern symbols are elements of a pattern piece. They can
  be selected, moved, copied and deleted like other elements, can be put on chosen sizes (SIZ-2),
  and appear in the SVG export (in their own group inside the piece's group) and in the PDF.
  Symbols that attach to geometry follow it when it moves, and the solver can constrain their
  anchor points like any point.
- **SYM-2 Size of a symbol.** Symbol graphics (arrowheads, scissors, button dots, labels) keep a
  fixed printed size, so they read the same on every pattern; only the parts that span geometry
  (a grainline's shaft, a fold bracket's length) stretch.
- **SYM-3 Grainline.** A straight line with an arrowhead at each end, placed and rotated freely or
  constrained parallel to a line. An optional label prints along it (for example "Grain" or
  "Bias").
- **SYM-4 Place on fold.** A bracket along a piece edge with arrows pointing at the edge and the
  label "Place on fold". It attaches to the edge and stretches along it.
- **SYM-5 Notches.** Single, double or triple notches on a piece edge, at a point on that edge and
  square to it. Notch style: triangle (pointing out of or into the piece) or slit line.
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
- **SYM-14 Symbol editor.** An editor shows the supplied SVG and lets the user set the anchors the
  symbol type needs, then preview it on sample geometry:
  - Point symbols (buttons, notches, scissors): the anchor point, the direction the symbol points,
    and, for notches, which side faces out of the piece.
  - Line symbols (grainline, place on fold, buttonhole, lengthen/shorten, fold line): the two end
    anchors, and which part between them stretches while the ends keep their size (SYM-2).
  - Labels: where the label text goes and in which direction it reads.
- **SYM-15 Safe custom SVG.** Imported symbol SVGs are cleaned before use: scripts, event
  handlers, external references (links, images, fonts, stylesheets) and anything that would fetch
  from the network are removed, so a symbol file cannot run code or break the offline rule (PWA-2).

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
