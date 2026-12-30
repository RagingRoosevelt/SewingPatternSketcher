import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { drawCustomGraphic, readCustomGraphic, type CustomSymbolGraphic } from '../src/model/customSymbols';
import { SketchDocument } from '../src/model/sketch';
import {
	ANCHOR_BUTTON,
	ANCHOR_END,
	ANCHOR_LINE,
	builtInDesign,
	builtInGraphic,
	compileDesign,
	designFromGraphic,
	readSymbolDesign,
	SymbolSketch,
} from '../src/model/symbolDesign';
import { addLineSymbol, addPointSymbol, symbolGraphic, updateSymbol } from '../src/model/symbols';
import { commitChamferToSketch, findChamferCandidateForPoint } from '../src/math/chamfer';
import { calculateFilletGeometry, commitFilletToSketch } from '../src/math/fillet';
import { sketchPrimitiveToGeoCurve } from '../src/math/intersection';
import { calculateOffsetGeometry, commitOffsetToSketch, toggleOrExtendChain } from '../src/math/offset';
import { Vec2 } from '../src/math/vector';

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const pairs = (d: string) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
const xs = (d: string) => pairs(d).map(p => p[0]);
const span = (d: string) => Math.max(...xs(d)) - Math.min(...xs(d));
const compile = (s: SymbolSketch) => compileDesign(s, 'g', 'Mine').graphic!;

/** A grainline drawn in the editor: a shaft from Start to End and an arrowhead at End, 4 mm long and 3 mm wide. */
function arrowSketch(): SymbolSketch {
	const s = new SymbolSketch('grainline');
	s.addLine('origin', ANCHOR_END);
	const b1 = s.addPoint({ x: 36, y: 1.5 });
	const b2 = s.addPoint({ x: 36, y: -1.5 });
	for (const [a, b] of [
		[ANCHOR_END, b1.id],
		[b1.id, b2.id],
		[b2.id, ANCHOR_END],
	]) {
		const l = s.addLine(a, b);
		s.fill.add(l.id);
		s.bare.add(l.id);
	}
	// Its length (from the tip to its base) and its width keep their size; its base stays square to the line.
	const base = [...s.lines.values()].find(l => l.p1Id === b1.id)!;
	s.addPointToLineDistanceConstraint(ANCHOR_END, base.id, 4);
	s.addDistanceConstraint(b1.id, b2.id, 3);
	s.addSymmetryConstraint(b1.id, b2.id, 'axis_x');
	s.solve();
	return s;
}

