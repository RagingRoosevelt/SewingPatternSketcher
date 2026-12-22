import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { addDart } from '../src/model/symbols';
import { findAllSelectableNear } from '../src/canvas/hitTesting';
import { Viewport } from '../src/canvas/viewport';
import { elementLabel } from '../src/ui/selectOtherMenu';

describe('select other', () => {
	it('lists every element stacked under the pointer, points first', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 200, y: 0 });
		const edge = sketch.addLine(a.id, b.id);
		const dart = addDart(sketch, { x: 90, y: 0 }, { x: 100, y: -80 }, 20, edge.id)!;
		const viewport = new Viewport(800, 600);
		const apex = sketch.points.get(dart.points.apex)!;
		const hits = findAllSelectableNear(sketch, viewport, viewport.worldToScreen(apex));
		const ids = hits.map(h => h.id);
		// The dart point starts on the tip: both are offered, ahead of the lines meeting there.
		assert.deepEqual(new Set(ids.slice(0, 2)), new Set([dart.points.apex, dart.points.point]));
		assert.ok(hits.slice(2).every(h => h.type !== 'point'));
		assert.ok(hits.some(h => h.type === 'line'));
		const labels = hits.slice(0, 2).map(h => elementLabel(sketch, h.id, h.type));
		assert.ok(labels.some(l => l.includes('(dart tip)')));
		assert.ok(labels.some(l => l.includes('(dart point)')));
		assert.deepEqual(findAllSelectableNear(sketch, viewport, viewport.worldToScreen({ x: 150, y: -300 } as never)), []);
	});
});
