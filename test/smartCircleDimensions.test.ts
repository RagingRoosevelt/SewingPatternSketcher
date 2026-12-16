import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { Vec2 } from '../src/math/vector';
import { Viewport } from '../src/canvas/viewport';
import { DistanceConstraint } from '../src/solver/constraints/distance';
import { DimensionTool } from '../src/canvas/tools/constraints/dimension';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { compileNativeConstraints } from '../src/solver/nativeConstraints';
import type { LinearDimensionVisualOptions } from '../src/canvas/dimensionGeometry';

function scene(d = 50, r1 = 10, r2 = 5) {
	const sketch = new SketchDocument();
	const p = sketch.addPoint(new Vec2(10, 20), true);
	const q = sketch.addPoint(new Vec2(10 + d, 20));
	const a = sketch.addCircle(p.id, r1);
	const b = sketch.addCircle(q.id, r2);
	return { sketch, p, q, a, b };
}
function close(actual: number, expected: number) {
	assert.ok(Math.abs(actual - expected) < 1e-5, actual + ' vs ' + expected);
}

for (const mode of ['center', 'gap', 'span'] as const) {
	test(mode + ' drives center separation after edits, undo, redo and SVG round trip', () => {
		const { sketch, p, q, a, b } = scene();
		const radius = sketch.addRadiusConstraint(a.id, 10, 'radius')!;
		sketch.addRadiusConstraint(b.id, 5, 'radius');
		const c = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, mode)!;
		const value = { center: 50, gap: 35, span: 65 }[mode];
		assert.ok(c && !c.isReference);
		assert.equal(c.targetDistance, value);
		assert.equal(c.getEquationsCount(), 1);
		assert.ok(sketch.getConstraintsForEntity('circle', a.id).includes(c));
		assert.ok(sketch.getConstraintsForEntity('circle', b.id).includes(c));
		assert.equal(sketch.addCircleDistanceConstraint(b.id, a.id, undefined, mode), c);
		assert.equal(sketch.getDistanceConstraint(p.id, q.id), mode === 'center' ? c : undefined);
		assert.ok(sketch.updateDimensionalConstraint(c.id, value + 7));
		close(p.distanceTo(q), 57);
		assert.ok(sketch.undo());
		close(sketch.points.get(p.id)!.distanceTo(sketch.points.get(q.id)!), 50);
		assert.ok(sketch.redo());
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		const restored = copy.constraints.get(c.id) as DistanceConstraint;
		assert.equal(restored.perimeterMode, c.perimeterMode);
		assert.equal(restored.targetDistance, value + 7);
		assert.ok(copy.updateDimensionalConstraint(radius.id, 12));
		close(copy.points.get(p.id)!.distanceTo(copy.points.get(q.id)!), { center: 57, gap: 59, span: 55 }[mode]);
	});

	test(mode + ' dimension draws at the measured points with an offset and supports hit testing', () => {
		const { sketch, a, b } = scene();
		const c = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, mode)!;
		const viewport = new Viewport();
		viewport.zoom = 4;
		const x = { center: [10, 60], gap: [20, 55], span: [0, 65] }[mode];
		const cursor = viewport.worldToScreen(new Vec2((x[0] + x[1]) / 2, 38));
		c.moveLabelTo(cursor, sketch, viewport);
		let visual: LinearDimensionVisualOptions | undefined;
		c.renderDimension(sketch, viewport, {} as SVGGElement, false, opts => {
			visual = opts;
		});
		assert.ok(visual);
		close(visual.d1.distanceTo(viewport.worldToScreen({ x: x[0], y: 38 })), 0);
		close(visual.d2.distanceTo(viewport.worldToScreen({ x: x[1], y: 38 })), 0);
		close(c.distanceTo(cursor, sketch, viewport)!, 0);
		if (mode !== 'center') close(c.getLabelScreenPos(sketch, viewport)!.distanceTo(cursor), 0);
	});
}

