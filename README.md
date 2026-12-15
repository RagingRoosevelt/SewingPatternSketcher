# SVG Sketcher

SVG Sketcher is a browser-based 2D CAD editor for drawings that stay editable through dimensions, geometric constraints, and named parameters. Its geometric solver updates the sketch as you drag geometry or change a dimension, and SVG exports can be reopened for further editing.

## Live Demo

Try it online: **[https://damir3.github.io/SVGSketcher/](https://damir3.github.io/SVGSketcher/)**

![SVG Sketcher interface](./docs/screenshot.png)

## Features

- **Drawing.** Create points, lines, regular polygons, rectangles (including rounded rectangles), circles, arcs, ellipses, elliptical arcs, and straight or curved slots. Draw splines through fit points or with control points, and add text in a box or along a path.
- **Geometry editing.** Trim, extend, or split curves, round corners with fillets, bevel them with chamfers, and offset connected chains on one or both sides. Mirror geometry or repeat it with circular and rectangular patterns that support suppressing individual copies.
- **Geometric constraints.** Fix points, make entities coincident, or constrain a point to an object or midpoint. Apply horizontal, vertical, parallel, perpendicular, collinear, tangent, concentric, symmetric, equal-length, and equal-radius relationships. Use the origin and axes as references.
- **Dimensions and parameters.** Set distances, angles, radii, and diameters. Drive dimensions with expressions such as `width / 2` and change related dimensions together by editing a named parameter. Use the inspector to edit properties and check the sketch's remaining degrees of freedom.
- **Sketching workspace.** Use an adaptive grid, snap to geometry, and draw construction geometry. Select and drag entities or use directional box selection. Pan, zoom, fit the view to the sketch or selection, and undo or redo edits. Toggle closed-region fills, constraint badges, and dimension labels independently, and switch between light and dark color themes.
- **SVG import and export.** Open or drop an SVG onto the canvas. Import supported SVG shapes and paths as sketch geometry. SVG Sketcher exports include editable geometry, constraints, parameters, and the saved view in metadata alongside the visible SVG artwork.

Click the DoF badge in the footer to toggle motion arrows. Purple arrows show how points can move, including sliding along a line and rotating around a fixed center. Orange arrows mark adjustable radii. Linked points can share a degree of freedom, so several arrows may correspond to a single DoF.

With snapping enabled, look for a triangle at a segment or circular arc midpoint, an X at a curve intersection, or a diamond at a circle or ellipse quadrant. Placing a point there adds constraints that follow the geometry. Existing vertices take priority. Hold Command on macOS or Ctrl on Windows and Linux to bypass snapping.

When drawing a line, a highlighted segment and a ∥ or ⊥ marker indicate a parallel or perpendicular constraint. Click or press Enter to accept it. A locked length is preserved, and a locked angle overrides direction snapping. To drop a perpendicular onto a segment, move the cursor near the foot of the perpendicular on that segment.

To draw a tangent from an external point, move the cursor near either point of tangency on a circle or circular arc. To start on the curve, click it first and move in either tangential direction. A small circle touching a line marks the tangent snap. Only contacts on the visible sweep of an arc are offered.

For a common tangent, click near the desired contact on the first circle, then hover near a contact on the second. Choose the same side for an external tangent or opposite sides for an internal tangent. Two tangent markers show the exact contacts. Click or press Enter to attach both ends. The first contact can slide along the curve during preview. Existing vertices keep their position.

## Development

Start the local development server:

```bash
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

Build for production:

```bash
npm run build
```

The editor runs on a Rust/WebAssembly geometry and solver kernel (`npm run build:kernel`). See [Rust kernel setup and verification](./docs/rust-kernel.md).

Reproducible large scenes and WASM performance measurements are available in the [performance benchmark guide](./benchmarks/README.md).

## Embedding

A custom browser entry point can call `startSketcher` from `src/app.ts` once
the page has mounted its `#app` element. The optional `onReady` callback
receives the sketch, canvas and viewport, along with methods to set the sketch
name and supply fixed reference geometry for snapping and region display.

## License

This project is licensed under the [Apache License 2.0](./LICENSE).
