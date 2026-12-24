# Changelog

What changed in each version of Sewing Pattern Sketcher, newest first.

## Unreleased

### New features

- File › Import Pattern PDF… brings in pattern pieces from a vector PDF pattern you own, with their sizes, from one PDF or several when the sizes are split across files: confirm which layers are sizes while viewing the PDF with layers shown or hidden, check each piece's name and outline sizes, then say what the markings mean: grainlines, fold brackets, notches, buttons, buttonholes, lengthen lines, fold and stitch lines and notes come in as pattern symbols, sewing lines and text, and a grainline's or fold bracket's wording becomes its label.
- Views: a pattern's variations, such as View A with a pocket and View B without. Put pieces and elements in one view, several or all; pick the view you are editing and which others are shown from the header, as with sizes; print only the views you choose. Call them views, versions, variations or your own word in Project Settings.

### Changes

- Dialogs come in two sizes: settings dialogs share one width and grow only as tall as they need; Print PDF, Print Layouts and Import Pattern PDF take most of the window.
- Each size has its own line style for printing, set in Project Settings › Sizes. Sizes imported from a pattern PDF keep the PDF's line styles.

### Fixes

- The size you're editing is always shown, and the size menu no longer offers to hide it.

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
