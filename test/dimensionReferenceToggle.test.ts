import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SketchDocument } from '../src/model/sketch';

/** A horizontal line from a fixed point, its length dimensioned at 10. */
function dimensionedLine() {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 10, y: 0 });
	sketch.addLine(a.id, b.id);
	sketch.addHorizontalConstraint(a.id, b.id);
	const distance = sketch.addDistanceConstraint(a.id, b.id, 10)!;
	sketch.clearHistory();
	return { sketch, a, b, distance };
}

test('a dimension made a reference measures the geometry and stops driving it', () => {
	const { sketch, b, distance } = dimensionedLine();
	const dof = sketch.lastSolverResult!.degreesOfFreedom;
	assert.equal(sketch.setDimensionReference(distance.id, true), 'done');
	assert.equal(distance.isReference, true);
	assert.equal(distance.targetDistance, 10);
	assert.equal(sketch.lastSolverResult!.degreesOfFreedom, dof + 1);
	// The end is free now; the reference follows it.
	b.x = 14;
	sketch.solve();
	sketch.solverCoordinator.refreshReferenceDimensions();
	assert.ok(Math.abs(distance.targetDistance - 14) < 1e-9);
	assert.equal(sketch.updateDimensionalConstraint(distance.id, 20), false, 'a reference is read-only');
});

test('a reference imposed again keeps the length it measures, so nothing moves', () => {
	const { sketch, b, distance } = dimensionedLine();
	sketch.setDimensionReference(distance.id, true);
	b.x = 14;
	sketch.solve();
	sketch.solverCoordinator.refreshReferenceDimensions();
	const before = sketch.paramManager.getCurrentValues();
	assert.equal(sketch.setDimensionReference(distance.id, false), 'done');
	assert.equal(distance.isReference, false);
	assert.ok(Math.abs(distance.targetDistance - 14) < 1e-9);
	assert.deepEqual(sketch.paramManager.getCurrentValues(), before);
	assert.equal(sketch.updateDimensionalConstraint(distance.id, 20), true);
	assert.ok(Math.abs(b.x - 20) < 1e-6);
});

test('a dimension the rest of the sketch sets stays a reference', () => {
	const { sketch, a, b, distance } = dimensionedLine();
	sketch.setDimensionReference(distance.id, true);
	sketch.addFixedConstraint(b.id);
	assert.equal(sketch.setDimensionReference(distance.id, false), 'dependent');
	assert.equal(distance.isReference, true);
	assert.ok(sketch.points.get(a.id));
});

test('switching is one undo step each way', () => {
	const { sketch, distance } = dimensionedLine();
	sketch.setDimensionReference(distance.id, true);
	assert.equal(sketch.undo(), true);
	assert.equal(sketch.constraints.get(distance.id)!.isReference ?? false, false);
	assert.equal(sketch.redo(), true);
	assert.equal(sketch.constraints.get(distance.id)!.isReference, true);
	sketch.setDimensionReference(distance.id, false);
	assert.equal(sketch.constraints.get(distance.id)!.isReference ?? false, false);
	assert.equal(sketch.undo(), true);
	assert.equal(sketch.constraints.get(distance.id)!.isReference, true);
});

test('geometric constraints and asking for what a dimension already is change nothing', () => {
	const { sketch, distance } = dimensionedLine();
	const horizontal = [...sketch.constraints.values()].find(c => c.type === 'horizontal')!;
	assert.equal(sketch.setDimensionReference(horizontal.id, true), 'rejected');
	assert.equal(sketch.setDimensionReference(distance.id, false), 'done');
	assert.equal(sketch.canUndo(), false);
});
