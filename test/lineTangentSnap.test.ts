import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LineTool } from '../src/canvas/tools/primitives/line';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import {
	applyAutoOrientation,
	applySnapConstraint,
	computeAxisSnappedWorldPos,
	findSnapTarget,
} from '../src/canvas/snapping';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

function scene() {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
	const center = pt(40, 40);
	const tool = new LineTool();
	const flags = { isSnappingEnabled: true, isSnapModifierPressed: false };
	const ctx = {
		sketch,
		viewport,
		lineType: 'solid',
		get isSnappingEnabled() {
			return flags.isSnappingEnabled;
		},
		get isSnapModifierPressed() {
			return flags.isSnapModifierPressed;
		},
		renderer: { clearPreviews() {} },
		setCursor() {},
		requestRender() {},
		applySnapConstraintIfNeeded: (id: string, snap: ToolMouseEvent['snap']) => applySnapConstraint(sketch, id, snap),
		applyAutoOrientationConstraint: (a: string, b: string) => applyAutoOrientation(sketch, a, b),
		getAxisSnappedWorldPos: (a: Vec2, b: Vec2, snap: ToolMouseEvent['snap']) =>
			computeAxisSnappedWorldPos(a, b, snap, flags.isSnapModifierPressed),
	} as ToolContext;
	tool.activate(ctx);
	const event = (x: number, y: number) => {
		const world = new Vec2(x, y);
		const screen = viewport.worldToScreen(world);
		const snap = findSnapTarget(sketch, viewport, screen, { activeTool: 'line', ...flags });
		return { raw: { preventDefault() {} }, world, screen, client: screen, snap } as ToolMouseEvent;
	};
	const click = (x: number, y: number) => tool.onMouseDown(event(x, y));
	const constraints = () => [...sketch.constraints.values()].map(c => c.type).sort();
	return { sketch, viewport, center, pt, tool, click, event, flags, constraints };
}

for (const sign of [1, -1]) {
	test(`nearest tangent from an external point, branch ${sign}, follows radius edits after undo, redo and SVG`, () => {
		const { sketch, center, pt, click, tool, event } = scene();
		const circle = sketch.addCircle(center.id, 30);
		const radius = sketch.addRadiusConstraint(circle.id, 30, 'radius')!;
		const start = pt(90, 40);
		sketch.clearHistory();
		click(start.x, start.y);
		tool.onMouseMove(event(59, 40 + 24 * sign));
		assert.equal(tool.popup.getNumericValue('length'), 40);
		click(59, 40 + 24 * sign);
		assert.equal(tool.popup.isOpen(), false);
		const [line] = sketch.lines.values();
		assert.equal(line.p1Id, start.id);
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 58, y: 40 + 24 * sign }) < 1e-7);
		assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 0);
		assert.ok(sketch.undo());
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.constraints.size, 1);
		assert.ok(sketch.redo());
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		assert.ok(copy.updateDimensionalConstraint(radius.id, 35));
		const end = copy.points.get(line.p2Id)!;
		assert.ok(end.distanceTo({ x: 64.5, y: 40 + sign * Math.sqrt(35 ** 2 - 24.5 ** 2) }) < 1e-6);
		assert.equal(copy.lastSolverResult?.degreesOfFreedom, 0);
	});

	test(`tangent from an existing point on a circle keeps a typed length and direction ${sign}`, () => {
		const { sketch, center, click, tool, event, constraints } = scene();
		const circle = sketch.addCircle(center.id, 30);
		const radius = sketch.addRadiusConstraint(circle.id, 30, 'radius')!;
		const p = sketch.addPoint({ x: 58, y: 64 });
		sketch.addPointOnCircleConstraint(p.id, circle.id);
		click(58, 64);
		tool.onMouseMove(event(58 + 32 * sign, 64 - 24 * sign + 0.3));
		tool.popup.setValue('length', '10 + 15');
		tool.popup.setLocked('length', true, true);
		tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
		tool.cancel();
		const [line] = sketch.lines.values();
		assert.equal(line.p1Id, p.id);
		assert.equal(constraints().filter(type => type === 'point_on_circle').length, 1);
		assert.ok(constraints().includes('tangent_line_circle'));
		assert.equal(sketch.getDistanceConstraint(p.id, line.p2Id)?.expression, '10 + 15');
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 58 + 20 * sign, y: 64 - 15 * sign }) < 1e-6);
		assert.ok(sketch.updateDimensionalConstraint(radius.id, 35));
		const a = sketch.points.get(line.p1Id)!;
		const b = sketch.points.get(line.p2Id)!;
		assert.ok(Math.abs(a.distanceTo(b) - 25) < 1e-6);
		assert.ok(Math.abs(a.clone().sub(center).dot(b.clone().sub(a))) < 1e-5);
		assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
	});
}

