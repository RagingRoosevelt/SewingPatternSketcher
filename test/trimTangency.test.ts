import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeBreak, executeTrim, getAllGeoCurves, getTrimCandidate } from '../src/math/intersection';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { ArcEndpointsConstraint } from '../src/solver/constraints/arcEndpoints';
import {
	AngleConstraint,
	EqualRadiusConstraint,
	PointOnCircleConstraint,
	RadiusConstraint,
	TangentCircleCircleConstraint,
	TangentLineCircleConstraint,
} from '../src/solver/constraints';

function scene() {
	const sketch = new SketchDocument();
	const pt = (x: number, y: number, fixed = true) => sketch.addPoint({ x, y }, fixed);
	function cut(id: string, x: number, y: number, operation = executeTrim) {
		const original = sketch.arcs.get(id);
		const curves = getAllGeoCurves(sketch);
		const candidate = getTrimCandidate(curves.find(c => c.id === id)!, curves, new Vec2(x, y))!;
		assert.ok(candidate && !candidate.isWholeEntity);
		sketch.beginTransaction();
		operation(sketch, candidate);
		sketch.commitTransaction();
		if (original && operation === executeTrim) {
			assert.equal(sketch.arcs.get(id), original);
		} else {
			assert.ok(!sketch.getPrimitive(id));
			assert.ok(![...sketch.constraints.values()].some(c => c.entityIds.includes(id)));
		}
		assert.notEqual(sketch.lastSolverResult?.status, 'OVER_CONSTRAINED');
	}
	return { sketch, pt, cut };
}

function tangents(sketch: SketchDocument) {
	return [...sketch.constraints.values()].filter(c => c instanceof TangentLineCircleConstraint);
}

for (const clockwise of [false, true]) {
	test(`trimming the ${clockwise ? 'end' : 'start'} updates the original arc and its endpoint constraint`, () => {
		const { sketch, pt, cut } = scene();
		const center = pt(0, 0),
			left = pt(-10, 0, false),
			right = pt(10, 0, false);
		const [start, end] = clockwise ? [left, right] : [right, left];
		const arc = sketch.addArc(center.id, start.id, end.id, 10, clockwise, 'hidden');
		const endpoints = [...sketch.constraints.values()].find(c => c instanceof ArcEndpointsConstraint)!;
		sketch.addParameter('dia', '20');
		const radius = sketch.addRadiusConstraint(arc.id, 10, 'diameter')!;
		assert.ok(sketch.updateDimensionalConstraint(radius.id, 'dia', 'diameter'));
		sketch.addLine(pt(0, -20).id, pt(0, 20).id);
		sketch.clearHistory();
		cut(arc.id, 7, 7);
		assert.equal(sketch.arcs.size, 1);
		assert.equal(arc.centerId, center.id);
		assert.equal(arc.clockwise, clockwise);
		assert.equal(arc.lineType, 'hidden');
		assert.equal(clockwise ? arc.startPointId : arc.endPointId, left.id);
		assert.ok(!sketch.points.has(right.id));
		const cutId = clockwise ? arc.endPointId : arc.startPointId;
		assert.ok(sketch.points.get(cutId)!.distanceTo(new Vec2(0, 10)) < 1e-6);
		const updated = sketch.constraints.get(endpoints.id);
		assert.ok(updated instanceof ArcEndpointsConstraint);
		assert.equal(updated.startPointId, arc.startPointId);
		assert.equal(updated.endPointId, arc.endPointId);
		assert.equal(sketch.constraints.get(radius.id), radius);
		assert.equal(radius.expression, 'dia');
		assert.equal(radius.displayMode, 'diameter');
		assert.ok(sketch.undo());
		assert.equal(sketch.arcs.get(arc.id)!.startPointId, start.id);
		assert.equal(sketch.arcs.get(arc.id)!.endPointId, end.id);
		assert.ok(sketch.redo());
		assert.ok(sketch.points.has(cutId));
		sketch.updateParameter('dia', 'dia', '24');
		assert.ok(Math.abs(sketch.arcs.get(arc.id)!.radius - 12) < 1e-6);
		assert.ok(sketch.points.get(cutId)!.distanceTo(new Vec2(0, 12)) < 1e-6);
	});
}

