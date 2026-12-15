import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeTrim, getAllGeoCurves, getTrimCandidate } from '../src/math/intersection';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import {
	AngleConstraint,
	DistanceConstraint,
	PointOnLineConstraint,
	PointToLineDistanceConstraint,
	TangentLineCircleConstraint,
} from '../src/solver/constraints';

function scene() {
	const sketch = new SketchDocument();
	const pt = (x: number, y: number, fixed = true) => sketch.addPoint({ x, y }, fixed);
	const cutter = (x: number) => sketch.addLine(pt(x, -10).id, pt(x, 30).id);
	function trim(id: string, x: number, y: number) {
		const curves = getAllGeoCurves(sketch);
		const candidate = getTrimCandidate(curves.find(c => c.id === id)!, curves, new Vec2(x, y))!;
		assert.ok(candidate);
		sketch.beginTransaction();
		executeTrim(sketch, candidate);
		sketch.commitTransaction();
		assert.notEqual(sketch.lastSolverResult?.status, 'OVER_CONSTRAINED');
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
	}
	return { sketch, pt, cutter, trim };
}

test('trimming the middle of a common tangent keeps each tangency on its own segment through undo, redo and SVG', () => {
	const { sketch, pt, cutter, trim } = scene();
	const a = pt(0, 10, false),
		b = pt(40, 10, false);
	const line = sketch.addLine(a.id, b.id, 'hidden');
	const contacts = [a, b].map(point => {
		const circle = sketch.addCircle(pt(point.x, 0).id, 10);
		sketch.addPointOnCircleConstraint(point.id, circle.id);
		const tangent = sketch.addTangentConstraint(line.id, circle.id)!;
		return { point, circle, tangent };
	});
	cutter(10);
	cutter(30);
	sketch.clearHistory();
	trim(line.id, 20, 10);
	assert.equal(sketch.lines.get(line.id), line);
	assert.equal(line.p1Id, a.id);
	const tail = [...sketch.lines.values()].find(l => l.p2Id === b.id)!;
	assert.notEqual(tail.id, line.id);
	assert.equal(tail.lineType, line.lineType);
	const check = (doc: SketchDocument) => {
		assert.equal(doc.lines.size, 4);
		assert.equal([...doc.constraints.values()].filter(c => c.type === 'tangent_line_circle').length, 2);
		for (const { point, circle, tangent } of contacts) {
			const c = doc.constraints.get(tangent.id);
			assert.ok(c instanceof TangentLineCircleConstraint);
			const fragment = doc.lines.get(point === a ? line.id : tail.id)!;
			assert.equal(c.circleId, circle.id);
			assert.equal(c.lineId, fragment.id);
			assert.equal(c.lineP1Id, fragment.p1Id);
			assert.equal(c.lineP2Id, fragment.p2Id);
			assert.ok(c.entityIds.includes(fragment.id));
		}
	};
	check(sketch);
	assert.ok(sketch.undo());
	assert.equal(sketch.lines.get(line.id)!.p2Id, b.id);
	assert.ok(!sketch.lines.has(tail.id));
	assert.ok(sketch.redo());
	check(sketch);
	const copy = new SketchDocument();
	assert.ok(copy.importSVG(sketch.exportSVG()).success);
	check(copy);
});

for (const start of [true, false]) {
	test(`trimming the ${start ? 'start' : 'end'} keeps the line, its parametric axis distance and a shared vertex`, () => {
		const { sketch, pt, cutter, trim } = scene();
		const a = pt(0, 10, false),
			b = pt(40, 10, false);
		const line = sketch.addLine(a.id, b.id);
		const shared = start ? a : b;
		const adjacent = sketch.addLine(shared.id, pt(shared.x, 20).id);
		sketch.addParameter('height', '10');
		const distance = sketch.addLineToAxisDistanceConstraint(line.id, 'x', 10)!;
		assert.ok(sketch.updateDimensionalConstraint(distance.id, 'height'));
		cutter(20);
		trim(line.id, start ? 5 : 35, 10);
		assert.equal(sketch.lines.get(line.id), line);
		assert.equal(sketch.lines.size, 3);
		assert.equal(sketch.lines.get(adjacent.id)!.p1Id, shared.id);
		assert.equal(start ? line.p2Id : line.p1Id, start ? b.id : a.id);
		assert.ok(sketch.points.get(start ? line.p1Id : line.p2Id)!.distanceTo(new Vec2(20, 10)) < 1e-6);
		const updated = sketch.constraints.get(distance.id);
		assert.ok(updated instanceof PointToLineDistanceConstraint);
		assert.equal(updated.expression, 'height');
		assert.equal(updated.pointId, line.p1Id);
		assert.equal(updated.secondPointId, line.p2Id);
		assert.ok(sketch.updateParameter('height', 'height', '15').success);
		for (const id of [line.p1Id, line.p2Id]) assert.ok(Math.abs(sketch.points.get(id)!.y - 15) < 1e-6);
		assert.equal(shared.y, 10);
	});
}