for (const reverse of [true, false]) {
	test('nested clearance preserves containment, reversed=' + reverse, () => {
		const { sketch, p, q, a, b } = scene(15, 34, 9);
		sketch.addRadiusConstraint(a.id, 34);
		sketch.addRadiusConstraint(b.id, 9);
		const c = sketch.addCircleDistanceConstraint(reverse ? b.id : a.id, reverse ? a.id : b.id, undefined, 'gap')!;
		assert.equal(c.targetDistance, 10);
		assert.ok(sketch.updateDimensionalConstraint(c.id, 6));
		close(p.distanceTo(q), 19);
		assert.equal(sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'gap'), c);
	});
}
for (const d of [5, 12, 15]) {
	test('touching and crossing circles do not propose a positive gap, separation=' + d, () => {
		const { sketch, a, b } = scene(d);
		assert.equal(sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'gap'), null);
		assert.equal(sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'span')!.targetDistance, d + 15);
	});
}
for (const twoArcs of [false, true]) {
	test('mixed curves and two arcs use center distance only, two arcs=' + twoArcs, () => {
		const { sketch, a, p, q } = scene();
		const arc = (center: Vec2 & { id: string }) =>
			sketch.addArc(
				center.id,
				sketch.addPoint(center.clone().add(new Vec2(10, 0))).id,
				sketch.addPoint(center.clone().add(new Vec2(0, 10))).id,
				10,
				false
			);
		const first = twoArcs ? arc(p) : a;
		const second = arc(q);
		const c = sketch.addCircleDistanceConstraint(first.id, second.id)!;
		assert.equal(c.targetDistance, 50);
		assert.equal(c, sketch.addDistanceConstraint(q.id, p.id));
		assert.equal(sketch.addCircleDistanceConstraint(first.id, second.id, undefined, 'gap'), null);
		assert.equal(sketch.addCircleDistanceConstraint(first.id, second.id, undefined, 'span'), null);
		assert.ok(sketch.updateDimensionalConstraint(c.id, 40));
		close(p.distanceTo(q), 40);
	});
}

for (const [mode, d, r1, r2] of [
	['gap', 50, 10, 5],
	['span', 50, 10, 5],
	['gap', 10, 30, 5],
	['gap', 10, 5, 30],
] as const) {
	test('native and TS residuals, derivatives and reference measurement for ' + [mode, d, r1, r2], async () => {
		const { sketch, p, q, a, b } = scene(d, r1, r2);
		const c = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, mode)!;
		const values = new Map([
			[`${p.id}.x`, 0],
			[`${p.id}.y`, 0],
			[`${q.id}.x`, d * 0.6],
			[`${q.id}.y`, d * 0.8],
			[`${a.id}.r`, r1],
			[`${b.id}.r`, r2],
		]);
		const indices = new Map([...values.keys()].map((key, i) => [key, i]));
		c.weight = 1.7;
		c.targetDistance += 3;
		const compiled = compileNativeConstraints([c], values, indices);
		assert.equal(compiled.nativeCount, 1);
		const native = await import('../public/kernel/sketcher_wasm.js');
		const actual = native.evaluate_constraints(
			Float64Array.from(values.values()),
			compiled.data,
			new Float64Array([1, 1, 1])
		);
		const expected = [...c.evaluate(values), 0, 0, 0, 0, 0, 0];
		for (const entry of c.jacobian(indices, 0, values)) expected[entry.col + 1] += entry.val;
		actual.forEach((v, i) => close(v, expected[i]));
		close(expected[0], -5.1);
		for (const [key, i] of indices) {
			const shifted = new Map(values);
			shifted.set(key, values.get(key)! + 1e-6);
			close((c.evaluate(shifted)[0] - expected[0]) / 1e-6, expected[i + 1]);
		}
		c.isReference = true;
		const expectedDistance = c.targetDistance - 3;
		c.updateReferenceValue(values);
		close(c.targetDistance, expectedDistance);
	});
}

