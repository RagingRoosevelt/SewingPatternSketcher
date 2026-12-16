import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeBreak, getAllGeoCurves, getTrimCandidate } from '../src/math/intersection';
import { executeExtend, findExtendCandidate } from '../src/math/extend';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import {
	AngleConstraint,
	CircularPatternConstraint,
	EqualRadiusConstraint,
	PointOnLineConstraint,
	PointOnCircleConstraint,
	RadiusConstraint,
	TangentLineCircleConstraint,
} from '../src/solver/constraints';

function scene() {
	const sketch = new SketchDocument();
	const pt = (x: number, y: number, fixed = false) => sketch.addPoint({ x, y }, fixed);
	const cutter = (x: number) => sketch.addLine(pt(x, -20, true).id, pt(x, 30, true).id);
	function edit(operation: 'break' | 'extend', id: string, x: number, y: number) {
		const curves = getAllGeoCurves(sketch);
		const target = curves.find(c => c.id === id)!;
		const cursor = new Vec2(x, y);
		sketch.clearHistory();
		sketch.beginTransaction();
		if (operation === 'break') {
			const candidate = getTrimCandidate(target, curves, cursor)!;
			assert.ok(candidate && !candidate.isWholeEntity);
			executeBreak(sketch, candidate);
		} else {
			const candidate = findExtendCandidate(sketch, target, curves, cursor)!;
			assert.ok(candidate);
			assert.ok(executeExtend(sketch, candidate));
		}
		sketch.commitTransaction();
		assert.notEqual(sketch.lastSolverResult?.status, 'OVER_CONSTRAINED');
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
	}
	function radius(id: string) {
		sketch.addParameter('dia', '20');
		const dimension = sketch.addRadiusConstraint(id, 10, 'diameter')!;
		assert.ok(sketch.updateDimensionalConstraint(dimension.id, 'dia', 'diameter'));
		return dimension.id;
	}
	return { sketch, pt, cutter, edit, radius };
}

test('Break keeps the first line, the total length and contacts on all three pieces', () => {
	const { sketch, pt, cutter, edit } = scene();
	const a = pt(0, 10),
		b = pt(40, 10);
	const line = sketch.addLine(a.id, b.id, 'hidden');
	const [left, right] = [a, b].map(p => {
		const circle = sketch.addCircle(pt(p.x, 0, true).id, 10);
		sketch.addPointOnCircleConstraint(p.id, circle.id);
		return sketch.addTangentConstraint(line.id, circle.id)!;
	});
	const on = sketch.addPointOnLineConstraint(pt(15, 10).id, line.id)!;
	const length = sketch.addDistanceConstraint(a.id, b.id, 40)!;
	cutter(10);
	cutter(30);
	edit('break', line.id, 20, 10);
	assert.equal(sketch.lines.get(line.id), line);
	const [first, middle, last] = [...sketch.lines.values()].filter(l => l.lineType === 'hidden');
	assert.equal(first.p1Id, a.id);
	assert.equal(first.p2Id, middle.p1Id);
	assert.equal(middle.p2Id, last.p1Id);
	assert.equal(last.p2Id, b.id);
	for (const [tangent, piece] of [
		[left, first],
		[right, last],
	] as const) {
		const c = sketch.constraints.get(tangent.id);
		assert.ok(c instanceof TangentLineCircleConstraint);
		assert.equal(c.lineId, piece.id);
		assert.deepEqual([c.lineP1Id, c.lineP2Id], [piece.p1Id, piece.p2Id]);
	}
	const contact = sketch.constraints.get(on.id);
	assert.ok(contact instanceof PointOnLineConstraint);
	assert.deepEqual([contact.lineP1Id, contact.lineP2Id], [middle.p1Id, middle.p2Id]);
	assert.deepEqual(sketch.constraints.get(length.id)?.entityIds, [a.id, b.id]);
	assert.ok(sketch.undo());
	assert.equal(sketch.lines.get(line.id)!.p2Id, b.id);
	assert.ok(sketch.redo());
	assert.equal(sketch.lines.get(line.id)!.p2Id, middle.p1Id);
});

test('Break keeps Equal and Midpoint on the full span when splitting a line once', () => {
	const { sketch, pt, cutter, edit } = scene();
	const a = pt(0, 10, true),
		b = pt(40, 10);
	const line = sketch.addLine(a.id, b.id);
	const other = sketch.addLine(pt(0, 50, true).id, pt(40, 50, true).id);
	const eq = sketch.addEqualLengthConstraint(line.id, other.id)!;
	const mid = sketch.addMidpointConstraint(pt(20, 10).id, line.id)!;
	cutter(10);
	edit('break', line.id, 5, 10);
	assert.equal(sketch.lines.get(line.id), line);
	assert.equal(sketch.lines.size, 4);
	for (const c of [eq, mid]) assert.ok(sketch.constraints.get(c.id)?.entityIds.includes(b.id));
	assert.ok(Math.abs(a.distanceTo(b) - 40) < 1e-6);
});

