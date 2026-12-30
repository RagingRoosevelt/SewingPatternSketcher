# Changelog

What changed in each version of Prunus Domestic Sewing Pattern CAD, newest first.

## Unreleased

### New features

- A pattern info box for your printouts: in Print Layouts, write the pattern's name, notes and instructions (with headings, **bold**, *italic* and lists), and add a legend of the sizes' line styles, the page count and a small map of the pages. Drag the box onto any page, even past the last one, which then prints too; each page size keeps its own spot, and it prints just as the layout shows it. Shift-click it with pieces to line them up with Align. The map names the pieces on it, and a saved SVG arranged as the layout shows the box too.
- Project from a ghost: with a ghost of another piece showing, the Project tool (U) copies its points, lines, circles, arcs and splines into the piece you're editing, held where they are on the other piece and following its later changes, for every size. Projected lines take the other piece's line types (a fold line stays a fold line) and keep following them unless you change one in your piece; the link's "Line type follows the source" checkbox turns that back on. Each projection's link is listed with the constraints; delete it to free the geometry. Removing what another piece projects asks first, and its projections then keep their shape, unlinked. Files are now version 6.
- Switch a dimension between imposed and reference: from the inspector when it's selected, or by right-clicking it, where you can also delete the constraint. A reference imposed again keeps the length it measures, so nothing moves.
- File › Import Pattern PDF… brings in pattern pieces from a vector PDF pattern you own, with their sizes, from one PDF or several when the sizes are split across files: confirm which layers are sizes while viewing the PDF with layers shown or hidden, check each piece's name and outline sizes, then say what the markings mean: grainlines, fold brackets, notches, buttons, buttonholes, lengthen lines, fold and stitch lines and notes come in as pattern symbols, sewing lines and text, and a grainline's or fold bracket's wording becomes its label.
- Import Pattern PDF tapes pages together for you: when a pattern's pieces run from page to page, as in copy-shop files split over a few large pages and print-at-home files of many small ones, the pages are joined into whole sheets so each piece comes in whole. If it can't tell where a page goes, it says which pages run off their edges, and you type the pattern's assembly map (rows of page numbers, with a rough overlap); it then lines each page up with the ones beside it. Long pieces that cross pages, such as waistbands, are no longer mistaken for page frames, and a label running over a page edge comes in once instead of with doubled letters.
- Import Pattern PDF can turn a piece a quarter turn either way in step 2, for a pattern that draws a piece on its side: it comes in turned, with its markings and text.
- Import Pattern PDF finds the sizes of patterns that draw them all on one layer, told apart only by line style: it reads the pattern's size legend (each size's name beside a line in its style), even one split over two pages or in another of the pattern's files, and lists those sizes in step 1 so each piece comes in with an outline for every size.
- Import Pattern PDF works out which sizes a piece's markings are for, when the PDF doesn't put them on a size's layer: a notch drawn once per size goes to the size whose cutting line it sits on, a dart to the size its legs open on, and a row of placement dots by the size labels beside them or by how they move with the outlines. Marks drawn once for every size, such as a grainline or a lengthen line across all the outlines, stay on every size. To check or correct the guesses, choose Sizes in step 3: the notches and darts (or everything) show in their sizes' colors over the sizes' outlines; pick some by clicking, Shift-clicking or dragging a box, and tick their sizes, or hover a size to see it alone.
- Notches brought in from a pattern PDF point the way the PDF draws them, into the piece or out of it.
- Views: a pattern's variations, such as View A with a pocket and View B without. Put pieces and elements in one view, several or all; pick the view you are editing and which others are shown from the header, as with sizes; print only the views you choose. Call them views, versions, variations or your own word in Project Settings.
- Print Layouts: turn a piece to any angle with the Angle slider, in steps you choose (from 0.1° to 45°), as well as by 90°.
- Print Layouts: Shift-click to pick several pieces (Ctrl+A or ⌘A for all) and drag, nudge or turn them together. With two or more picked, Align lines up their edges or centers, and with three or more it spaces them evenly across or down.
- Print Layouts: Show dimensions draws each piece's dimensions where they'll print. Drag one to a better spot, or right-click it to put it back. A dimension that would print off the pages is moved onto the nearest printed page.
- Piece notes: each piece has a Notes box in its part of the sidebar, for notes such as "Cut 2 on the fold". Write with headings, **bold**, *italic* and lists, and see them formatted underneath as you type. Notes are saved with the piece, and a duplicated piece keeps them. They don't print yet.
- Project › Symbol Graphics… is now a drawing editor for your own symbols, with the same tools as the pattern itself: points, lines, rectangles, circles, polygons, arcs, slots, curves, ellipses and text; trim, extend, break, offset, fillet, chamfer, mirror, move/rotate/scale and patterns, with each tool's options in the side panel; and dimensions and the constraints (coincident, point on line, fix, horizontal and vertical, equal, parallel, collinear, perpendicular, tangent, concentric, midpoint, symmetric), shown with the same badges, which you can click to select or delete even where they sit on a point. Each symbol's fixed anchors are drawn and named for you to snap and constrain to (a grainline's start, end and the line between them; a notch's anchor point, the piece's edge and the line square to it; a button's center and circle; a cut line's point and line), and the top of the editor says what to draw for that symbol. Start from nothing, from the built-in symbol, or from an SVG you import, whose shapes, curves and text become lines, curves and text you can edit and constrain. Lines can be dashed or construction lines, which are guides that never print, and points print nothing. Fill any printed side of a closed shape to fill the whole shape, such as an arrowhead with curved sides from its straight back. Escape switches back to the pointer instead of closing the editor.
- A line symbol's label in Symbol Graphics… can be clicked to set its wording, which then prints on every symbol of that type that has no label of its own; a symbol's own label, set in its sidebar card, still takes over.
- Dimension the parts of a symbol that should keep their printed size, such as a grainline's arrowheads or a button's holes: on a longer or shorter line, or a bigger or smaller button, dimensioned parts keep their size, parts attached to the anchors follow them, and the rest stretches or scales. The preview shows the symbol at two lengths, or three button sizes. Dimensions show in your project's unit; double-click one to change it. A notch is drawn on the piece side of its edge, as a notch cut into the piece, flipped across the edge when it points out, and repeated side by side for a double or triple notch. Symbols you made before keep looking the same.

### Changes

- Print PDF's Draw list has a checkbox for each kind of line: fold lines and stitch lines are on to start with, and centerlines, hidden, phantom and cutting plane lines are off, so they no longer print unless you turn them on. Turning a kind of line on or off doesn't move the pieces on the pages.
- Save can arrange the pieces the way one of your print layouts does, instead of in a row: choose it under Arrange pieces. The SVG then has a page for each sheet the layout prints, numbered like the PDF's pages, which Inkscape shows as pages. Your choice is saved with the project.
- Print Layouts has a Print PDF… button, the way back from Print PDF's Arrange pieces…, and now looks like Print PDF, with the same side panel and its buttons at the foot.
- Mirror asks for the mirror line first, then moves straight on to the objects to mirror. Anything you selected before starting Mirror is still what gets mirrored.
- Each ghost has an eye button beside its remove button, to hide the ghost for a while and show it again in the same place.
- Projects save as `name.pdscad.svg`. They're still SVGs, so your computer keeps showing their thumbnails, and in Chrome and Edge the Open dialog can show just your patterns or every SVG.
- The app is now called Prunus Domestic Sewing Pattern CAD, PD S.CAD for short.
- Dialogs come in two sizes: settings dialogs share one width and grow only as tall as they need; Print PDF, Print Layouts and Import Pattern PDF take most of the window.
- Each pattern symbol has its own button in the toolbar's Pattern section (grainline, place on fold, notch, button, buttonhole, lengthen/shorten line, cut line), so there is no symbol list to open first.
- Each size has its own line style for printing, set in Project Settings › Sizes. Sizes imported from a pattern PDF keep the PDF's line styles.

### Fixes

- Symbol Graphics… keeps Escape from closing it however you got there, takes Delete after you've clicked something in its side panel, spreads out constraint badges that sat on top of each other so each can be clicked, shows a dimension's right-click menu above the editor, and counts a drawing you haven't used yet as unsaved work, so closing the tab warns about it. Keys pressed while it's open no longer reach the pattern behind it.
- The Dimension tool works on a curve's control lines and tangent handles: set a handle's length, its angle to another line, or a distance to its tip. It and the constraint tools now pick out a line or point beside a constraint's badge, rather than nothing.
- Checking a size in the sidebar while "All sizes" is checked puts the selection on that size, without unchecking "All sizes" first. The same goes for views.
- Notches, darts and other pattern symbols on chosen sizes are drawn in their size's color, like lines and points.
- The header's size menu offers Hide all when every size is shown (the size you're editing stays shown), and Show all otherwise. The same goes for views.
- Panning, zooming and moving the pointer over a big pattern, such as one brought in from a pattern PDF, no longer lag: the drawing follows the view at once and sharpens once it stops.
- You can click a notch, button or cut line you've placed to select it, not just the exact point it sits on, then drag it along its edge or change it in the sidebar. A notch's sidebar card sets its style (triangle, slit, or a new slot 2 mm wide and 10 mm long) apart from its direction, which its Flip direction button switches between into the piece and out of it. New notches point into the piece, and a notch drawn with your own graphic turns with its direction too. Notches imported from a pattern PDF know which side is out of the piece from the piece's outline, even on a concave edge.
- Turning on Print PDF's region fills, dimensions or construction lines no longer moves your pieces on the pages or changes how many pages print. If construction lines run off the printed pages, Print PDF says which pieces they're on, so you can make room in Arrange pieces…. At full size the page grows to hold everything drawn.
- The line type menu shows the fold line and stitch line styles, which had no picture, and so does the line type button once one is chosen.
- The size you're editing is always shown, and the size menu no longer offers to hide it.
- Import Pattern PDF no longer takes the marks for taping pages together as pattern markings: each page's frame, the halves of its alignment marks, its scissors, page number and join labels are drawn faintly in step 1, can't be picked in step 3 along with marks that look like them, and don't come into your pieces. A print-at-home pattern's pieces now come in with the same outlines as its copy-shop version.
- Import Pattern PDF finds a lengthen or shorten line that runs right across a piece, from its cutting line to the far side, as on the Back of a print-at-home pattern: it was left off the piece, and on joined pages it could come in twice.