test('dependent gap is live and does not override either radius or center distance', () => {
	const { sketch, p, q, a, b } = scene();
	sketch.addRadiusConstraint(a.id, 10);
	sketch.addRadiusConstraint(b.id, 5);
	const center = sketch.addDistanceConstraint(p.id, q.id)!;
	const gap = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'gap')!;
	assert.ok(gap.isReference);
	assert.ok(sketch.updateDimensionalConstraint(center.id, 60));
	close(gap.targetDistance, 45);
});

function placement(preselect = true, d = 50, r1 = 10, r2 = 5) {
	const { sketch, a, b } = scene(d, r1, r2);
	const tool = new DimensionTool();
	const viewport = new Viewport(800, 600);
	viewport.zoom = 4;
	let hit: typeof a | undefined;
	const edits: DistanceConstraint[] = [];
	if (preselect) {
		sketch.selectEntity(a.id, 'circle', false);
		sketch.selectEntity(b.id, 'circle', true);
	}
	const ctx = {
		sketch,
		viewport,
		requestRender() {},
		setCursor() {},
		showToast() {},
		renderer: { clearPreviews() {} },
		findSnap: () => null,
		findPointNear: () => null,
		findLineNear: () => null,
		findCircleNear: () => hit,
		onEditDimension: (c: DistanceConstraint) => {
			edits.push(c);
		},
	} as unknown as ToolContext;
	tool.activate(ctx);
	const event = (x: number, y: number) => {
		const world = new Vec2(x, y);
		const screen = viewport.worldToScreen(world);
		return { raw: { target: { closest: () => null } }, screen, client: screen, world } as unknown as ToolMouseEvent;
	};
	const click = (x: number, y: number) => tool.onMouseDown(event(x, y));
	const preview = (x: number, y: number) => {
		const { world, screen } = event(x, y);
		tool.renderPreview({
			sketch,
			viewport,
			cursorScreen: screen,
			cursorWorld: world,
			isConstruction: false,
			snap: null,
			targetGroup: {} as SVGGElement,
		});
	};
	const tab = (shiftKey = false) => tool.onKeyDown({ key: 'Tab', preventDefault() {}, shiftKey } as KeyboardEvent);
	return {
		tool,
		sketch,
		a,
		b,
		click,
		preview,
		tab,
		edits,
		hover: (circle?: typeof a) => {
			hit = circle;
		},
	};
}

test('picking both contours previews center, gap and span without modifying the sketch until placement', t => {
	const { tool, sketch, a, b, click, preview, hover, edits } = placement(false);
	const seen: number[] = [];
	t.mock.method(DistanceConstraint.prototype, 'renderDimension', function (this: DistanceConstraint) {
		seen.push(this.targetDistance);
	});
	hover(a);
	click(20, 20);
	assert.ok(tool.canHighlight({ type: 'circle', id: b.id }));
	hover(b);
	preview(55, 20);
	click(55, 20);
	hover();
	preview(35, 40);
	preview(35, 20);
	preview(80, 50);
	assert.deepEqual(seen, [50, 50, 35, 65]);
	assert.equal(sketch.constraints.size, 0);
	click(80, 50);
	assert.equal(edits.length, 1);
	assert.equal(edits[0].targetDistance, 65);
	assert.equal(sketch.constraints.size, 1);
	assert.ok(sketch.undo());
	assert.equal(sketch.constraints.size, 0);
	assert.ok(sketch.redo());
	assert.equal((sketch.constraints.get(edits[0].id) as DistanceConstraint).perimeterMode, 'span');
});

test('Tab cycles from the automatic preview, Shift+Tab reverses and moving the label keeps the chosen mode', t => {
	const { preview, click, tab, edits, sketch } = placement();
	const seen: number[] = [];
	t.mock.method(DistanceConstraint.prototype, 'renderDimension', function (this: DistanceConstraint) {
		seen.push(this.targetDistance);
	});
	preview(35, 20);
	assert.equal(tab(), true);
	preview(35, 45);
	tab();
	preview(35, 20);
	tab(true);
	preview(35, 20);
	tab(true);
	preview(35, 45);
	assert.deepEqual(seen, [35, 65, 50, 65, 35]);
	assert.equal(sketch.constraints.size, 0);
	click(35, 45);
	assert.equal(edits[0].perimeterMode, 'gap');
	assert.equal(edits[0].targetDistance, 35);
});