test('point-on-line constraints follow the two remaining spans and disappear inside the gap', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(40, 10).id, pt(0, 10).id);
	const horizontal = sketch.addHorizontalConstraint(line.p1Id, line.p2Id)!;
	const [first, gap, last] = [35, 20, 5].map(x => sketch.addPointOnLineConstraint(pt(x, 10, false).id, line.id)!);
	cutter(10);
	cutter(30);
	trim(line.id, 20, 10);
	assert.ok(!sketch.constraints.has(gap.id));
	assert.ok(sketch.constraints.has(horizontal.id));
	const tail = [...sketch.lines.values()].find(l => sketch.points.get(l.p2Id)!.x === 0)!;
	for (const [contact, fragment] of [
		[first, line],
		[last, tail],
	] as const) {
		const c = sketch.constraints.get(contact.id);
		assert.ok(c instanceof PointOnLineConstraint);
		assert.equal(c.pointId, contact.pointId);
		assert.equal(c.lineP1Id, fragment.p1Id);
		assert.equal(c.lineP2Id, fragment.p2Id);
	}
});

test('trimming away one contact of a common tangent removes only that tangency and the unused endpoint', () => {
	const { sketch, pt, cutter, trim } = scene();
	const a = pt(0, 10, false),
		b = pt(40, 10, false);
	const line = sketch.addLine(a.id, b.id);
	const [left, right] = [a, b].map(p => sketch.addTangentConstraint(line.id, sketch.addCircle(pt(p.x, 0).id, 10).id)!);
	cutter(20);
	trim(line.id, 5, 10);
	assert.ok(!sketch.points.has(a.id));
	assert.ok(!sketch.constraints.has(left.id));
	const kept = sketch.constraints.get(right.id);
	assert.ok(kept instanceof TangentLineCircleConstraint);
	assert.equal(kept.lineId, line.id);
	assert.equal(kept.lineP1Id, line.p1Id);
	assert.equal(kept.lineP2Id, b.id);
});

test('an angle expression survives trimming and drives the new end on the cutting line', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(0, 0).id, pt(20, 20, false).id);
	sketch.addParameter('slope', '45');
	const angle = sketch.addAngleConstraint(line.id, 'axis_x', 45)!;
	assert.ok(sketch.updateDimensionalConstraint(angle.id, 'slope'));
	cutter(10);
	trim(line.id, 15, 15);
	const c = sketch.constraints.get(angle.id);
	assert.ok(c instanceof AngleConstraint);
	assert.equal(c.expression, 'slope');
	assert.equal(c.l1P2, line.p2Id);
	assert.ok(sketch.updateParameter('slope', 'slope', '30').success);
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(10, 10 / Math.sqrt(3))) < 1e-5);
});

test('the reference length measures the shortened segment', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(0, 10).id, pt(40, 10).id);
	const length = sketch.addDistanceConstraint(line.p1Id, line.p2Id, 40)!;
	assert.ok(length.isReference);
	cutter(10);
	trim(line.id, 20, 10);
	const updated = sketch.constraints.get(length.id);
	assert.ok(updated instanceof DistanceConstraint && updated.isReference);
	assert.equal(updated.p2Id, line.p2Id);
	assert.ok(Math.abs(updated.targetDistance - 10) < 1e-6);
});

test('trimming the anchor of an Equal group keeps the untrimmed lines equal without moving them', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(0, 10).id, pt(40, 10, false).id);
	const others = [40, 60].map(y => sketch.addLine(pt(0, y).id, pt(40, y, false).id));
	for (const other of others) assert.ok(sketch.addEqualLengthConstraint(line.id, other.id));
	cutter(10);
	trim(line.id, 20, 10);
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(10, 10)) < 1e-6);
	const lengths = () => others.map(l => sketch.points.get(l.p1Id)!.distanceTo(sketch.points.get(l.p2Id)!));
	assert.deepEqual(lengths(), [40, 40]);
	assert.equal([...sketch.constraints.values()].filter(c => c.type === 'equal_length').length, 1);
	assert.ok(sketch.addDistanceConstraint(others[0].p1Id, others[0].p2Id, 50));
	for (const length of lengths()) assert.ok(Math.abs(length - 50) < 1e-6);
});

test('a cutter endpoint on the line becomes the new shared vertex without a redundant constraint', () => {
	const { sketch, pt, trim } = scene();
	const line = sketch.addLine(pt(0, 10).id, pt(40, 10, false).id);
	const contact = pt(20, 10, false);
	sketch.addLine(contact.id, pt(20, 20).id);
	const on = sketch.addPointOnLineConstraint(contact.id, line.id)!;
	trim(line.id, 35, 10);
	assert.equal(line.p2Id, contact.id);
	assert.ok(!sketch.constraints.has(on.id));
	assert.equal(sketch.points.size, 3);
});