describe('symbol designs: the editor’s sketch (SYM-14)', () => {
	it('has the type’s anchors as fixed geometry that stays put and is never part of the drawing', () => {
		const s = new SymbolSketch('grainline');
		assert.deepEqual(
			s.anchorPrimitives.map(p => p.id),
			[ANCHOR_END, ANCHOR_LINE]
		);
		const p = s.addPoint({ x: 30, y: 4 });
		// A point held on the anchor line's middle, and a point dragged onto End and constrained there.
		s.addMidpointConstraint(p.id, ANCHOR_LINE);
		const q = s.addPoint({ x: 39, y: 1 });
		s.addCoincidentConstraint(q.id, ANCHOR_END);
		s.solve();
		close(p.x, 20);
		close(p.y, 0);
		close(q.x, 40);
		const end = s.points.get(ANCHOR_END)!;
		assert.deepEqual([end.x, end.y], [40, 0]);
		// The anchors cannot be removed, and are not saved with the drawing.
		s.removeEntity(ANCHOR_END);
		s.removeEntity(ANCHOR_LINE);
		assert.ok(s.points.get(ANCHOR_END));
		const design = s.toDesign();
		assert.equal(
			design.points.some(x => x.id.includes('anchor')),
			false
		);
		assert.equal(
			design.lines.some(x => x.id.includes('anchor')),
			false
		);
		// Its constraints name them, and they come back with the design.
		const reopened = new SymbolSketch('grainline', readSymbolDesign(JSON.parse(JSON.stringify(design)), 'grainline')!);
		assert.equal(reopened.constraints.size, s.constraints.size);
		close(reopened.points.get(p.id)!.x, 20);
		// A button's anchor is its circle; a notch's are the origin and the axes (its edge and normal).
		assert.deepEqual(
			new SymbolSketch('button').anchorPrimitives.map(x => x.id),
			[ANCHOR_BUTTON]
		);
		assert.deepEqual(new SymbolSketch('notch').anchorPrimitives, []);
		assert.deepEqual(
			new SymbolSketch('notch').snapCurves().map(c => c.id),
			['axis_x', 'axis_y']
		);
	});

	it('solves constraints with the app’s solver', () => {
		const s = new SymbolSketch('notch');
		const a = s.addPoint({ x: -1.4, y: 0.2 });
		const tip = s.addPoint({ x: 0.3, y: -2.8 });
		const b = s.addPoint({ x: 1.1, y: -0.1 });
		s.addLine(a.id, tip.id);
		s.addLine(tip.id, b.id);
		// The ends on the edge, the tip on the normal, 3 mm deep and symmetric about the normal.
		s.addPointOnAxisConstraint(a.id, 'x');
		s.addPointOnAxisConstraint(b.id, 'x');
		s.addPointOnAxisConstraint(tip.id, 'y');
		s.addSymmetryConstraint(a.id, b.id, 'axis_y');
		s.addDistanceConstraint(tip.id, 'origin', 3);
		s.addDistanceConstraint(a.id, b.id, 2.5);
		const result = s.solve();
		assert.notEqual(result.status, 'OVER_CONSTRAINED');
		close(a.x, -1.25);
		close(b.x, 1.25);
		close(a.y, 0);
		close(tip.x, 0);
		close(tip.y, -3);
		assert.equal(result.degreesOfFreedom, 0);
	});

	it('keeps dimensioned parts at their printed size on a line symbol and stretches the rest', () => {
		const g = compile(arrowSketch());
		assert.equal(g.solved, true);
		const sketch = new SketchDocument();
		const grain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 150, y: 0 }).id
		);
		sketch.customSymbols.grainline = g;
		const drawn = symbolGraphic(sketch, grain, 'dots')!;
		const shaft = drawn.paths.find(p => !p.fill)!;
		const head = drawn.paths.find(p => p.fill)!;
		assert.equal(shaft.d, 'M0 0 L150 0');
		// The arrowhead is still 4 mm long and 3 mm wide, at the end.
		assert.deepEqual(pairs(head.d), [
			[150, 0],
			[146, -1.5],
			[146, 1.5],
		]);
		// Shorter than drawn too.
		const short = drawCustomGraphic(g, { p1: [0, 0], p2: [20, 0] });
		assert.equal(span(short.paths.find(p => p.fill)!.d), 4);
		// Along another direction, mirrored.
		const turned = drawCustomGraphic(g, { p1: [0, 0], p2: [0, 100], mirror: true });
		assert.deepEqual(pairs(turned.paths.find(p => p.fill)!.d)[0], [0, 100]);
	});

	it('keeps a dimensioned part of a button at its size and scales the rest with the button', () => {
		const s = new SymbolSketch('button');
		// A rim on the button's edge and a hole 2 mm across, halfway out from the center.
		s.addCircle('origin', 7.5);
		const hole = s.addCircle(s.addPoint({ x: 3.75, y: 0 }).id, 1);
		s.addRadiusConstraint(hole.id, 1, 'diameter');
		s.solve();
		const g = compile(s);
		assert.equal(g.radius, 7.5);
		const sketch = new SketchDocument();
		const button = addPointSymbol(sketch, 'button', sketch.addPoint({ x: 0, y: 0 }).id, { diameter: 30 });
		sketch.customSymbols.button = g;
		const [rim, holePath] = symbolGraphic(sketch, button, 'dots')!.paths;
		// The rim doubles with the button; the hole keeps its size, its middle moved out with the scaling.
		assert.equal(span(rim.d), 30);
		close(span(holePath.d), 2, 1e-3);
		close((Math.max(...xs(holePath.d)) + Math.min(...xs(holePath.d))) / 2, 7.5, 1e-3);
	});

	it('fills the closed shape a filled side bounds, curved sides and all', () => {
		// An arrowhead at End with curved sides from its tip and a straight back, only the back
		// marked filled; one side ends on its own point where the back's corner is.
		const s = new SymbolSketch('grainline');
		s.addLine('origin', ANCHOR_END);
		const tip = s.addPoint({ x: 40, y: 0 });
		const [b1, b2, b2copy] = [
			s.addPoint({ x: 36, y: 1.5 }),
			s.addPoint({ x: 36, y: -1.5 }),
			s.addPoint({ x: 36, y: -1.5 }),
		];
		const back = s.addLine(b1.id, b2.id);
		s.fill.add(back.id);
		s.addFitSpline([tip.id, b1.id]);
		s.addFitSpline([tip.id, b2copy.id]);
		// A filled line on no closed shape fills nothing.
		const lone = s.addLine(s.addPoint({ x: 10, y: 3 }).id, s.addPoint({ x: 20, y: 3 }).id);
		s.fill.add(lone.id);
		const fills = compile(s).paths.filter(p => p.fill);
		assert.equal(fills.length, 1);
		assert.match(fills[0].d, /C.*C.*Z$/);
		assert.equal(Math.min(...xs(fills[0].d)), 36);
		close(Math.max(...xs(fills[0].d)), 40, 1e-3);
	});

	it('leaves construction geometry out of the symbol wherever it is drawn', () => {
		const s = arrowSketch();
		// A guide square to the line at its middle, and a construction circle.
		const guide = s.addLine(s.addPoint({ x: 20, y: -5 }).id, s.addPoint({ x: 20, y: 5 }).id, 'construction');
		s.addCircle(s.addPoint({ x: 10, y: 0 }).id, 2, 'construction');
		s.fill.add(guide.id);
		const g = compile(s);
		assert.equal(g.paths.length, 2);
		assert.equal(
			g.paths.some(p => p.d.includes('20 ')),
			false
		);
		const sketch = new SketchDocument();
		const grain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 80, y: 0 }).id
		);
		sketch.customSymbols.grainline = g;
		assert.equal(symbolGraphic(sketch, grain, 'dots')!.paths.length, 2);
		// Nothing but guides prints nothing: there is no graphic to save.
		const empty = new SymbolSketch('notch');
		empty.addLine('origin', empty.addPoint({ x: 0, y: -3 }).id, 'construction');
		const result = compileDesign(empty, 'g', 'x');
		assert.equal(result.graphic, null);
		assert.match(result.error!, /construction/);
	});

	it('draws a notch on the piece side as it is for one into the piece, flipped across the edge for one out of it', () => {
		// An uneven notch below the edge (the piece side): a slit 3 mm deep, with a tick to its right.
		const s = new SymbolSketch('notch');
		const tip = s.addPoint({ x: 0, y: -3 });
		s.addLine('origin', tip.id);
		s.addLine(tip.id, s.addPoint({ x: 1, y: -3 }).id);
		s.solve();
		const g = compile(s);
		assert.equal(g.pieceSide, true);
		assert.equal(g.direction, 90);
		const sketch = new SketchDocument();
		const edge = sketch.addLine(sketch.addPoint({ x: -20, y: 0 }).id, sketch.addPoint({ x: 20, y: 0 }).id);
		const p = sketch.addPoint({ x: 0, y: 0 });
		sketch.customSymbols.notch = g;
		// The edge runs left to right; out of the piece is up (side 1).
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id, side: 1, notchDirection: 'in' });
		const draw = () => symbolGraphic(sketch, sketch.symbols.get(notch.id)!, 'dots')!.paths.map(x => pairs(x.d));
		// Into the piece: as drawn, down (y down is into the piece here), the tick to the right.
		assert.deepEqual(draw(), [
			[
				[0, 0],
				[0, 3],
				[1, 3],
			],
		]);
		// Out of the piece: flipped across the edge, the tick still to the right.
		updateSymbol(sketch, notch.id, { notchDirection: 'out' });
		assert.deepEqual(draw(), [
			[
				[0, 0],
				[0, -3],
				[1, -3],
			],
		]);
		// A double notch draws it twice, side by side, as far apart as it is wide (at least 2.5 mm).
		updateSymbol(sketch, notch.id, { count: 2 });
		assert.deepEqual(
			draw().map(path => path[0]),
			[
				[-1.25, 0],
				[1.25, 0],
			]
		);
	});

	it('keeps an old notch graphic, drawn pointing out of the piece, pointing the way the notch does', () => {
		const old: CustomSymbolGraphic = {
			id: 'old',
			name: 'Old',
			type: 'notch',
			paths: [{ d: 'M-1 0 L0 -3 L1 0', fill: false, stroke: true }],
			box: [-1, -3, 2, 3],
			mmPerUnit: 1,
			anchor: [0, 0],
			direction: -90,
		};
		const sketch = new SketchDocument();
		const edge = sketch.addLine(sketch.addPoint({ x: -20, y: 0 }).id, sketch.addPoint({ x: 20, y: 0 }).id);
		const p = sketch.addPoint({ x: 0, y: 0 });
		sketch.customSymbols.notch = readCustomGraphic(old)!;
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id, side: 1 });
		const tipY = () => pairs(symbolGraphic(sketch, sketch.symbols.get(notch.id)!, 'dots')!.paths[0].d)[1][1];
		close(tipY(), 3);
		updateSymbol(sketch, notch.id, { notchDirection: 'out' });
		close(tipY(), -3);
		// Opened in the editor, it is turned onto the piece side, pointing in, and draws the same.
		const design = designFromGraphic(old);
		const tip = design.points.find(x => Math.abs(x.y + 3) < 1e-6);
		assert.ok(tip, 'the tip is 3 mm below the edge');
		const reopened = compile(new SymbolSketch('notch', design));
		sketch.customSymbols.notch = reopened;
		close(tipY(), -3);
		updateSymbol(sketch, notch.id, { notchDirection: 'in' });
		close(tipY(), 3);
	});
});

