import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import {
	addDart,
	addDoubleDart,
	addLineSymbol,
	addPointSymbol,
	notchLook,
	readSymbols,
	symbolGraphic,
	symbolsMarkup,
	updateSymbol,
	type DartSymbol,
} from '../src/model/symbols';
import { readExportedSvg } from '../src/model/print/pdf';
import { findPointSymbolNear } from '../src/canvas/hitTesting';
import { Viewport } from '../src/canvas/viewport';

const close = (a: number, b: number, tol = 1e-3) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const pathPoints = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);

// The top edge of a piece below it, from (0, 0) to (200, 0).
function edgeSketch() {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 });
	const b = sketch.addPoint({ x: 200, y: 0 });
	const c = sketch.addPoint({ x: 0, y: -150 });
	const edge = sketch.addLine(a.id, b.id);
	sketch.addLine(a.id, c.id);
	return { sketch, edge };
}

describe('pattern symbols', () => {
	it('draws a grainline with arrowheads and goes with its line', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 0, y: 100 });
		const grain = addLineSymbol(sketch, 'grainline', a.id, b.id, { label: 'Grain' });
		const line = sketch.lines.get(grain.lineId)!;
		assert.equal(line.lineType, 'construction');
		const g = symbolGraphic(sketch, grain, 'dots')!;
		assert.equal(g.paths.filter(p => p.fill).length, 2);
		assert.equal(g.texts[0].text, 'Grain');
		// The label reads bottom to top along a vertical grainline.
		assert.equal(g.texts[0].angle, -90);

		sketch.removeEntity(line.id);
		assert.equal(sketch.symbols.size, 0);
		sketch.undo();
		assert.equal(sketch.symbols.size, 1);
	});

	it('squares notches to their edge and points them into the piece', () => {
		const { sketch, edge } = edgeSketch();
		const p = sketch.addPoint({ x: 50, y: 0 });
		sketch.addPointOnLineConstraint(p.id, edge.id);
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id, count: 2 });
		const g = symbolGraphic(sketch, notch, 'dots')!;
		assert.equal(g.paths.length, 2);
		// The piece is below the edge, so the triangles point down: positive y in SVG.
		const tips = g.paths.map(path => pathPoints(path.d)[1]);
		for (const [, y] of tips) close(y, 3);
		assert.deepEqual(
			tips.map(([x]) => x),
			[48.75, 51.25]
		);
	});

	it('draws buttons in the project style', () => {
		const sketch = new SketchDocument();
		const p = sketch.addPoint({ x: 0, y: 0 });
		const button = addPointSymbol(sketch, 'button', p.id, { diameter: 20 });
		assert.equal(symbolGraphic(sketch, button, 'dots')!.paths.filter(path => path.fill).length, 2);
		assert.equal(symbolGraphic(sketch, button, 'x')!.paths.filter(path => path.fill).length, 0);
	});

	it('splits an edge to place a dart and keeps it solved', () => {
		const { sketch, edge } = edgeSketch();
		const dart = addDart(sketch, { x: 90, y: 0 }, { x: 100, y: -80 }, 20, edge.id)!;
		assert.ok(dart);
		assert.equal(sketch.lines.has(edge.id), false);
		// The split edge keeps both of its corners, even one no other line uses.
		assert.ok(sketch.points.has(edge.p1Id) && sketch.points.has(edge.p2Id));
		const pt = (id: string) => sketch.points.get(id)!;
		const { e1, e2, point, apex } = dart.points;
		close(pt(e1).x, 90);
		close(pt(e2).x, 110);
		close(pt(e1).y, 0);
		// The dart point starts at the apex.
		close(pt(point).x, pt(apex).x);
		close(pt(point).y, pt(apex).y);
		// Drawn from the dart point to the exit; the axis on to the apex is only a guide.
		const { mid } = dart.points;
		const lineOf = (a: string, b: string) =>
			[...sketch.lines.values()].find(l => (l.p1Id === a && l.p2Id === b) || (l.p1Id === b && l.p2Id === a));
		assert.equal(lineOf(mid, point)?.lineType, 'centerline');
		assert.equal(lineOf(mid, apex)?.lineType, 'construction');
		assert.ok(lineOf(e1, point) && lineOf(e2, point));
		// The intake is a dimension: widening it keeps the legs equal and the opening on the edge.
		const intake = [...sketch.constraints.values()].find(
			c => 'targetDistance' in c && (c as { p1Id?: string }).p1Id === e1
		)!;
		assert.equal(sketch.updateDimensionalConstraint(intake.id, '30'), true);
		close(pt(e2).x - pt(e1).x, 30);
		close(pt(e1).y, 0);
		close(pt(e2).y, 0);
		close(
			Math.hypot(pt(e1).x - pt(point).x, pt(e1).y - pt(point).y),
			Math.hypot(pt(e2).x - pt(point).x, pt(e2).y - pt(point).y)
		);
	});

	it('computes the dart cap from the fold direction', () => {
		const { sketch, edge } = edgeSketch();
		const dart = addDart(sketch, { x: 90, y: 0 }, { x: 100, y: -80 }, 20, edge.id)!;
		updateSymbol(sketch, dart.id, { fold: 'a' });
		const cap = (fold: DartSymbol['fold']) => {
			updateSymbol(sketch, dart.id, { fold });
			const g = symbolGraphic(sketch, sketch.symbols.get(dart.id)!, 'dots')!;
			return pathPoints(g.paths.at(-1)!.d);
		};
		// Folding a straight edge over a leg raises the cap by tan(2α) of half the intake.
		const h = 10 * Math.tan(2 * Math.atan(10 / 80));
		const a = cap('a');
		assert.equal(a.length, 3);
		close(a[1][0], 100);
		close(a[1][1], -h);
		const split = cap('split');
		assert.equal(split.length, 4);
	});

	it('places a double-pointed dart with no cap', () => {
		const sketch = new SketchDocument();
		const dart = addDoubleDart(sketch, { x: 0, y: 0 }, { x: 0, y: -120 }, 20)!;
		assert.equal(dart.double, true);
		const g = symbolGraphic(sketch, dart, 'dots')!;
		// Only the fold arrow.
		assert.equal(g.paths.length, 2);
	});

	it('exports symbols in their own group and reopens them', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 0, y: 100 });
		addLineSymbol(sketch, 'place_on_fold', a.id, b.id);
		const svg = sketch.exportSVG(undefined, 1, { regions: false });
		assert.match(svg, /<g id="symbols"/);
		assert.match(svg, />Place on fold<\/text>/);
		assert.ok(readExportedSvg(svg).drawables.some(d => d.kind === 'text' && d.text === 'Place on fold'));
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(svg).success, true);
		assert.deepEqual([...reopened.symbols.values()], [...sketch.symbols.values()]);
	});

	it('drops malformed symbols from a file', () => {
		assert.deepEqual(
			readSymbols([
				{ id: 's1', type: 'grainline', lineId: 'line-1' },
				{ id: 's2', type: 'grainline' },
				{ id: 's3', type: 'dart', points: { e1: 'a' }, fold: 'a' },
				{ type: 'notch', pointId: 'p' },
				'x',
			]).map(s => s.id),
			['s1']
		);
	});
});