test('trimming the middle retains one radius dimension driving both fragments', () => {
	const { sketch, pt, cut } = scene();
	const start = pt(10, 0, false),
		end = pt(-10, 0, false);
	const arc = sketch.addArc(pt(0, 0).id, start.id, end.id, 10, false);
	const radius = sketch.addRadiusConstraint(arc.id, 10)!;
	const sweep = sketch.addArcAngleConstraint(arc.id, 180)!;
	assert.ok(!sweep.isReference);
	sketch.addLine(pt(-20, 6).id, pt(20, 6).id);
	cut(arc.id, 0, 10);
	assert.equal(sketch.arcs.size, 2);
	assert.equal(arc.startPointId, start.id);
	const other = [...sketch.arcs.values()].find(a => a.id !== arc.id)!;
	assert.equal(other.endPointId, end.id);
	assert.equal(other.centerId, arc.centerId);
	assert.ok(!sketch.constraints.has(sweep.id));
	assert.deepEqual(
		[...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint),
		[radius]
	);
	assert.ok(sketch.updateDimensionalConstraint(radius.id, 12));
	for (const fragment of sketch.arcs.values()) assert.ok(Math.abs(fragment.radius - 12) < 1e-6);
});

test('trimming both circles in an Equal group keeps their links to each other and to an arc', () => {
	const { sketch, pt, cut } = scene();
	const a = sketch.addCircle(pt(0, 0).id, 10);
	const b = sketch.addCircle(pt(40, 0).id, 10);
	const arc = sketch.addArc(pt(80, 0).id, pt(90, 0, false).id, pt(70, 0, false).id, 10);
	const ab = sketch.addEqualRadiusConstraint(a.id, b.id)!;
	const ca = sketch.addEqualRadiusConstraint(arc.id, a.id)!;
	const radius = sketch.addRadiusConstraint(arc.id, 10)!;
	sketch.addLine(pt(-20, 0).id, pt(60, 0).id);
	sketch.clearHistory();

	const checkPair = (id: string, first: string, second: string) => {
		const equal = sketch.constraints.get(id);
		assert.ok(equal instanceof EqualRadiusConstraint);
		assert.deepEqual([equal.circle1Id, equal.circle2Id], [first, second]);
		assert.deepEqual(equal.entityIds, [first, second]);
	};
	cut(a.id, 0, -10);
	const first = [...sketch.arcs.values()].find(item => item.centerId === a.centerId)!;
	checkPair(ab.id, first.id, b.id);
	checkPair(ca.id, arc.id, first.id);
	cut(b.id, 40, -10);
	const second = [...sketch.arcs.values()].find(item => item.centerId === b.centerId)!;
	checkPair(ab.id, first.id, second.id);
	assert.ok(sketch.undo());
	checkPair(ab.id, first.id, b.id);
	assert.ok(sketch.redo());
	checkPair(ab.id, first.id, second.id);
	checkPair(ca.id, arc.id, first.id);
	assert.ok(sketch.updateDimensionalConstraint(radius.id, 12));
	for (const item of sketch.arcs.values()) assert.ok(Math.abs(item.radius - 12) < 1e-6);
});

test('trimming an arc end or middle keeps every surviving fragment equal to its linked circle', () => {
	for (const middle of [false, true]) {
		const { sketch, pt, cut } = scene();
		const circle = sketch.addCircle(pt(40, 0).id, 10);
		const arc = sketch.addArc(pt(0, 0).id, pt(10, 0, false).id, pt(-10, 0, false).id, 10);
		const equal = sketch.addEqualRadiusConstraint(circle.id, arc.id)!;
		const radius = sketch.addRadiusConstraint(circle.id, 10, 'radius')!;
		if (middle) {
			sketch.addLine(pt(-20, 6).id, pt(20, 6).id);
			cut(arc.id, 0, 10);
		} else {
			sketch.addLine(pt(0, -20).id, pt(0, 20).id);
			cut(arc.id, 7, 7);
		}
		assert.equal(sketch.arcs.size, middle ? 2 : 1);
		assert.equal(sketch.constraints.get(equal.id), equal);
		assert.ok(sketch.updateDimensionalConstraint(radius.id, 12));
		for (const fragment of sketch.arcs.values()) assert.ok(Math.abs(fragment.radius - 12) < 1e-6);
	}
});

