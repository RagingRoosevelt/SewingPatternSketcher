import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { applySketchParameters } from '../src/model/parameterOperations';
import { gradedArtwork, sizeLegend } from '../src/model/pieceOperations';
import { artworkSvg, buildSketchArtwork } from '../src/model/io/svgIO';
import { readExportedSvg } from '../src/model/print/pdf';

// A hem line whose length is a per-size parameter, and a mark only on size M.
function gradedSketch() {
	const sketch = new SketchDocument();
	sketch.setSizeSettings({
		sizes: [
			{ id: 's', name: 'S', color: '#e11d48' },
			{ id: 'm', name: 'M', color: '#2563eb' },
		],
		active: 's',
		hidden: [],
	});
	applySketchParameters(sketch, [{ name: 'hem', expression: '100', sizeExpressions: { s: '100', m: '120' } }]);
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 100, y: 0 });
	sketch.addLine(a.id, b.id);
	const c = sketch.addDistanceConstraint(a.id, b.id, 100, 'horizontal')!;
	assert.equal(sketch.updateDimensionalConstraint(c.id, 'hem'), true);
	const p = sketch.addPoint({ x: 0, y: 30 });
	const q = sketch.addPoint({ x: 10, y: 30 });
	const mark = sketch.addLine(p.id, q.id);
	sketch.setEntitySizes([mark.id, p.id, q.id], ['m']);
	return { sketch, mark };
}

describe('graded output', () => {
	it('solves each size and nests them in their own groups', () => {
		const { sketch } = gradedSketch();
		const svg = sketch.exportSVG(undefined, 1, { regions: false, padding: 0 });
		assert.match(svg, /<g id="size-s" data-size-name="S" data-print-color="#e11d48">/);
		assert.match(svg, /<g id="size-m" data-size-name="M" data-print-color="#2563eb" data-print-dash="3 1">/);
		assert.match(svg, /<g id="m-solid"/);
		// The M hem reaches 120 mm; S only 100 mm.
		const art = readExportedSvg(svg);
		assert.ok(Math.abs(art.viewBox[2] - 120) < 0.5, String(art.viewBox));
		// The live sketch keeps the active size's values.
		assert.equal(sketch.parameters.get('hem')?.value, 100);
	});

	it('leaves out elements that are not on a size', () => {
		const { sketch } = gradedSketch();
		const draw = (sizes: string[]) =>
			readExportedSvg(
				artworkSvg(
					gradedArtwork(sketch, sizes, (s, hiddenIds) =>
						buildSketchArtwork(s, undefined, 1, { regions: false, dimensions: false, hiddenIds, padding: 0 })
					)
				)
			).drawables;
		const strokes = (sizes: string[]) => draw(sizes).filter(d => d.kind === 'stroke');
		assert.equal(strokes(['s']).length, 1);
		assert.equal(strokes(['m']).length, 2);
		const both = strokes(['s', 'm']);
		assert.equal(both.length, 3);
		assert.deepEqual(
			both.map(d => [d.color, d.dash?.join(' ')]),
			[
				['#e11d48', undefined],
				['#2563eb', '3 1'],
				['#2563eb', '3 1'],
			]
		);
	});

	it('names the printed sizes and their line styles', () => {
		const { sketch } = gradedSketch();
		assert.equal(sizeLegend(sketch, ['s', 'm']), 'Sizes: S solid, M dashed');
		assert.equal(sizeLegend(sketch, ['m']), '');
	});

	it('exports a sketch without sizes as before', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 10, y: 0 });
		sketch.addLine(a.id, b.id);
		assert.doesNotMatch(sketch.exportSVG(), /size-/);
	});
});
