# Prunus Domestic Sewing Pattern CAD

Prunus Domestic Sewing Pattern CAD (PD S.CAD for short) is a browser-based 2D CAD editor for drawings that stay editable through dimensions, geometric constraints, and named parameters. Its geometric solver updates the sketch as you drag geometry or change a dimension, and SVG exports can be reopened for further editing.

## Live Demo

Try it online: **[https://sewing.prunusdomestic.com](https://sewing.prunusdomestic.com)**

Forked from [SVG Sketcher](https://github.com/damir3/SVGSketcher) by damir3.

![PD S.CAD interface](./docs/screenshot.png)

## Features

- **Drawing.** Create points, lines, regular polygons, rectangles (including rounded rectangles), circles, arcs, ellipses, elliptical arcs, and straight or curved slots. Draw splines through fit points or with control points, and add text in a box or along a path.
- **Geometry editing.** Trim, extend, or split curves, round corners with fillets, bevel them with chamfers, and offset connected chains on one or both sides. Mirror geometry or repeat it with circular and rectangular patterns that support suppressing individual copies.
- **Geometric constraints.** Fix points, make entities coincident, or constrain a point to an object or midpoint. Apply horizontal, vertical, parallel, perpendicular, collinear, tangent, concentric, symmetric, equal-length, and equal-radius relationships. Use the origin and axes as references.
- **Dimensions and parameters.** Set distances, angles, radii, and diameters. Drive dimensions with expressions such as `width / 2` and change related dimensions together by editing a named parameter. Use the inspector to edit properties and check the sketch's remaining degrees of freedom.
- **Sketching workspace.** Use an adaptive grid, snap to geometry, and draw construction geometry. Select and drag entities or use directional box selection. Pan, zoom, fit the view to the sketch or selection, and undo or redo edits. Toggle closed-region fills, constraint badges, and dimension labels independently, and switch between light and dark color themes.
- **SVG import and export.** Open or drop an SVG onto the canvas. Import supported SVG shapes and paths as sketch geometry. PD S.CAD exports include editable geometry, constraints, parameters, and the saved view in metadata alongside the visible SVG artwork.

Click the DoF badge in the footer to toggle motion arrows. Purple arrows show how points can move, including sliding along a line and rotating around a fixed center. Orange arrows mark adjustable radii. Linked points can share a degree of freedom, so several arrows may correspond to a single DoF.

With snapping enabled, look for a triangle at a segment or circular arc midpoint, an X at a curve intersection, or a diamond at a circle or ellipse quadrant. Placing a point there adds constraints that follow the geometry. Existing vertices take priority. Hold Command on macOS or Ctrl on Windows and Linux to bypass snapping.

**Smart Alignment** draws dashed guides from visible vertices and centers when you place a point, a line endpoint, a circle center, or an arc center or endpoint. Click on a guide to add Horizontal or Vertical. At a crossing, the new point follows the X coordinate of one source and the Y coordinate of the other. When only the sweep of an arc is free, one guide locates the endpoint on its circle. Direct snaps to geometry and locked dimensions take priority.

When drawing a line, a highlighted segment and a ∥ or ⊥ marker indicate a parallel or perpendicular constraint. Click or press Enter to accept it. A locked length is preserved, and a locked angle overrides direction snapping. To drop a perpendicular onto a segment, move the cursor near the foot of the perpendicular on that segment.

An **=** marker matches the length of the highlighted segment. The Equal constraint keeps the lengths linked when you edit the sketch. Lock the length to enter your own value.

When placing the center of a circle or arc, click a highlighted center marked **◎** to add Concentric. The centers move together until you remove the constraint. When setting a radius, **=** matches the radius of a highlighted circle or arc. Click or press Enter to add Equal Radius. A locked dimension or a snap to an existing vertex takes priority.

Move beyond either end of a segment to see its dashed extension. Start or finish a line on the guide to attach that point with Point on Line. The original segment stays the same length. Hold Command on macOS or Ctrl on Windows and Linux to bypass either snap.

To draw a tangent from an external point, move the cursor near either point of tangency on a circle or circular arc. To start on the curve, click it first and move in either tangential direction. A small circle touching a line marks the tangent snap. Only contacts on the visible sweep of an arc are offered.

For a common tangent, click near the desired contact on the first circle, then hover near a contact on the second. Choose the same side for an external tangent or opposite sides for an internal tangent. Two tangent markers show the exact contacts. Click or press Enter to attach both ends. The first contact can slide along the curve during preview. Existing vertices keep their position.

With **Dimension**, pick the outlines of two circles or circular arcs to measure the distance between their centers. For two circles, move near the line of centers in the gap to measure clearance, or past either center to measure the outside span. Move away from the gap between the centers for center distance. Press Tab or Shift+Tab to cycle through the available measurements and keep your choice while placing the label. Click to place it.

Touching and intersecting circles have no positive gap. For nested circles, measure the clearance on the narrow side or dimension the outer circle directly for its diameter. Concentric circles and arcs keep their radial distance dimension.

Use **Break** to split a line or circular arc at the intersections bounding the clicked section. The pieces share endpoints. Line pieces stay collinear, and arc pieces share a center and radius. A length or sweep dimension still measures the original span. Tangencies follow the pieces containing their contact points.

With **Extend**, click near the end you want to extend. A shared vertex stays in place on the extended curve. If a line's length comes from an expression, the expression still controls the distance between the original endpoints. Closing an arc into a circle keeps its radius dimension and tangencies.

## Development

The host needs only Docker, make and git: the Makefile runs Node and Rust in a build container. Run `make` for the list of targets.

Start the local development server (it installs dependencies and builds the kernel first when needed):

```bash
make dev
```

Open [http://localhost:7000](http://localhost:7000) in your browser. Use `POLL=1 make dev` if edits aren't picked up, or `PORT=…` for another port. Coding agents get 7001 and may not use 7000, so an agent's dev server never takes yours.

- `make test`: TypeScript and Rust tests
- `make lint` / `make format`: type check and format check, or format the code
- `make build`: production build into `dist/`; `make serve` serves it on :4173
- `make check`: lint, test, build
- `make commit MSG="…"`: check, then commit everything; `make push` refuses a dirty tree or `main`
- `make release`: pick major, minor or hotfix, then Claude follows [scripts/release.md](./scripts/release.md)

The editor runs on a Rust/WebAssembly geometry and solver kernel (`make kernel`). To work without Docker, see [Rust kernel setup and verification](./docs/rust-kernel.md) for the npm scripts and toolchain.

Reproducible large scenes and WASM performance measurements are available in the [performance benchmark guide](./benchmarks/README.md).

## Embedding

A custom browser entry point can call `startSketcher` from `src/app.ts` once
the page has mounted its `#app` element. The optional `onReady` callback
receives the sketch, canvas and viewport, along with methods to set the sketch
name and supply fixed reference geometry for snapping and region display.

## License

This project is licensed under the [Apache License 2.0](./LICENSE).
