import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outlineOf, snapOffset } from '../src/model/print/sizeSnap';

const square = (x: number, y: number, s: number) =>
	outlineOf({
		viewBox: [0, 0, 100, 100],
		drawables: [{ kind: 'stroke', d: `M${x} ${y} L${x + s} ${y} L${x + s} ${y + s} L${x} ${y + s} Z`, width: 0.3 }],
	});

describe('size snapping (PCE-11)', () => {
	it('reads end points and straight edges, through transforms and curves', () => {
		const o = outlineOf({
			viewBox: [0, 0, 1, 1],
			drawables: [
				{ kind: 'stroke', d: 'M0 0 H10 V5 C10 8 2 8 0 5 Z', width: 1, matrix: [1, 0, 0, 1, 100, 0] },
				{ kind: 'fill', d: 'M0 0 L1 1', opacity: 1 },
			],
		});
		assert.deepEqual(o.points, [
			[100, 0],
			[110, 0],
			[110, 5],
			[100, 5],
		]);
		// H, V and Z are edges; the curve is not.
		assert.equal(o.segments.length, 3);
	});

	it('snaps a vertex onto a vertex within the tolerance', () => {
		const snap = snapOffset(square(0, 0, 10), [square(20, 0, 10)], { x: 9, y: 1 }, 2);
		assert.deepEqual([snap.x, snap.y], [10, 0]);
		assert.ok(snap.to && 'point' in snap.to);
	});

	it('makes parallel edges co-linear when no vertex is near', () => {
		// The moving square's top edge 1.5 below the other's top, far from its corners.
		const snap = snapOffset(square(0, 0, 10), [square(0, 0, 100)], { x: 40, y: 1.5 }, 2);
		assert.deepEqual([snap.x, snap.y], [40, 0]);
		assert.ok(snap.to && 'line' in snap.to);
	});

	it('leaves the offset alone when nothing is near', () => {
		assert.deepEqual(snapOffset(square(0, 0, 10), [square(50, 50, 10)], { x: 5, y: 5 }, 1), { x: 5, y: 5 });
	});
});
