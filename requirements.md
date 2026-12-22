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
- **CON-6 Parameters.** Named parameters with expressions and comments (Ctrl/Cmd+P); editing one
  updates every dimension that uses it.
- **CON-7 Live solving.** The solver updates the sketch while dragging geometry or changing a
  dimension.
- **CON-8 Degrees of freedom.** The footer shows remaining DoF; clicking it toggles motion arrows
  (purple for point motion, orange for adjustable radii).
- **CON-9 Inspector.** A sidebar inspector edits properties of the selected entity or constraint.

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

- **WSP-1 Grid.** Adaptive grid, toggleable.
- **WSP-2 View.** Pan, zoom, and fit to the sketch or selection.
- **WSP-3 Display toggles.** Independently toggle closed-region fills, constraint badges and
  dimension labels.
- **WSP-4 New sketch.** Starting a new sketch asks for confirmation when unsaved content would be
  lost.

## Files

- **FIL-1 Open.** Open an SVG from a file picker or by dropping it on the canvas.
- **FIL-2 Plain SVG import.** SVGs without Sketcher metadata import their supported shapes and
  paths as sketch geometry.
- **FIL-3 Round trip.** Exported SVGs embed the editable sketch (geometry, constraints, parameters,
  text, image references) and the saved view in metadata, and reopen fully editable.
- **FIL-4 Export.** Save (Ctrl/Cmd+S) as SVG with a choice of units (px, mm, cm, m, in, ft), line
  width, and layers (solid geometry, engineering lines, region fills, reference images, dimensions
  and angles). Export settings persist in `localStorage`.

## Units

Set under View → Units…. Modify-tool parameter fields (offset, fillet, chamfer, pattern spacing)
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

File → Print PDF…. Not yet done: the PDF always holds solid geometry and engineering lines;
dimensions, region fills and reference images are not printed and have no layer choice (PRT-1).

Reference for the tiling interface: the Poster Tiler page (`theodorelindsey_io/apps/poster_tiler.html`).

- **PRT-1 Printable PDF.** Export the sketch as a PDF at true scale (1:1 in sketch millimeters), as
  vector geometry. Line types and layer choices follow the SVG export (FIL-4); construction geometry
  is left out.
- **PRT-2 Output modes.** Choose between full size (one page sized to the sketch, for plotters and
  print shops) and poster mode (tiled across standard pages).
- **PRT-3 Page setup.** Poster mode offers Letter, Legal, Tabloid, A4 and A3 paper; orientation
  portrait, landscape or "fewest pages" (picks whichever needs fewer pages); and a margin on each
  page edge, in inches or millimeters. The sketch stays inside the margin; labels and marks print
  in it.
- **PRT-4 Page map.** A page map shows the page grid with numbered pages and the sketch on top, and
  updates live as settings change. A caption gives the page count (across × down), orientation,
  paper and join type.
- **PRT-5 Placement.** The sketch starts centered on the fewest pages. Drag it on the page map, or
  focus the map and use the arrow keys (Shift for bigger steps), to move it; Center and Corner
  buttons reset its place. The grid grows or shrinks to the fewest pages that hold the sketch at
  its current place, and a dragged place is kept when the grid is redrawn.
- **PRT-6 Joins.** Choose overlap (with an overlap width, and optional shading of the strip the
  next page covers) or trim and butt. Optional dashed cut lines.
- **PRT-7 Alignment marks.** Optional alignment keys at a quarter and three quarters along each
  join (crosshairs, diamonds whose halves meet across a trimmed join, or circles), join labels
  naming the neighboring page numbers, and a scale bar on each page (1 in or 20 mm) to check the
  print scale.
- **PRT-8 Preview and instructions.** Show a preview of the PDF before download, with assembly
  instructions that include printing at 100% (actual size), not "fit to page".
- **PRT-9 Offline.** PDF generation runs locally with no network access, using the bundled
  `pdf-lib` dependency (approved 2026-12-22), never a CDN copy.
- **PRT-10 Saved print settings.** Print settings (output mode, paper, orientation, margin, units,
  join type and overlap, marks and labels, and the sketch's place on the pages) are saved in the
  file's Sketcher metadata and restored when it is reopened. Files without them open with default
  print settings. The new field must be added to [file-schema.json](file-schema.json).

## Offline and install

Done except PWA-5 and PWA-7. PWA-5: the app has no routes yet, and it is built with relative asset paths, so a deep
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
- **PWA-7 Recover unsaved work (not yet implemented).** Unsaved changes are kept in `localStorage`
  as the user works, in the same format as a saved file, so a crash, a closed tab or an update
  reload does not lose them. On the next start the app offers to restore them or discard them.
  Saving, opening a file or starting a new sketch clears the stored copy. If storage is full or
  unavailable the app keeps working and says that recovery is off.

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