test('nested gap can be picked directly, cancelling clears the manual choice', t => {
	const { tool, preview, tab, click, sketch, a, b, edits } = placement(true, 15, 34, 9);
	const seen: number[] = [];
	t.mock.method(DistanceConstraint.prototype, 'renderDimension', function (this: DistanceConstraint) {
		seen.push(this.targetDistance);
	});
	preview(39, 20);
	tab();
	preview(39, 20);
	assert.deepEqual(seen, [10, 15]);
	tool.cancel();
	assert.equal(sketch.constraints.size, 0);
	tool.beginCircleDistancePlacement(b.id, a.id);
	click(39, 20);
	assert.equal(edits[0].perimeterMode, 'insideSecond');
});

test('arcs accept center distance via the tool and have no perimeter choices', () => {
	const { sketch, b, click, tool, tab, edits } = placement(false);
	const arc = sketch.addArc(
		sketch.addPoint({ x: 20, y: -10 }).id,
		sketch.addPoint({ x: 32, y: -10 }).id,
		sketch.addPoint({ x: 20, y: 2 }).id,
		12,
		false
	);
	tool.beginCircleDistancePlacement(arc.id, b.id);
	assert.equal(tab(), undefined);
	click(30, 3);
	assert.equal(edits[0].targetDistance, 50);
	assert.equal(edits[0].circleIds, undefined);
});

test('a gap is independent of the line joining its centers', () => {
	const { sketch, a, b, p, q } = scene();
	const line = sketch.addLine(p.id, q.id);
	const gap = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'gap')!;
	assert.ok(!sketch.getConstraintsForEntity('line', line.id).includes(gap));
	assert.ok(sketch.getConstraintsForEntity('circle', a.id).includes(gap));
	assert.ok(sketch.getConstraintsForEntity('circle', b.id).includes(gap));
	assert.ok(sketch.setLineLength(line.id, 55));
	close(gap.targetDistance, 35);
	close(p.distanceTo(q), 55);
});

for (const mode of ['gap', 'span'] as const) {
	test(mode + ' supports named dimensions on oblique centers and rejects an impossible edit', () => {
		const { sketch, a, b, p, q } = scene();
		q.x = 40;
		q.y = 60;
		sketch.addRadiusConstraint(a.id, 10);
		sketch.addRadiusConstraint(b.id, 5);
		sketch.addParameter('size', '45');
		const c = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, mode)!;
		assert.ok(sketch.updateDimensionalConstraint(c.id, 'size + 5'));
		close(p.distanceTo(q), mode === 'gap' ? 65 : 35);
		assert.ok(sketch.updateParameter('size', 'size', '55').success);
		close(p.distanceTo(q), mode === 'gap' ? 75 : 45);
		assert.equal(c.expression, 'size + 5');
		const before = sketch.takeSnapshot();
		assert.equal(sketch.updateDimensionalConstraint(c.id, mode === 'gap' ? -1 : 5), false);
		assert.deepEqual(sketch.takeSnapshot(), before);
	});
}

test('when a second outline is on an axis it takes precedence over the axis', () => {
	const { tool, sketch, a, b, click, hover, edits } = placement(false);
	tool.beginRadiusPlacement(a.id);
	tool.context!.findLineNear = () => sketch.getLine('axis_x')!;
	hover(b);
	click(55, 20);
	assert.equal(sketch.constraints.size, 0);
	click(35, 45);
	assert.equal(edits[0].targetDistance, 50);
});

test('a typed gap can be satisfied by a radius when both centers are fixed', () => {
	const { sketch, a, b, p, q } = scene();
	sketch.addFixedConstraint(q.id);
	sketch.addRadiusConstraint(a.id, 10);
	const gap = sketch.addCircleDistanceConstraint(a.id, b.id, undefined, 'gap')!;
	assert.ok(sketch.updateDimensionalConstraint(gap.id, 30));
	close(b.radius, 10);
	close(p.distanceTo(q), 50);
});