describe('symbol designs from graphics saved before the sketch editor (SYM-14)', () => {
	it('turns paths into lines and curves, circles into circles, and attaches points on the anchors and the edge', () => {
		const g: CustomSymbolGraphic = {
			id: 'svg',
			name: 'Imported',
			type: 'notch',
			paths: [
				// A triangle, a curve and a circle drawn with four curves.
				{ d: 'M-1 0 L0 -3 L1 0 Z', fill: true, stroke: false },
				{ d: 'M0 -3 C1 -4 2 -4 3 -3', fill: false, stroke: true, construction: true },
				{
					d: 'M2 0 C2 0.5523 1.5523 1 1 1 C0.4477 1 0 0.5523 0 0 C0 -0.5523 0.4477 -1 1 -1 C1.5523 -1 2 -0.5523 2 0 Z',
					fill: false,
					stroke: true,
				},
			],
			texts: [{ text: 'N', at: [0, -5], size: 2, angle: 0 }],
			box: [-1, -5, 4, 6],
			mmPerUnit: 1,
			anchor: [0, 0],
			direction: -90,
		};
		const design = designFromGraphic(g);
		// Turned to point into the piece: the old drawing's up is now down (y up in the design).
		// The curve's handles are lines of its own.
		assert.equal(design.lines.filter(l => l.lineType !== 'spline_handle').length, 3);
		assert.equal(design.splines.length, 1);
		assert.equal(design.circles.length, 1);
		assert.equal(design.texts?.[0].text, 'N');
		const tip = design.points.find(p => Math.abs(p.x) < 1e-9 && Math.abs(p.y - -3) < 1e-9)!;
		assert.ok(tip);
		// The triangle's tip is one point shared by its two sides and the curve.
		const sides = design.lines.filter(l => l.lineType !== 'spline_handle' && (l.p1Id === tip.id || l.p2Id === tip.id));
		assert.equal(sides.length, 2);
		assert.equal(design.splines[0].pointIds[0], tip.id);
		assert.equal(design.splines[0].isConstruction, true);
		// Its ends sit on the edge, its tip on the normal.
		const onAxes = design.constraints.filter(c => c.type === 'point_on_line');
		assert.equal(onAxes.length, 3);
		// The triangle is filled without an outline.
		assert.equal(design.fill?.length, 3);
		assert.equal(design.bare?.length, 3);
		// It draws as it did, now on the piece side.
		const compiled = compile(new SymbolSketch('notch', design));
		assert.equal(compiled.paths.filter(p => p.fill).length, 1);
		assert.equal(compiled.paths.filter(p => p.stroke).length, 1);
		assert.deepEqual(
			pairs(compiled.paths.find(p => p.fill)!.d).sort((a, b) => a[0] - b[0]),
			[
				[-1, 0],
				[0, 3],
				[1, 0],
			]
		);
	});

	it('keeps an old line graphic’s dimensioned parts at their size by dimensioning them', () => {
		const old: CustomSymbolGraphic = {
			id: 'old',
			name: 'Arrow',
			type: 'grainline',
			paths: [
				{ d: 'M0 0 L40 0', fill: false, stroke: true },
				{ d: 'M40 0 L36 -1.5 L36 1.5 Z', fill: true, stroke: false, dimensioned: true },
			],
			box: [0, -1.5, 40, 3],
			mmPerUnit: 1,
			start: [0, 0],
			end: [40, 0],
		};
		const design = designFromGraphic(old);
		assert.equal(design.constraints.filter(c => c.type === 'distance').length, 3);
		// The shaft runs between the anchors themselves.
		assert.ok(design.lines.some(l => l.p1Id === 'origin' && l.p2Id === ANCHOR_END));
		const g = compile(new SymbolSketch('grainline', design));
		const before = drawCustomGraphic(old, { p1: [0, 0], p2: [120, 0] });
		const after = drawCustomGraphic(g, { p1: [0, 0], p2: [120, 0] });
		const head = (paths: typeof after.paths) =>
			pairs(paths.find(p => p.fill)!.d)
				.map(p => p.map(v => Math.round(v * 1000) / 1000).join(','))
				.sort();
		assert.deepEqual(head(after.paths), head(before.paths));
	});

	it('opens the version 6 fixture’s graphics as drawings', () => {
		const svg = readFileSync(new URL('./fixtures/file-versions/v6.svg', import.meta.url), 'utf8');
		const sketch = new SketchDocument();
		assert.equal(sketch.importSVG(svg).success, true);
		const { button, grainline } = sketch.customSymbols;
		// The button's square hole kept its size: its sides are dimensioned, in mm.
		const design = designFromGraphic(button!);
		assert.equal(design.size, 7.5);
		assert.deepEqual(
			design.constraints
				.filter(c => c.type === 'distance')
				.map(c => Math.round((c as { targetDistance: number }).targetDistance * 100) / 100),
			[1.5, 1.5, 1.5, 1.5]
		);
		assert.equal(design.lines.filter(l => l.lineType === 'construction').length, 1);
		assert.deepEqual(
			design.texts?.map(t => [t.text, t.size, !!t.scales]),
			[['4', 2.25, false]]
		);
		const reopened = compile(new SymbolSketch('button', design));
		const big = drawCustomGraphic(reopened, { at: [0, 0], dir: [1, 0], diameter: 30 });
		const hole = big.paths.find(p => p.fill)!;
		close(span(hole.d), 1.5, 1e-3);
		// The old grainline's label and shapes come over; it is 20 mm long, drawn at 0.2 mm a unit.
		const line = designFromGraphic(grainline!);
		close(line.size!, 20);
		assert.ok(line.label);
		// Its arrowhead is filled and outlined; the outline runs on along the shaft, one path.
		assert.deepEqual(
			compile(new SymbolSketch('grainline', line)).paths.map(p => [p.fill, p.stroke]),
			[
				[true, false],
				[false, true],
			]
		);
	});

	it('starts from the built-in graphic, which draws like the built-in symbol', () => {
		const g = builtInGraphic('g', 'Mine', 'grainline');
		assert.deepEqual(g.start, [0, 0]);
		assert.deepEqual(g.end, [40, 0]);
		const sketch = new SketchDocument();
		const grain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 100, y: 0 }).id,
			{ label: 'Grain' }
		);
		const builtIn = symbolGraphic(sketch, grain, 'dots')!;
		sketch.customSymbols.grainline = g;
		const custom = symbolGraphic(sketch, grain, 'dots')!;
		const shapes = (paths: typeof custom.paths) => paths.map(p => `${p.d} ${!!p.fill}`).sort();
		assert.deepEqual(shapes(custom.paths), shapes(builtIn.paths));
		assert.deepEqual(custom.texts, builtIn.texts);
		// Its arrowheads are dimensioned in the design.
		assert.equal(builtInDesign('grainline').constraints.filter(c => c.type === 'distance').length, 6);
	});

	it('starts point symbols from their built-in graphic too, a notch on the piece side', () => {
		const button = builtInGraphic('b', 'Mine', 'button');
		assert.equal(button.radius, 7.5);
		const sketch = new SketchDocument();
		const builtIn = symbolGraphic(
			sketch,
			addPointSymbol(sketch, 'button', sketch.addPoint({ x: 0, y: 0 }).id, { diameter: 30 }),
			'dots'
		)!;
		const big = drawCustomGraphic(button, { at: [0, 0], dir: [1, 0], diameter: 30 });
		// The rim and the two dots, all scaling with the button.
		assert.equal(big.paths.length, builtIn.paths.length);
		close(Math.max(...big.paths.flatMap(p => xs(p.d))), 15, 1e-3);
		const notch = builtInGraphic('n', 'Mine', 'notch');
		assert.equal(notch.direction, 90);
		assert.equal(notch.pieceSide, true);
		// The notch's triangle points down, into the piece, from the edge at y = 0.
		assert.deepEqual(
			pairs(notch.paths[0].d).map(p => p[1]),
			[0, 3, 0]
		);
	});
});