for (const kind of ['arc', 'circle'] as const) {
	test(`Break keeps one parametric diameter and Equal when splitting ${kind} geometry`, () => {
		const { sketch, pt, edit, radius } = scene();
		const center = pt(0, 0, true);
		const original =
			kind === 'arc'
				? sketch.addArc(center.id, pt(10, 0).id, pt(-10, 0).id, 10, false)
				: sketch.addCircle(center.id, 10);
		const other = sketch.addCircle(pt(50, 0, true).id, 10);
		const dim = radius(original.id);
		const equal = sketch.addEqualRadiusConstraint(original.id, other.id)!;
		sketch.addLine(pt(-20, 6, true).id, pt(20, 6, true).id);
		edit('break', original.id, 0, 10);
		assert.equal(sketch.arcs.size, kind === 'arc' ? 3 : 2);
		if (kind === 'arc') assert.equal(sketch.arcs.get(original.id), original);
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		const c = copy.constraints.get(dim);
		assert.ok(c instanceof RadiusConstraint && copy.arcs.has(c.circleId));
		assert.equal(c.expression, 'dia');
		assert.equal(c.displayMode, 'diameter');
		assert.equal([...copy.constraints.values()].filter(c => c.type === 'radius').length, 1);
		const link = copy.constraints.get(equal.id);
		assert.ok(link instanceof EqualRadiusConstraint && link.circle1Id === c.circleId);
		assert.ok(copy.updateParameter('dia', 'dia', '24').success);
		for (const item of [...copy.arcs.values(), ...copy.circles.values()]) assert.ok(Math.abs(item.radius - 12) < 1e-5);
	});
}

test('Extend changes only the selected line at a shared corner and keeps its existing contacts', () => {
	const { sketch, pt, cutter, edit } = scene();
	const a = pt(0, 10),
		b = pt(20, 10);
	const line = sketch.addLine(a.id, b.id);
	const adjacent = sketch.addLine(b.id, pt(20, 30).id);
	const circle = sketch.addCircle(pt(10, 0, true).id, 10);
	const adjacentCircle = sketch.addCircle(pt(30, 25, true).id, 10);
	const tangent = sketch.addTangentConstraint(line.id, circle.id)!;
	const neighbor = sketch.addTangentConstraint(adjacent.id, adjacentCircle.id)!;
	const on = sketch.addPointOnLineConstraint(pt(5, 10).id, line.id)!;
	cutter(50);
	edit('extend', line.id, 19, 10);
	assert.equal(sketch.lines.get(line.id), line);
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(50, 10)) < 1e-6);
	assert.equal(adjacent.p1Id, b.id);
	assert.equal(sketch.constraints.get(neighbor.id), neighbor);
	assert.ok(neighbor.entityIds.includes(b.id));
	assert.ok(!neighbor.entityIds.includes(line.p2Id));
	for (const original of [on, tangent]) {
		const c = sketch.constraints.get(original.id);
		assert.ok(c instanceof PointOnLineConstraint || c instanceof TangentLineCircleConstraint);
		assert.equal(c.lineP2Id, line.p2Id);
	}
	assert.ok(sketch.constraints.get(tangent.id)?.entityIds.includes(line.id));
});

test('Extend closes an arc without losing its diameter, Equal or tangent endpoint', () => {
	const { sketch, pt, edit, radius } = scene();
	const a = pt(10, 0),
		b = pt(0, 10);
	const arc = sketch.addArc(pt(0, 0, true).id, a.id, b.id, 10, false);
	const dim = radius(arc.id);
	const line = sketch.addLine(a.id, pt(10, -10).id);
	const tangent = sketch.addTangentConstraint(line.id, arc.id)!;
	const other = sketch.addCircle(pt(40, 0, true).id, 10);
	const eq = sketch.addEqualRadiusConstraint(arc.id, other.id)!;
	edit('extend', arc.id, 1, 10);
	const circle = [...sketch.circles.values()].find(c => c.id !== other.id)!;
	assert.ok(circle && !sketch.arcs.has(arc.id));
	for (const id of [dim, tangent.id, eq.id]) assert.ok(sketch.constraints.get(id)?.entityIds.includes(circle.id));
	assert.ok(
		[...sketch.constraints.values()].some(
			c => c instanceof PointOnCircleConstraint && c.pointId === a.id && c.circleId === circle.id
		)
	);
	assert.ok(sketch.undo());
	assert.ok(sketch.arcs.has(arc.id));
	assert.ok(sketch.redo());
	assert.equal(sketch.constraints.get(dim)?.expression, 'dia');
	assert.ok(sketch.updateParameter('dia', 'dia', '24').success);
	assert.ok(Math.abs(sketch.circles.get(other.id)!.radius - 12) < 1e-5);
	assert.ok(Math.abs(sketch.points.get(a.id)!.distanceTo(sketch.points.get(circle.centerId)!) - 12) < 1e-5);
});