## 0.1.2 (2026-12-23)

### Fixes

- Links to the app show a title, description and preview image when shared.

## 0.1.1 (2026-12-22)

### Fixes

- The grid is spaced and labeled in the project's units, not always millimeters.

## 0.1.0 (2026-12-22)

### New features

- [major] Several pattern pieces in one file, each with its own undo history.
  - Ghosts of other pieces while you edit one, to line up matching seams.
  - Pieces brought in from another project file.
  - Pieces lined up side by side in the SVG export, never overlapping.
- [major] Size ranges, from templates or your own.
  - Elements on all sizes or chosen ones, from the inspector or the right-click menu.
  - Parameters with a value for each size.
  - Graded sizes nested in the SVG and the PDF, in their own colors and dashes.
  - Size groups in print layouts, arranged with snapping.
- Pattern symbols: grainline, place on fold, notches, buttons, buttonholes, lengthen and
  shorten lines, fold and stitch lines, and cut lines.
  - Darts, single and double pointed, with a dart point and a fold direction.
  - Your own graphics for any symbol, with an editor for its anchor points.
- [major] True-scale PDF printing, full size or tiled across pages.
  - A print layout for each page size, with pieces, names, scale boxes and alignment marks placed
    by dragging.
  - Overlap shading, cut lines and alignment marks only where a piece crosses pages.
  - Empty pages left out.
- [major] Lengths in inches with fractions, feet, yards, millimeters, centimeters or meters.
- [major] A seam allowance for the whole project.
- Tab completion of parameter names in formulas.
- Renamed parameters updated in every formula.
- Formulas shown when hovering a dimension.
- Stacked elements listed on right-click, to pick the one underneath.
- Primitives and Constraints lists that highlight an element on hover.
- [major] Works offline and installs as an app.
- [major] Unsaved work recovered after a crash or a closed tab.
- Files from SVG Sketcher open and are upgraded.
