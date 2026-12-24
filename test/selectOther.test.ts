import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { addDart } from '../src/model/symbols';
import { findAllSelectableNear } from '../src/canvas/hitTesting';
import { Viewport } from '../src/canvas/viewport';
import { elementLabel } from '../src/ui/selectOtherMenu';
import { layerAxes, sizeMenuEntries } from '../src/ui/panels/sizeMembership';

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

	it('puts elements on sizes from the menu', () => {
		const sketch = new SketchDocument();
		sketch.setSizeSettings({
			sizes: [
				{ id: 's', name: 'S', color: '#e11d48' },
				{ id: 'm', name: 'M', color: '#2563eb' },
				{ id: 'l', name: 'L', color: '#16a34a' },
			],
			active: 's',
			hidden: [],
		});
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 10, y: 0 });
		const line = sketch.addLine(a.id, b.id);
		const sizes = () => sketch.lines.get(line.id)!.sizes;
		const pick = (label: string) => sizeMenuEntries(layerAxes(sketch)[0], [line.id]).find(e => e.label === label)!;
		assert.equal(pick('All sizes').checked, true);
		// From all sizes, unchecking M leaves S and L.
		pick('M').run();
		assert.deepEqual(sizes(), ['s', 'l']);
		assert.equal(pick('M').checked, false);
		pick('M').run();
		assert.equal(sizes(), undefined);
		pick('L').run();
		pick('All sizes').run();
		assert.equal(sizes(), undefined);
	});
});
