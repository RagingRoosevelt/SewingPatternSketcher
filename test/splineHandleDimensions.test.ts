import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DimensionTool } from '../src/canvas/tools/constraints/dimension';
import { findHoverTarget } from '../src/canvas/tools/hoverTarget';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

/** A fit curve through three points away from the origin, with its first tangent handle. */
function curve() {
	const sketch = new SketchDocument();
	const points = [
		sketch.addPoint({ x: 100, y: 100 }),
		sketch.addPoint({ x: 150, y: 150 }),
		sketch.addPoint({ x: 200, y: 100 }),
	];
	for (const p of points) sketch.addFixedConstraint(p.id);
	const spline = sketch.addFitSpline(points.map(p => p.id))!;
	const handle = sketch.lines.get(spline.tangentLineIds![0])!;
	return { sketch, handle };
}

const length = (sketch: SketchDocument, a: string, b: string) => {
	const [p, q] = [sketch.points.get(a)!, sketch.points.get(b)!];
	return Math.hypot(q.x - p.x, q.y - p.y);
};

describe("dimensions on a curve's handles (CON-3)", () => {
	it('sets a tangent handle’s length and its angle to another line', () => {
		const { sketch, handle } = curve();
		assert.ok(sketch.addDistanceConstraint(handle.p1Id, handle.p2Id, 30));
		assert.ok(Math.abs(length(sketch, handle.p1Id, handle.p2Id) - 30) < 1e-3);
		assert.ok(sketch.addAngleConstraint(handle.id, 'axis_x', 45));
		const [p, q] = [sketch.points.get(handle.p1Id)!, sketch.points.get(handle.p2Id)!];
		const angle = (Math.atan2(Math.abs(q.y - p.y), Math.abs(q.x - p.x)) * 180) / Math.PI;
		assert.ok(Math.abs(angle - 45) < 0.5, `angle ${angle}`);
		assert.ok(Math.abs(length(sketch, handle.p1Id, handle.p2Id) - 30) < 1e-3, 'the length still holds');
	});

	it('lets the Dimension tool pick a handle', () => {
		const { sketch, handle } = curve();
		const viewport = new Viewport(800, 600);
		const [p, q] = [sketch.points.get(handle.p1Id)!, sketch.points.get(handle.p2Id)!];
		// Halfway along the handle, away from its ends and the curve's own points.
		const mid = viewport.worldToScreen(new Vec2((p.x + q.x) / 2, (p.y + q.y) / 2));
		const ctx = {
			sketch,
			viewport,
			findPointNear: () => null,
			findLineNear: () => handle,
			findCircleNear: () => null,
			findArcNear: () => null,
			findSplineNear: () => null,
		} as unknown as Parameters<typeof findHoverTarget>[0];
		const options = new DimensionTool().getHoverTargetOptions();
		assert.equal(findHoverTarget(ctx, mid, undefined, options)?.id, handle.id);
		// Other tools that leave handles out still do.
		assert.equal(findHoverTarget(ctx, mid, undefined, { allowSplineHandles: false })?.id, undefined);
	});

	it('finds a handle beside a constraint, which the Dimension tool has no use for', () => {
		const { sketch, handle } = curve();
		const viewport = new Viewport(800, 600);
		const [p, q] = [sketch.points.get(handle.p1Id)!, sketch.points.get(handle.p2Id)!];
		const mid = viewport.worldToScreen(new Vec2((p.x + q.x) / 2, (p.y + q.y) / 2));
		const fixed = [...sketch.constraints.values()][0];
		const near = { id: fixed.id, distanceTo: () => 0, isInternalConstraint: () => false };
		const ctx = {
			sketch,
			viewport,
			findPointNear: () => null,
			findLineNear: () => handle,
			findCircleNear: () => null,
			findArcNear: () => null,
			findSplineNear: () => null,
			findConstraintNear: () => near,
		} as unknown as Parameters<typeof findHoverTarget>[0];
		assert.equal(findHoverTarget(ctx, mid, undefined, { allowSplineHandles: true })?.type, 'constraint');
		assert.equal(findHoverTarget(ctx, mid, undefined, new DimensionTool().getHoverTargetOptions())?.id, handle.id);
	});
});