describe('symbol designs in files (SYM-13, SYM-15)', () => {
	it('keeps the design with the graphic, through a file and back', () => {
		const g = compile(arrowSketch());
		const sketch = new SketchDocument();
		sketch.customSymbols = { grainline: g };
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		const back = reopened.customSymbols.grainline!;
		assert.equal(back.solved, true);
		assert.deepEqual(back.paths, g.paths);
		assert.ok(back.design);
		// Edited again, it is the same drawing with the same constraints.
		const again = new SymbolSketch('grainline', designFromGraphic(back));
		assert.equal(again.constraints.size, arrowSketch().constraints.size);
		assert.deepEqual(compile(again).paths, g.paths);
	});

	it('refuses a design that is not plain geometry, ids and numbers', () => {
		const design = JSON.parse(JSON.stringify(arrowSketch().toDesign()));
		assert.ok(readSymbolDesign(design, 'grainline'));
		const bad = (change: (d: any) => void) => {
			const d = structuredClone(design);
			change(d);
			return readSymbolDesign(d, 'grainline');
		};
		assert.equal(
			bad(d => {
				d.points[0].id = '<script>';
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.points[0].x = Number.NaN;
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.lines[1].p2Id = 'nowhere';
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.lines[1].lineType = 'url(x)';
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.constraints[0].type = 'projected';
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.constraints[0].name = '<img onerror=alert(1)>';
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.constraints[0].source = { html: '<b>' };
			}),
			null
		);
		assert.equal(
			bad(d => {
				d.points.push(d.points[0]);
			}),
			null
		);
		// A button's circle is not a grainline's.
		assert.equal(
			bad(d => {
				d.constraints[0].entityIds = [ANCHOR_BUTTON];
			}),
			null
		);
		// Markup in a dimension's typed value is dropped, not kept.
		const typed = bad(d => {
			d.constraints[0].expression = '4 mm<script>';
		})!;
		assert.equal(typed.constraints[0].expression, undefined);
		// Texts are plain characters; styles name only curves of the design.
		const texts = bad(d => {
			d.texts = [
				{ id: 't1', pointId: d.points[0].id, text: 'A\u0007B', size: 3, angle: 0 },
				{ id: 't2', pointId: 'nowhere', text: 'C', size: 3, angle: 0 },
			];
			d.fill.push('nowhere');
		})!;
		assert.deepEqual(
			texts.texts?.map(t => t.text),
			['A B']
		);
		assert.equal(texts.fill?.includes('nowhere'), false);
		// A graphic with a bad design keeps drawing, without the design.
		const g = compile(arrowSketch());
		const read = readCustomGraphic({ ...g, design: { ...design, points: 'x' } })!;
		assert.equal(read.design, undefined);
		assert.equal(read.paths.length, g.paths.length);
		// Rates must be numbers, one for each coordinate of the path.
		const rated = g.paths.find(p => p.rates)!;
		const wrong = readCustomGraphic({ ...g, paths: [{ ...rated, rates: '1 2' }] })!;
		assert.equal(wrong.paths[0].rates, undefined);
		const unsafe = readCustomGraphic({ ...g, paths: [{ ...rated, rates: rated.rates!.replace('1', 'x') }] })!;
		assert.equal(unsafe.paths[0].rates, undefined);
		assert.equal(readCustomGraphic({ ...g, paths: [{ ...rated, dash: 'url(x)' }] })!.paths[0].dash, undefined);
	});

	it('prints dashed lines dashed and fills holes as holes', () => {
		const s = new SymbolSketch('scissors');
		const a = s.addPoint({ x: -3, y: 0 });
		const b = s.addPoint({ x: 3, y: 0 });
		const dashed = s.addLine(a.id, b.id, 'stitch');
		// A ring: two circles, both filled.
		const outer = s.addCircle(s.addPoint({ x: 0, y: 5 }).id, 2);
		const inner = s.addCircle(s.addPoint({ x: 0, y: 5 }).id, 1);
		s.fill.add(outer.id);
		s.fill.add(inner.id);
		s.solve();
		const g = compile(s);
		assert.equal(g.paths.find(p => p.d.startsWith('M-3'))?.dash, '1.5 1');
		assert.ok(dashed);
		const fill = g.paths.find(p => p.fill)!;
		// One shape, the inner circle drawn the other way round, so it is a hole.
		assert.equal(fill.d.split('M').length - 1, 2);
		const turns = fill.d
			.split('M')
			.slice(1)
			.map(sub => {
				const pts = pairs(`M${sub}`);
				let area = 0;
				for (let i = 0; i < pts.length; i++) {
					const [p, q] = [pts[i], pts[(i + 1) % pts.length]];
					area += p[0] * q[1] - q[0] * p[1];
				}
				return Math.sign(area);
			});
		assert.notEqual(turns[0], turns[1]);
		const drawn = drawCustomGraphic(g, { at: [0, 0], dir: [1, 0] });
		assert.equal(drawn.paths.find(p => p.dash)?.dash, '1.5 1');
	});
});

