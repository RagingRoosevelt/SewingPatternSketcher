import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getHighlightedBadgeIds } from '../src/model/selection';
import { SketchDocument } from '../src/model/sketch';

test('badge highlights combine direct and linked selections without selecting the linked constraints', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 10 });
	const b = sketch.addPoint({ x: 40, y: 10 });
	const line = sketch.addLine(a.id, b.id);
	const horizontal = sketch.addHorizontalConstraint(a.id, b.id)!;
	const mid = sketch.addPoint({ x: 20, y: 10 });
	const midpoint = sketch.addMidpointConstraint(mid.id, line.id)!;
	const center = sketch.addPoint({ x: 50, y: 10 });
	const circle = sketch.addCircle(center.id, 10);
	const onCircle = sketch.addPointOnCircleConstraint(b.id, circle.id)!;

	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set());
	sketch.selectEntity(line.id, 'line');
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([horizontal.id, midpoint.id]));
	assert.equal(sketch.selection.constraintIds.size, 0);
	sketch.selectEntity(circle.id, 'circle', true);
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([horizontal.id, midpoint.id, onCircle.id]));
	sketch.selectEntity(mid.id, 'point');
	sketch.selectEntity(onCircle.id, 'constraint', true);
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([midpoint.id, onCircle.id]));
	assert.deepEqual(sketch.selection.constraintIds, new Set([onCircle.id]));
	sketch.clearSelection();
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set());
});