describe('picking symbols on the canvas (SYM-5)', () => {
	it('picks a notch by its drawing, which picks its point, and flips it out of the piece', () => {
		const { sketch, edge } = edgeSketch();
		const p = sketch.addPoint({ x: 50, y: 0 });
		sketch.addPointOnLineConstraint(p.id, edge.id);
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id });
		const viewport = new Viewport(800, 600);
		viewport.zoom = 10;
		const at = (x: number, y: number) => viewport.worldToScreen({ x, y });
		// The triangle points down, into the piece, 3 mm: its tip is 30 px from the point.
		assert.equal(findPointSymbolNear(sketch, viewport, at(50, -2.8))?.id, notch.id);
		assert.equal(findPointSymbolNear(sketch, viewport, at(50, 5)), null, 'Not across the line');
		assert.equal(findPointSymbolNear(sketch, viewport, at(80, 0)), null, 'Not along the line');
		// Its direction is the one control for which side of the line it is drawn on.
		updateSymbol(sketch, notch.id, { notchDirection: 'out' });
		assert.equal(findPointSymbolNear(sketch, viewport, at(50, 2.8))?.id, notch.id, 'Out of the piece, above');
		assert.equal(findPointSymbolNear(sketch, viewport, at(50, -5)), null);
	});
});