describe('symbol designs made with every editor tool (SYM-14)', () => {
	/** A cut line drawn with each of the main canvas's tools that the editor has. */
	function everyTool(): SymbolSketch {
		const s = new SymbolSketch('scissors');
		const pt = (x: number, y: number) => s.addPoint({ x, y }).id;
		// A point, which prints nothing.
		pt(-30, 30);
		// A polygon, a slot's arcs and lines, an ellipse and an elliptical arc.
		s.addPolygon(pt(20, 20), 5, 6, 0);
		const arc = s.addArc(pt(0, 20), pt(2, 20), pt(-2, 20), 2);
		const side = s.addLine(pt(2, 20), pt(2, 26));
		s.addTangentConstraint(side.id, arc.id);
		s.addEllipse(pt(-20, 20), pt(-15, 20), pt(-20, 23));
		const centre = pt(-20, -20);
		s.addEllipticalArc(centre, pt(-15, -20), pt(-20, -17), pt(-15, -20), pt(-20, -17));
		s.addPointOnEllipseConstraint(pt(-15, -20.2), [...s.ellipticalArcs.keys()][0]);
		// A fillet and a chamfer at two corners.
		const corner = pt(0, 0);
		const l1 = s.addLine(corner, pt(10, 0));
		const l2 = s.addLine(corner, pt(0, 10));
		const fillet = calculateFilletGeometry(
			sketchPrimitiveToGeoCurve(s, 'line', l1.id)!,
			sketchPrimitiveToGeoCurve(s, 'line', l2.id)!,
			2,
			{ cornerVertex: new Vec2(0, 0), endPointId1: corner, endPointId2: corner }
		);
		assert.ok(
			commitFilletToSketch(
				s,
				{ primitive1: { type: 'line', id: l1.id }, primitive2: { type: 'line', id: l2.id }, result: fillet } as never,
				true
			)
		);
		const corner2 = pt(30, 0);
		s.addLine(corner2, pt(40, 0));
		s.addLine(corner2, pt(30, 10));
		assert.ok(commitChamferToSketch(s, findChamferCandidateForPoint(s, corner2)!, 'equal_distance', 2, 2, 45, false));
		// An offset of a circle, and a mirror's symmetry.
		const ring = s.addCircle(pt(0, -30), 3);
		const chain = toggleOrExtendChain(s, null, ring.id, 'circle', true)!;
		assert.ok(
			commitOffsetToSketch(
				s,
				chain,
				calculateOffsetGeometry(s, chain, 'one_side', 1, 1, false),
				'one_side',
				1,
				1,
				false
			)
		);
		s.addSymmetryConstraint(pt(5, 5), pt(5, -5), 'axis_x', true);
		// Circular and rectangular patterns.
		const pivot = pt(50, 50);
		const spoke = s.addLine(pt(52, 50), pt(55, 50));
		const copy = s.generatePatternCopy(pivot, [spoke.id], 1, 3, 'full', 360)!;
		assert.ok(s.addCircularPatternConstraint(pivot, [spoke.id], 'full', 360, 3, false, [], [copy]));
		const dot = s.addCircle(pt(70, 0), 1);
		const step = s.generateRectangularPatternCopy(
			[dot.id],
			1,
			0,
			5,
			'one_direction',
			0,
			'one_direction',
			{ x: 1, y: 0 },
			{ x: 0, y: 1 }
		)!;
		assert.ok(
			s.addRectangularPatternConstraint(
				[dot.id],
				null,
				null,
				2,
				5,
				'one_direction',
				1,
				0,
				'one_direction',
				false,
				[],
				[step]
			)
		);
		// Collinear and concentric.
		const a = s.addLine(pt(0, 40), pt(5, 40));
		const b = s.addLine(pt(7, 41), pt(12, 41));
		assert.ok(s.addCollinearConstraint(a.id, b.id));
		const c1 = s.addCircle(pt(30, 40), 2);
		const c2 = s.addCircle(pt(30.5, 40), 1);
		assert.ok(s.addConcentricConstraint(c1.id, c2.id));
		s.solve();
		return s;
	}

	it('saves, reads back and compiles what each tool makes', () => {
		const s = everyTool();
		const design = s.toDesign();
		const kinds = new Set(design.constraints.map(c => c.type));
		for (const kind of [
			'offset',
			'circular_pattern',
			'rectangular_pattern',
			'collinear',
			'concentric',
			'ellipse_axis',
			'elliptical_arc_endpoints',
			'point_on_ellipse',
			'tangent_line_circle',
			'symmetry',
		]) {
			assert.ok(kinds.has(kind as never), kind);
		}
		assert.equal(design.ellipses?.length, 1);
		assert.equal(design.ellipticalArcs?.length, 1);
		// As saved in a file, and as kept in memory (with fields left unset) when used in the project.
		assert.ok(readSymbolDesign(design, 'scissors'), 'the design reads as it is');
		const read = readSymbolDesign(JSON.parse(JSON.stringify(design)), 'scissors');
		assert.ok(read, 'the design reads back');
		assert.equal(read.constraints.length, design.constraints.length);
		const reopened = new SymbolSketch('scissors', read);
		assert.equal(reopened.constraints.size, s.constraints.size);
		assert.equal(reopened.ellipses.size + reopened.ellipticalArcs.size, 2);
		assert.notEqual(reopened.lastSolverResult?.status, 'OVER_CONSTRAINED');
		// It prints the same, through a file too.
		const g = compile(s);
		assert.deepEqual(compile(reopened).paths, g.paths);
		const sketch = new SketchDocument();
		sketch.customSymbols = { scissors: g };
		const file = new SketchDocument();
		assert.equal(file.importSVG(sketch.exportSVG()).success, true);
		assert.equal(file.customSymbols.scissors?.design?.constraints.length, design.constraints.length);
	});

	it('draws ellipses and elliptical arcs as curves on the ellipse', () => {
		const s = new SymbolSketch('scissors');
		const pt = (x: number, y: number) => s.addPoint({ x, y }).id;
		s.addEllipse(pt(0, 0), pt(4, 0), pt(0, 2));
		const g = compile(s);
		const ends = pairs(g.paths[0].d).filter((_, i) => i % 3 === 0);
		for (const [x, y] of ends) close((x / 4) ** 2 + (y / 2) ** 2, 1, 1e-9);
		// A quarter of an ellipse, from its major axis to its minor one, counterclockwise (y up).
		const t = new SymbolSketch('scissors');
		const q = (x: number, y: number) => t.addPoint({ x, y }).id;
		t.addEllipticalArc(q(0, 0), q(4, 0), q(0, 2), q(4, 0), q(0, 2));
		const arc = pairs(compile(t).paths[0].d);
		assert.deepEqual(arc[0], [4, 0]);
		const last = arc.at(-1)!;
		close(last[0], 0);
		// y down in the graphic: up on the drawing is negative.
		close(last[1], -2);
	});

	it('refuses a pattern or offset whose records hold anything but ids, kinds and numbers', () => {
		const design = JSON.parse(JSON.stringify(everyTool().toDesign()));
		const pattern = design.constraints.findIndex((c: { type: string }) => c.type === 'circular_pattern');
		const bad = (change: (c: any) => void) => {
			const d = structuredClone(design);
			change(d.constraints[pattern]);
			return readSymbolDesign(d, 'scissors');
		};
		assert.ok(bad(() => {}));
		assert.equal(
			bad(c => {
				c.copies[0].createdEntityIds[0].type = '<script>';
			}),
			null
		);
		assert.equal(
			bad(c => {
				c.copies[0].createdEntityIds[0].id = 'Nowhere-1';
			}),
			null
		);
		assert.equal(
			bad(c => {
				c.copies[0] = JSON.parse('{"__proto__": {"x": 1}}');
			}),
			null
		);
		assert.equal(
			bad(c => {
				c.totalAngleExpression = '<img src=x>';
			})?.constraints[pattern].totalAngleExpression,
			undefined
		);
	});
});