test('the reference angle measures the trimmed arc using its new endpoint', () => {
	const { sketch, pt, cut } = scene();
	const arc = sketch.addArc(pt(0, 0).id, pt(10, 0).id, pt(0, 10).id, 10, false);
	const angle = sketch.addArcAngleConstraint(arc.id, 120)!;
	assert.ok(angle.isReference);
	sketch.addLine(pt(6, -20).id, pt(6, 20).id);
	cut(arc.id, 9, 3);
	const measured = sketch.constraints.get(angle.id);
	assert.ok(measured instanceof AngleConstraint && measured.isReference);
	assert.equal(measured.l1P2, arc.startPointId);
	assert.equal(measured.l2P2, arc.endPointId);
	assert.ok(Math.abs(measured.targetAngle - (Math.atan2(6, 8) * 180) / Math.PI) < 1e-6);
});

test('trimming an arc up to a tangent line reuses its contact without a redundant point-on-circle', () => {
	const { sketch, pt, cut } = scene();
	const arc = sketch.addArc(pt(0, 0).id, pt(10, 0, false).id, pt(-10, 0, false).id, 10, false);
	const contact = pt(0, 10, false);
	const line = sketch.addLine(contact.id, pt(20, 10, false).id);
	const on = sketch.addPointOnCircleConstraint(contact.id, arc.id)!;
	const tangent = sketch.addTangentConstraint(line.id, arc.id)!;
	cut(arc.id, 7, 7);
	assert.equal(arc.startPointId, contact.id);
	assert.equal(sketch.constraints.get(tangent.id), tangent);
	assert.ok(!sketch.constraints.has(on.id));
});

test('trimming a whole arc still removes the arc and its associated constraints', () => {
	const { sketch, pt } = scene();
	const arc = sketch.addArc(pt(0, 0).id, pt(10, 0, false).id, pt(-10, 0, false).id, 10, false);
	sketch.addRadiusConstraint(arc.id, 10);
	const curves = getAllGeoCurves(sketch);
	const candidate = getTrimCandidate(curves.find(c => c.id === arc.id)!, curves, new Vec2(0, 10))!;
	assert.ok(candidate.isWholeEntity);
	executeTrim(sketch, candidate);
	assert.equal(sketch.arcs.size, 0);
	assert.ok(![...sketch.constraints.values()].some(c => c.entityIds.includes(arc.id)));
});

test('trimming two circles between their common tangents keeps four shared contacts through history and SVG', () => {
	const { sketch, pt, cut } = scene();
	const left = sketch.addCircle(pt(0, 0).id, 10);
	const right = sketch.addCircle(pt(40, 0).id, 10);
	for (const circle of [left, right]) sketch.addRadiusConstraint(circle.id, 10, 'radius');
	for (const y of [-10, 10]) {
		const a = pt(0, y, false),
			b = pt(40, y, false);
		const line = sketch.addLine(a.id, b.id);
		for (const [point, circle] of [
			[a, left],
			[b, right],
		] as const) {
			sketch.addPointOnCircleConstraint(point.id, circle.id);
			sketch.addTangentConstraint(line.id, circle.id);
		}
	}
	const ids = tangents(sketch)
		.map(c => c.id)
		.sort();
	assert.equal(ids.length, 4);
	sketch.clearHistory();
	cut(left.id, 10, 0);
	cut(right.id, 30, 0);
	assert.ok(sketch.undo());
	assert.ok(sketch.circles.has(right.id));
	assert.equal(tangents(sketch).length, 4);
	assert.ok(sketch.redo());
	const copy = new SketchDocument();
	assert.ok(copy.importSVG(sketch.exportSVG()).success);
	assert.deepEqual(
		tangents(copy)
			.map(c => c.id)
			.sort(),
		ids
	);
	assert.equal(copy.points.size, 6);
	assert.equal(copy.arcs.size, 2);
	const radius = [...copy.constraints.values()].find(c => c instanceof RadiusConstraint)!;
	assert.ok(copy.updateDimensionalConstraint(radius.id, 12));
	assert.equal(copy.lastSolverResult?.status, 'CONVERGED');
	assert.equal(copy.lastSolverResult?.degreesOfFreedom, 0);
	for (const c of tangents(copy)) {
		const arc = copy.arcs.get(c.circleId)!;
		const line = copy.lines.get(c.lineId!)!;
		const id = [line.p1Id, line.p2Id].find(id => id === arc.startPointId || id === arc.endPointId)!;
		const radial = copy.points.get(id)!.clone().sub(copy.points.get(arc.centerId)!);
		const direction = copy.points.get(line.p2Id)!.clone().sub(copy.points.get(line.p1Id)!).normalize();
		assert.ok(Math.abs(radial.dot(direction)) < 1e-6);
		assert.ok(Math.abs(radial.length() - arc.radius) < 1e-6);
	}
});

