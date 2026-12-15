import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { Viewport } from '../src/canvas/viewport';
import { renderDofOverlay } from '../src/canvas/dofOverlay';
import { COLORS } from '../src/canvas/styles';
import { getGeometryKernel } from '../src/kernel';

test('point motions distinguish two free axes from sliding along an oblique guide', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 80, y: 40 }, true);
	const line = sketch.addLine(a.id, b.id);
	const slider = sketch.addPoint({ x: 40, y: 20 });
	sketch.addPointOnLineConstraint(slider.id, line.id);
	const free = sketch.addPoint({ x: 30, y: 40 });
	const horizontal = sketch.addPoint({ x: 60, y: 0 });
	const vertical = sketch.addPoint({ x: 0, y: 50 });
	sketch.addHorizontalConstraint(a.id, horizontal.id);
	sketch.addVerticalConstraint(a.id, vertical.id);
	sketch.clearHistory();
	const before = sketch.takeSnapshot();
	const motions = sketch.solverCoordinator.getPointMotions();
	assert.equal(motions.size, 4);
	assert.equal(motions.get(free.id)?.kind, 'plane');
	assert.deepEqual(motions.get(horizontal.id), { kind: 'line', dx: 1, dy: 0 });
	assert.deepEqual(motions.get(vertical.id), { kind: 'line', dx: 0, dy: 1 });
	const motion = motions.get(slider.id);
	assert.ok(motion?.kind === 'line');
	assert.ok(Math.abs(motion.dx - 2 * motion.dy) < 1e-6);
	assert.ok(Math.abs(Math.hypot(motion.dx, motion.dy) - 1) < 1e-6);
	assert.equal(sketch.solverCoordinator.getPointMotions(), motions);
	assert.deepEqual(sketch.takeSnapshot(), before);
	assert.equal(sketch.canUndo(), false);
});

test('linked points share one DoF and refresh on fixing a point and undo', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 10, y: 0 });
	const c = sketch.addPoint({ x: 20, y: 0 });
	sketch.addHorizontalConstraint(a.id, b.id);
	sketch.addHorizontalConstraint(b.id, c.id);
	sketch.addDistanceConstraint(b.id, c.id, 10);
	assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
	const motions = sketch.solverCoordinator.getPointMotions();
	assert.equal(motions.size, 2);
	assert.deepEqual(motions.get(b.id), motions.get(c.id));
	sketch.clearHistory();
	sketch.addFixedConstraint(c.id);
	assert.equal(sketch.solverCoordinator.getPointMotions().size, 0);
	assert.ok(sketch.undo());
	assert.deepEqual(sketch.solverCoordinator.getPointMotions(), motions);
});

test('rotation around a fixed center includes radial dimensions and arc endpoints', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 10, y: 0 });
	const c = sketch.addPoint({ x: 0, y: 10 });
	const arc = sketch.addArc(a.id, b.id, c.id, 10);
	sketch.addRadiusConstraint(arc.id, 10);
	const d = sketch.addPoint({ x: 30, y: 40 });
	sketch.addDistanceConstraint(a.id, d.id, 50);
	const motions = sketch.solverCoordinator.getPointMotions();
	for (const p of [b, c, d]) assert.deepEqual(motions.get(p.id), { kind: 'rotation', centerId: a.id });
	assert.equal(motions.has(a.id), false);
});

test('WASM mobility query merges fallback entries and validates row and point indices', () => {
	const query = getGeometryKernel().pointMotions;
	const state = new Float64Array([1, 2]);
	const empty = new Float64Array();
	const [rank, x, y] = query(state, empty, new Float64Array([0, 0, 1, 0, 1, -1, 0, 0, 1]), 1, 1);
	assert.equal(rank, 1);
	assert.ok(Math.abs(2 * x - y) < 1e-7);
	assert.throws(() => query(state, empty, empty, 1, 2), /dimensions/);
	assert.throws(() => query(state, empty, new Float64Array([1, 0, 1]), 1, 1), /entry/);
});

test('overlay distinguishes free radii from translation, respects filtering and stays out of exports', () => {
	const old = globalThis.document;
	const paths: Record<string, string>[] = [];
	const group = {
		appendChild: (path: { attrs: Record<string, string> }) => paths.push(path.attrs),
	} as unknown as SVGGElement;
	try {
		globalThis.document = {
			createElementNS: () => {
				const attrs: Record<string, string> = {};
				return {
					attrs,
					setAttribute: (key: string, value: string) => {
						attrs[key] = value;
					},
				};
			},
		} as unknown as Document;
		const sketch = new SketchDocument();
		const p = sketch.addPoint({ x: 0, y: 0 });
		const circle = sketch.addCircle(p.id, 25);
		const viewport = new Viewport(800, 600);
		const draw = (visible = true, hidden?: Set<string>) => {
			paths.length = 0;
			renderDofOverlay(group, sketch, viewport, () => visible, hidden);
			return paths.filter(path => path.stroke !== COLORS.background).map(path => path.stroke);
		};
		assert.deepEqual(draw(), [COLORS.motion, COLORS.radiusMotion]);
		assert.deepEqual(draw(false), [COLORS.radiusMotion]);
		assert.deepEqual(draw(true, new Set([circle.id])), [COLORS.motion]);
		assert.doesNotMatch(sketch.exportSVG(), /dof-layer|canvas-motion|radius-motion/);
		sketch.addRadiusConstraint(circle.id, 25);
		assert.deepEqual(draw(), [COLORS.motion]);
		sketch.addFixedConstraint(p.id);
		assert.deepEqual(draw(), []);
	} finally {
		globalThis.document = old;
	}
});
