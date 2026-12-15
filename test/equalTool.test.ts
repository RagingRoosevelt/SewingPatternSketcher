import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import { ConstraintTool } from '../src/canvas/tools/constraints/constraint';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { EqualLengthConstraint, EqualRadiusConstraint } from '../src/solver/constraints';

test('Equal applies to all box-selected lines in one undo step', () => {
	const sketch = new SketchDocument();
	const lines = [10, 20, 30].map(length => {
		const start = sketch.addPoint({ x: 0, y: length });
		const end = sketch.addPoint({ x: length, y: length });
		return sketch.addLine(start.id, end.id);
	});
	sketch.clearHistory();
	const viewport = new Viewport(800, 600);
	const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
		sketch,
		viewport,
		activeTool: 'select',
		tools: new Map([['equal', new ConstraintTool('equal')]]),
		highlightManager: { clear() {} },
		renderer: { updateRegionHover() {} },
		svg: { style: {}, classList: { toggle() {} } },
		cancelDrawing() {},
		updateCursor() {},
		render() {},
	});
	interaction.finishBoxSelection(
		viewport.worldToScreen(new Vec2(-5, 5)),
		viewport.worldToScreen(new Vec2(35, 35)),
		false
	);
	assert.equal(sketch.selection.lineIds.size, 3);
	assert.equal(sketch.selection.pointIds.size, 6);
	interaction.setTool('equal');

	assert.equal(sketch.constraints.size, 2);
	for (const constraint of sketch.constraints.values()) assert.ok(constraint instanceof EqualLengthConstraint);
	const lengths = () => lines.map(l => sketch.getPoint(l.p1Id)!.distanceTo(sketch.getPoint(l.p2Id)!));
	const [first, ...rest] = lengths();
	assert.ok(rest.every(length => Math.abs(length - first) < 1e-4));
	assert.ok(sketch.undo());
	assert.equal(sketch.constraints.size, 0);
	assert.deepEqual(lengths(), [10, 20, 30]);
});

test('Equal links circles and arcs together and reuses an existing pair', () => {
	const sketch = new SketchDocument();
	const a = sketch.addCircle(sketch.addPoint({ x: 0, y: 0 }).id, 10);
	const b = sketch.addCircle(sketch.addPoint({ x: 50, y: 0 }).id, 15);
	const arcs = [20, 25].map((radius, i) => {
		const x = 100 + 50 * i;
		const center = sketch.addPoint({ x, y: 0 });
		const start = sketch.addPoint({ x: x + radius, y: 0 });
		const end = sketch.addPoint({ x, y: radius });
		return sketch.addArc(center.id, start.id, end.id, radius);
	});
	sketch.selectEntities([a, b]);
	assert.ok(ConstraintTool.applyConstraintToSelection('equal', { sketch, showToast() {} }));
	sketch.selectEntities(arcs, true);
	assert.ok(ConstraintTool.canApplyConstraint(sketch, 'equal'));
	assert.ok(ConstraintTool.applyConstraintToSelection('equal', { sketch, showToast() {} }));
	assert.equal([...sketch.constraints.values()].filter(c => c instanceof EqualRadiusConstraint).length, 3);
	for (const curve of [b, ...arcs]) assert.ok(Math.abs(a.radius - curve.radius) < 1e-4);
});

test('Equal does not apply to a single curve or a mix of lines and circles', () => {
	const sketch = new SketchDocument();
	const center = sketch.addPoint({ x: 0, y: 0 });
	const circle = sketch.addCircle(center.id, 10);
	sketch.selectEntities([circle]);
	assert.equal(ConstraintTool.canApplyConstraint(sketch, 'equal'), false);
	const a = sketch.addLine(center.id, sketch.addPoint({ x: 10, y: 0 }).id);
	const b = sketch.addLine(center.id, sketch.addPoint({ x: 0, y: 20 }).id);
	sketch.selectEntities([a, b], true);
	assert.equal(ConstraintTool.canApplyConstraint(sketch, 'equal'), false);
	assert.equal(ConstraintTool.applyConstraintToSelection('equal', { sketch, showToast() {} }), false);
	assert.equal(sketch.constraints.size, 0);
});

test('Equal rejects conflicting radii without keeping partial constraints', () => {
	const sketch = new SketchDocument();
	const circles = [10, 15, 20].map(r => sketch.addCircle(sketch.addPoint({ x: r * 10, y: 0 }).id, r));
	sketch.addRadiusConstraint(circles[0].id, 10);
	sketch.addRadiusConstraint(circles[2].id, 20);
	sketch.clearHistory();
	sketch.selectEntities(circles);
	const messages: string[] = [];
	assert.equal(
		ConstraintTool.applyConstraintToSelection('equal', { sketch, showToast: msg => messages.push(msg) }),
		false
	);
	assert.deepEqual(messages, ['Failed to solve']);
	assert.equal(sketch.constraints.size, 2);
	assert.deepEqual(
		circles.map(c => c.radius),
		[10, 15, 20]
	);
	assert.equal(sketch.canUndo(), false);
});