test('a fresh quadrant start creates exactly one contact, with no competing vertical constraint', () => {
	const { sketch, center, click, constraints } = scene();
	sketch.addCircle(center.id, 30);
	click(70, 40);
	click(70.4, 80);
	assert.deepEqual(constraints(), ['horizontal', 'point_on_circle', 'tangent_line_circle']);
	const [line] = sketch.lines.values();
	assert.equal(sketch.points.get(line.p2Id)!.x, 70);
});

test('an arc endpoint is already on the arc and needs only tangency', () => {
	const { sketch, center, pt, click, constraints } = scene();
	const start = pt(58, 64);
	sketch.addArc(center.id, start.id, pt(10, 40).id, 30, false);
	click(58, 64);
	click(90.2, 40);
	assert.deepEqual(constraints(), ['arc_endpoints', 'tangent_line_circle']);
	assert.equal([...sketch.lines.values()][0].p1Id, start.id);
});

test('a short tangent starting on the arc escapes the ordinary curve snap band', () => {
	const { sketch, center, pt, click, event, constraints } = scene();
	sketch.addArc(center.id, pt(70, 40).id, pt(40, 70).id, 30, false);
	click(58, 64);
	const target = event(54, 67);
	assert.equal(target.snap?.type, 'circle');
	assert.equal(target.snap?.feature, undefined);
	click(54, 67);
	const [line] = sketch.lines.values();
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 54, y: 67 }) < 1e-6);
	assert.deepEqual(constraints(), ['arc_endpoints', 'point_on_circle', 'tangent_line_circle']);
});

test('removing the endpoint contact lets the endpoint slide along the tangent', () => {
	const { sketch, center, pt, click } = scene();
	const circle = sketch.addCircle(center.id, 30);
	sketch.addRadiusConstraint(circle.id, 30, 'radius');
	pt(90, 40);
	click(90, 40);
	click(58, 64);
	const contact = [...sketch.constraints.values()].find(c => c.type === 'point_on_circle')!;
	sketch.removeConstraint(contact.id);
	const [line] = sketch.lines.values();
	const end = sketch.points.get(line.p2Id)!;
	end.x = 50;
	end.y = 70;
	sketch.solve();
	assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
	assert.ok(end.distanceTo({ x: 50, y: 70 }) < 1e-6);
});

test('an incoming tangent must lie on the chosen arc sweep', () => {
	for (const clockwise of [true, false]) {
		for (const sign of [-1, 1]) {
			const { sketch, center, pt, click, constraints } = scene();
			sketch.addArc(center.id, pt(70, 40).id, pt(40, 70).id, 30, clockwise);
			click(90, 40);
			click(58, 40 + 24 * sign);
			assert.equal(constraints().includes('tangent_line_circle'), clockwise === sign < 0);
		}
	}
});

test('interior points, distant cursor positions and explicit overrides do not create a tangent', () => {
	for (const mode of ['inside', 'outside tolerance', 'vertex', 'modifier', 'disabled', 'angle', 'length']) {
		const { sketch, center, pt, tool, click, flags, constraints } = scene();
		sketch.addCircle(center.id, 30);
		if (mode === 'vertex') pt(58, 64);
		click(mode === 'inside' ? 45 : 90, 40);
		if (mode === 'angle' || mode === 'length') {
			tool.popup.setValue(mode, mode === 'angle' ? 140 : 30);
			tool.popup.setLocked(mode, true, true);
		}
		flags.isSnapModifierPressed = mode === 'modifier';
		flags.isSnappingEnabled = mode !== 'disabled';
		click(mode === 'outside tolerance' ? 63 : 58, mode === 'outside tolerance' ? 60 : 64);
		assert.equal(constraints().includes('tangent_line_circle'), false, mode);
	}
});