describe('symbols on sizes (SIZ-3)', () => {
	it("gives a symbol its anchors' color, still showing it selected", () => {
		const { sketch, edge } = edgeSketch();
		const p = sketch.addPoint({ x: 50, y: 0 });
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id });
		const plain = addPointSymbol(sketch, 'notch', sketch.addPoint({ x: 20, y: 0 }).id, { curveId: edge.id });
		sketch.selection.pointIds.add(p.id);
		const { markup } = symbolsMarkup(sketch, {
			buttonStyle: 'dots',
			stroke: 'currentColor',
			strokeWidth: 0.3,
			selectedClass: 'is-selected',
			colorOf: ids => (ids.includes(p.id) ? '#ea580c' : undefined),
		});
		assert.match(
			markup,
			new RegExp(`data-symbol="${notch.id}"[^>]*class="is-sized is-selected" style="--size-color: #ea580c"`)
		);
		assert.match(markup, new RegExp(`data-symbol="${plain.id}" data-symbol-type="notch">`));
	});
});

describe('notch shapes and directions (SYM-5)', () => {
	const notchAt = (options: Record<string, unknown>) => {
		const { sketch, edge } = edgeSketch();
		const p = sketch.addPoint({ x: 50, y: 0 });
		sketch.addPointOnLineConstraint(p.id, edge.id);
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id, ...options });
		return { notch, g: symbolGraphic(sketch, notch, 'dots')! };
	};

	it('points a new notch into the piece, whatever its shape', () => {
		const triangle = notchAt({});
		assert.deepEqual(notchLook(triangle.notch), { shape: 'triangle', direction: 'in' });
		// The piece is below the edge: in is down, positive y in SVG.
		close(pathPoints(triangle.g.paths[0].d)[1][1], 3);
		const slit = notchAt({ notchStyle: 'slit' });
		assert.deepEqual(notchLook(slit.notch), { shape: 'slit', direction: 'in' });
		close(pathPoints(slit.g.paths[0].d)[1][1], 3);
		const out = notchAt({ notchDirection: 'out' });
		close(pathPoints(out.g.paths[0].d)[1][1], -3);
	});

	it('reads a notch saved with no direction as before: a triangle out, a slit or slot in', () => {
		assert.deepEqual(notchLook({ id: 'n', type: 'notch', pointId: 'p', notchStyle: 'triangle' }), {
			shape: 'triangle',
			direction: 'out',
		});
		assert.deepEqual(notchLook({ id: 'n', type: 'notch', pointId: 'p', notchStyle: 'slit' }), {
			shape: 'slit',
			direction: 'in',
		});
	});

	it('cuts a slot 2 mm wide and 10 mm long, open at the edge, either way', () => {
		const slot = notchAt({ notchStyle: 'slot' });
		const pts = pathPoints(slot.g.paths[0].d);
		assert.equal(pts.length, 4);
		close(Math.abs(pts[0][0] - pts[3][0]), 2);
		close(pts[0][1], 0);
		close(pts[1][1], 10);
		const out = notchAt({ notchStyle: 'slot', notchDirection: 'out' });
		close(pathPoints(out.g.paths[0].d)[1][1], -10);
		// A triangle or slit stays 3 mm deep.
		close(pathPoints(notchAt({ notchStyle: 'slit' }).g.paths[0].d)[1][1], 3);
	});

	it('reads the older combined styles as a triangle and its direction', () => {
		assert.deepEqual(notchLook({ id: 'n', type: 'notch', pointId: 'p', notchStyle: 'triangle_in' }), {
			shape: 'triangle',
			direction: 'in',
		});
		assert.deepEqual(notchLook({ id: 'n', type: 'notch', pointId: 'p', notchStyle: 'triangle_out' }), {
			shape: 'triangle',
			direction: 'out',
		});
		const old = notchAt({ notchStyle: 'triangle_in' });
		close(pathPoints(old.g.paths[0].d)[1][1], 3);
	});
});