test('an interior contact keeps both tangency and point-on-circle on the surviving arc', () => {
	const { sketch, pt, cut } = scene();
	const circle = sketch.addCircle(pt(0, 0).id, 10);
	const contact = pt(0, 10, false);
	const line = sketch.addLine(contact.id, pt(20, 10, false).id);
	const on = sketch.addPointOnCircleConstraint(contact.id, circle.id)!;
	const tangent = sketch.addTangentConstraint(line.id, circle.id)!;
	sketch.addLine(pt(-20, 0).id, pt(20, 0).id);
	cut(circle.id, 0, -10);
	const [arc] = sketch.arcs.values();
	const moved = sketch.constraints.get(on.id);
	assert.ok(moved instanceof PointOnCircleConstraint);
	assert.equal(moved.circleId, arc.id);
	assert.equal(moved.pointId, contact.id);
	assert.equal(tangents(sketch)[0].id, tangent.id);
	assert.equal(tangents(sketch)[0].circleId, arc.id);
});

for (const operation of [executeTrim, executeBreak]) {
	test(`${operation.name} maps endpoint tangencies to separate fragments without duplicates`, () => {
		const { sketch, pt, cut } = scene();
		const a = pt(10, 0, false),
			b = pt(-10, 0, false);
		const arc = sketch.addArc(pt(0, 0).id, a.id, b.id, 10, false);
		for (const p of [a, b]) {
			const line = sketch.addLine(p.id, pt(p.x, -10, false).id);
			sketch.addTangentConstraint(line.id, arc.id);
		}
		sketch.addLine(pt(-20, 6).id, pt(20, 6).id);
		cut(arc.id, 0, 10, operation);
		assert.equal(sketch.arcs.size, operation === executeTrim ? 2 : 3);
		assert.equal(tangents(sketch).length, 2);
		for (const c of tangents(sketch)) {
			const fragment = sketch.arcs.get(c.circleId)!;
			assert.ok([fragment.startPointId, fragment.endPointId].includes(c.lineP1Id));
		}
	});
}

test('a tangency on the discarded arc end is removed, not moved to another fragment', () => {
	const { sketch, pt, cut } = scene();
	const a = pt(10, 0, false),
		b = pt(-10, 0, false);
	const arc = sketch.addArc(pt(0, 0).id, a.id, b.id, 10, false);
	const line = sketch.addLine(a.id, pt(10, -10, false).id);
	sketch.addTangentConstraint(line.id, arc.id);
	sketch.addLine(pt(0, -20).id, pt(0, 20).id);
	cut(arc.id, 7, 7);
	assert.equal(sketch.arcs.size, 1);
	assert.ok(sketch.lines.has(line.id));
	assert.equal(tangents(sketch).length, 0);
});

for (const internal of [true, false]) {
	test(`trimming a circle preserves circle-circle tangency, internal=${internal}`, () => {
		const { sketch, pt, cut } = scene();
		const first = sketch.addCircle(pt(0, 0).id, 10);
		const second = sketch.addCircle(pt(0, internal ? 6 : 14).id, 4);
		const tangent = sketch.addCircleTangentConstraint(second.id, first.id)!;
		sketch.addLine(pt(-20, 0).id, pt(20, 0).id);
		cut(first.id, 0, -10);
		const [arc] = sketch.arcs.values();
		const updated = sketch.constraints.get(tangent.id);
		assert.ok(updated instanceof TangentCircleCircleConstraint);
		assert.equal(updated.circle1Id, second.id);
		assert.equal(updated.circle2Id, arc.id);
		assert.equal(updated.isInternal, internal);
		assert.equal(updated.outerCircleId, internal ? arc.id : null);
	});
}