test('Break measures the original clockwise reflex angle between the outer radii through SVG', () => {
	const { sketch, pt, cutter, edit } = scene();
	const arc = sketch.addArc(pt(0, 0, true).id, pt(10, 0, true).id, pt(0, 10, true).id, 10, true);
	const end = arc.endPointId;
	const angle = sketch.addArcAngleConstraint(arc.id, 120, 40, -1)!;
	assert.ok(angle.isReference);
	assert.equal(angle.targetAngle, 270);
	cutter(-5);
	edit('break', arc.id, -10, 0);
	assert.equal(angle.targetAngle, 270);
	assert.notEqual(arc.endPointId, end);
	const reopened = new SketchDocument();
	assert.ok(reopened.importSVG(sketch.exportSVG()).success);
	const c = reopened.constraints.get(angle.id);
	assert.ok(c instanceof AngleConstraint && c.isReference);
	assert.equal(c.l2P2, end);
	assert.equal(c.targetAngle, 270);
});

test('Extend keeps a shared arc endpoint and measures the new sweep to the next intersection', () => {
	const { sketch, pt, edit } = scene();
	const end = pt(0, 10, true);
	const arc = sketch.addArc(pt(0, 0, true).id, pt(10, 0, true).id, end.id, 10, false);
	const angle = sketch.addArcAngleConstraint(arc.id, 120)!;
	assert.ok(angle.isReference);
	const line = sketch.addLine(end.id, pt(10, 10).id);
	const tangent = sketch.addTangentConstraint(line.id, arc.id)!;
	sketch.addLine(pt(-6, 5, true).id, pt(-6, 15, true).id);
	edit('extend', arc.id, 0, 10);
	assert.equal(sketch.arcs.get(arc.id), arc);
	assert.equal(sketch.constraints.get(tangent.id), tangent);
	assert.ok(sketch.points.get(arc.endPointId)!.distanceTo(new Vec2(-6, 8)) < 1e-6);
	assert.equal(angle.l2P2, arc.endPointId);
	assert.ok(Math.abs(angle.targetAngle - (Math.atan2(8, -6) * 180) / Math.PI) < 1e-6);
	assert.ok(
		[...sketch.constraints.values()].some(
			c => c instanceof PointOnCircleConstraint && c.pointId === end.id && c.circleId === arc.id
		)
	);
});

test('Extend keeps the expression on the original span when extending the start', () => {
	const { sketch, pt, cutter, edit } = scene();
	const a = pt(10, 10),
		b = pt(30, 10, true);
	const line = sketch.addLine(a.id, b.id);
	sketch.addHorizontalConstraint(a.id, b.id);
	sketch.addParameter('span', '20');
	const dim = sketch.addDistanceConstraint(a.id, b.id, 20)!;
	assert.ok(sketch.updateDimensionalConstraint(dim.id, 'span'));
	cutter(-10);
	edit('extend', line.id, 11, 10);
	assert.notEqual(line.p1Id, a.id);
	assert.equal(dim.expression, 'span');
	assert.ok(sketch.updateParameter('span', 'span', '25').success);
	assert.ok(a.distanceTo(new Vec2(5, 10)) < 1e-5);
	assert.ok(sketch.points.get(line.p1Id)!.distanceTo(new Vec2(-10, 10)) < 1e-5);
});

test('Extend updates the projected length of a diagonal without changing its direction', () => {
	const { sketch, pt, cutter, edit } = scene();
	const a = pt(0, 0, true),
		b = pt(10, 10);
	const line = sketch.addLine(a.id, b.id);
	const dim = sketch.addDistanceConstraint(a.id, b.id, 10, 5, 'horizontal')!;
	cutter(20);
	edit('extend', line.id, 10, 10);
	assert.ok(Math.abs(dim.targetDistance - 20) < 1e-6);
	assert.ok(b.distanceTo(new Vec2(20, 20)) < 1e-6);
});

