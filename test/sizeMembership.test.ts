import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { entitySizes } from '../src/model/sizes';

// The inspector's helpers import icons as raw SVG.
register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { bindSizeMembershipCard, renderSizeMembershipCard } = await import('../src/ui/panels/sizeMembership');

function sketchWithSizes() {
	const sketch = new SketchDocument();
	sketch.setSizeSettings({
		sizes: [
			{ id: 'size_1', name: 'S', color: '#e11d48', dash: [] },
			{ id: 'size_2', name: 'M', color: '#ea580c', dash: [] },
			{ id: 'size_3', name: 'L', color: '#16a34a', dash: [] },
		],
		active: 'size_1',
		hidden: [],
	});
	const point = sketch.addPoint(new Vec2(0, 0));
	sketch.selection.pointIds.add(point.id);
	return { sketch, point };
}

describe('size membership card', () => {
	it('lets a size be checked while "All sizes" is on', () => {
		const { sketch } = sketchWithSizes();
		const html = renderSizeMembershipCard(sketch);
		assert.match(html, /data-layer-all checked/);
		assert.doesNotMatch(html, /data-layer-id="[^"]+"[^>]*disabled/);
	});

	it('puts the selection on the one size checked from "All sizes"', () => {
		const { sketch, point } = sketchWithSizes();
		// The card as the browser has it once M is checked: S and L show unchecked under "All".
		const inputs = ['size_1', 'size_2', 'size_3'].map(id => ({ checked: id === 'size_2', dataset: { layerId: id } }));
		let onChange: ((e: { target: unknown }) => void) | undefined;
		const card = {
			dataset: { axis: 'size' },
			addEventListener: (_: string, fn: typeof onChange) => {
				onChange = fn;
			},
			querySelectorAll: () => inputs,
		};
		bindSizeMembershipCard({ querySelectorAll: () => [card] } as unknown as HTMLElement, sketch);
		onChange!({ target: { matches: () => false, blur() {} } });
		assert.deepEqual(entitySizes(sketch.points.get(point.id)!, sketch.sizeSettings), ['size_2']);
	});
});