test('trimming one piece again keeps both pieces collinear as the distance parameter changes', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(0, 10, false).id, pt(50, 10, false).id);
	const end = line.p2Id;
	sketch.addParameter('height', '10');
	const distance = sketch.addLineToAxisDistanceConstraint(line.id, 'x', 10)!;
	assert.ok(sketch.updateDimensionalConstraint(distance.id, 'height'));
	cutter(20);
	cutter(30);
	trim(line.id, 25, 10);
	const tail = [...sketch.lines.values()].find(l => l.p2Id === end)!;
	cutter(40);
	trim(tail.id, 45, 10);
	assert.ok(!sketch.points.has(end));
	assert.ok(sketch.updateParameter('height', 'height', '14').success);
	for (const id of [line.p1Id, line.p2Id, tail.p1Id, tail.p2Id])
		assert.ok(Math.abs(sketch.points.get(id)!.y - 14) < 1e-5);
});

test('the old driving length and midpoint do not stretch the shortened line back to its original size', () => {
	const { sketch, pt, cutter, trim } = scene();
	const line = sketch.addLine(pt(0, 10).id, pt(40, 10, false).id);
	const mid = pt(20, 10, false);
	const midpoint = sketch.addMidpointConstraint(mid.id, line.id)!;
	const length = sketch.addDistanceConstraint(line.p1Id, line.p2Id, 40)!;
	assert.ok(!length.isReference);
	cutter(30);
	trim(line.id, 35, 10);
	assert.ok(!sketch.constraints.has(midpoint.id));
	assert.ok(!sketch.constraints.has(length.id));
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(30, 10)) < 1e-6);
	assert.ok(mid.distanceTo(new Vec2(20, 10)) < 1e-6);
});

test('a tangent at the cut itself stays attached to the new endpoint', () => {
	const { sketch, pt, trim } = scene();
	const line = sketch.addLine(pt(0, 10, false).id, pt(40, 10, false).id);
	const circle = sketch.addCircle(pt(20, 0).id, 10);
	const tangent = sketch.addTangentConstraint(line.id, circle.id)!;
	trim(line.id, 5, 10);
	const kept = sketch.constraints.get(tangent.id);
	assert.ok(kept instanceof TangentLineCircleConstraint);
	assert.equal(kept.lineP1Id, line.p1Id);
	assert.ok(sketch.points.get(line.p1Id)!.distanceTo(new Vec2(20, 10)) < 1e-6);
	assert.ok(
		sketch
			.getConstraintsForEntity('circle', circle.id)
			.some(c => c.type === 'point_on_circle' && c.entityIds.includes(line.p1Id))
	);
});

test('a dimension across the original endpoints survives a gap and a point on the extension follows the tail', () => {
	const { sketch, pt, cutter, trim } = scene();
	const a = pt(0, 10),
		b = pt(40, 10, false);
	const line = sketch.addLine(a.id, b.id);
	sketch.addParameter('width', '40');
	const width = sketch.addDistanceConstraint(a.id, b.id, 40)!;
	assert.ok(sketch.updateDimensionalConstraint(width.id, 'width'));
	const on = sketch.addPointOnLineConstraint(pt(50, 10, false).id, line.id)!;
	cutter(10);
	cutter(30);
	trim(line.id, 20, 10);
	const tail = [...sketch.lines.values()].find(l => l.p2Id === b.id)!;
	const updated = sketch.constraints.get(on.id);
	assert.ok(updated instanceof PointOnLineConstraint);
	assert.equal(updated.lineP1Id, tail.p1Id);
	assert.equal(updated.lineP2Id, tail.p2Id);
	assert.equal(sketch.constraints.get(width.id)?.expression, 'width');
	assert.ok(sketch.updateParameter('width', 'width', '45').success);
	assert.ok(Math.abs(a.distanceTo(b) - 45) < 1e-5);
});

test('trimming a circular pattern source keeps its ID and the point pairs of its copies', () => {
	const { sketch, pt, cutter, trim } = scene();
	const pivot = pt(0, 0);
	const line = sketch.addLine(pt(10, 10, false).id, pt(40, 10, false).id);
	const copy = sketch.generatePatternCopy(pivot.id, [line.id], 1, 2, 'full', 360)!;
	const pattern = sketch.addCircularPatternConstraint(pivot.id, [line.id], 'full', 360, 2, false, [], [copy])!;
	const before = structuredClone(copy.pointPairs);
	cutter(20);
	trim(line.id, 15, 10);
	assert.equal(sketch.lines.get(line.id), line);
	assert.equal(sketch.constraints.get(pattern.id), pattern);
	assert.deepEqual(pattern.copies[0].pointPairs, before);
	assert.ok(pattern.entityIds.every(id => sketch.getPrimitive(id)));
});