test('Extend keeps an independently dimensioned vertex on the line and attaches its new end to the cutter', () => {
	const { sketch, pt, cutter, edit } = scene();
	const vertex = pt(20, 10);
	const line = sketch.addLine(pt(0, 10, true).id, vertex.id);
	sketch.addHorizontalConstraint(line.p1Id, line.p2Id);
	const coordinate = sketch.addPointToAxisDistanceConstraint(vertex.id, 'y', 20)!;
	const target = cutter(40);
	edit('extend', line.id, 19, 10);
	assert.notEqual(line.p2Id, vertex.id);
	assert.equal(vertex.x, 20);
	assert.ok(
		sketch
			.getConstraintsForEntity('line', target.id)
			.some(c => c instanceof PointOnLineConstraint && c.pointId === line.p2Id)
	);
	assert.ok(sketch.updateDimensionalConstraint(coordinate.id, 25));
	assert.ok(vertex.distanceTo(new Vec2(25, 10)) < 1e-5);
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(40, 10)) < 1e-5);
});

test('Break on a rectangular pattern copy preserves the radius and copy type after conversion to arcs', () => {
	const { sketch, pt, cutter, edit, radius } = scene();
	const source = sketch.addCircle(pt(0, 0, true).id, 10);
	radius(source.id);
	const copy = sketch.generateRectangularPatternCopy(
		[source.id],
		1,
		0,
		40,
		'one_direction',
		0,
		'one_direction',
		{ x: 1, y: 0 },
		{ x: 0, y: 1 }
	)!;
	const pattern = sketch.addRectangularPatternConstraint(
		[source.id],
		null,
		null,
		2,
		40,
		'one_direction',
		1,
		0,
		'one_direction',
		false,
		[],
		[copy]
	)!;
	const id = copy.radiusPairs![0].patternCircleId;
	cutter(40);
	edit('break', id, 50, 0);
	assert.equal(sketch.arcs.size, 2);
	const newId = pattern.copies[0].radiusPairs![0].patternCircleId;
	assert.ok(pattern.copies[0].createdEntityIds.some(item => item.id === newId && item.type === 'arc'));
	assert.ok(pattern.entityIds.includes(newId) && !pattern.entityIds.includes(id));
	assert.ok(sketch.updateParameter('dia', 'dia', '24').success);
	for (const arc of sketch.arcs.values()) assert.ok(Math.abs(arc.radius - 12) < 1e-5);
});

for (const operation of ['break', 'extend'] as const) {
	test(`${operation} preserves the line and existing points of a circular pattern`, () => {
		const { sketch, pt, cutter, edit } = scene();
		const pivot = pt(0, 0, true);
		const line = sketch.addLine(pt(10, 10).id, pt(40, 10).id);
		const copy = sketch.generatePatternCopy(pivot.id, [line.id], 1, 2, 'full', 360)!;
		const pattern = sketch.addCircularPatternConstraint(pivot.id, [line.id], 'full', 360, 2, false, [], [copy])!;
		const pairs = structuredClone(copy.pointPairs);
		cutter(operation === 'break' ? 20 : 60);
		edit(operation, line.id, 35, 10);
		assert.equal(sketch.lines.get(line.id), line);
		assert.equal(sketch.constraints.get(pattern.id), pattern);
		assert.deepEqual(pattern.copies[0].pointPairs, pairs);
		assert.ok(pattern.entityIds.every(id => sketch.getPrimitive(id)));
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(operation === 'break' ? 20 : 60, 10)) < 1e-5);
	});
}

for (const source of [true, false]) {
	test(`Extend converts a patterned arc to a circle with valid radius links (source=${source})`, () => {
		const { sketch, pt, edit } = scene();
		const pivot = pt(0, 0, true);
		const arc = sketch.addArc(pt(30, 0, true).id, pt(40, 0).id, pt(30, 10).id, 10, false);
		const copy = sketch.generatePatternCopy(pivot.id, [arc.id], 1, 2, 'full', 360)!;
		const pattern = sketch.addCircularPatternConstraint(pivot.id, [arc.id], 'full', 360, 2, false, [], [copy])!;
		const id = source ? arc.id : copy.radiusPairs![0].patternCircleId;
		edit('extend', id, source ? 30 : -30, source ? 10 : -10);
		const [circle] = sketch.circles.values();
		assert.ok(circle);
		const current = sketch.constraints.get(pattern.id);
		assert.ok(current instanceof CircularPatternConstraint);
		assert.ok(!current.entityIds.includes(id));
		assert.ok(current.entityIds.every(id => sketch.getPrimitive(id)));
		const pair = current.copies[0].radiusPairs![0];
		assert.equal(source ? pair.sourceCircleId : pair.patternCircleId, circle.id);
		if (source) assert.deepEqual(current.sourceObjectIds, [circle.id]);
		else assert.ok(current.copies[0].createdEntityIds.some(item => item.type === 'circle' && item.id === circle.id));
		assert.ok(sketch.updateCircularPattern(pattern.id, { quantity: 3 }));
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
	});
}