describe('a line symbol graphic’s label wording (SYM-14)', () => {
	it('prints on symbols without a label of their own, which the symbol’s own label takes over', () => {
		const s = arrowSketch();
		const p = s.addPoint({ x: 20, y: 3 });
		s.label = { pointId: p.id, angle: 0, text: 'Grain\u0007 line' };
		const g = compile(s);
		assert.equal(g.label?.text, 'Grain\u0007 line');
		// Read back, its wording is plain characters.
		const read = readCustomGraphic(JSON.parse(JSON.stringify(g)))!;
		assert.equal(read.label?.text, 'Grain line');
		assert.equal(readSymbolDesign(JSON.parse(JSON.stringify(g.design)), 'grainline')!.label?.text, 'Grain line');
		const sketch = new SketchDocument();
		const plain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 100, y: 0 }).id
		);
		const own = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 20 }).id,
			sketch.addPoint({ x: 100, y: 20 }).id,
			{
				label: 'Bias',
			}
		);
		sketch.customSymbols.grainline = read;
		assert.deepEqual(
			symbolGraphic(sketch, plain, 'dots')!.texts.map(t => t.text),
			['Grain line']
		);
		assert.deepEqual(
			symbolGraphic(sketch, own, 'dots')!.texts.map(t => t.text),
			['Bias']
		);
		// Without its own wording a grainline prints no label, and a fold bracket its built-in one.
		delete read.label!.text;
		assert.deepEqual(symbolGraphic(sketch, plain, 'dots')!.texts, []);
		const fold = builtInGraphic('f', 'Fold', 'place_on_fold');
		sketch.customSymbols.place_on_fold = fold;
		const bracket = addLineSymbol(
			sketch,
			'place_on_fold',
			sketch.addPoint({ x: 0, y: 40 }).id,
			sketch.addPoint({ x: 100, y: 40 }).id
		);
		assert.deepEqual(
			symbolGraphic(sketch, bracket, 'dots')!.texts.map(t => t.text),
			['Place on fold']
		);
	});
});
