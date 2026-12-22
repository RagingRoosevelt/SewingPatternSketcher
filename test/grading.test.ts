import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { applySketchParameters } from '../src/model/parameterOperations';
import {
	gradedArtwork,
	moveSizeToGroup,
	setSizeGrouping,
	setSizeOffset,
	sizeLegend,
} from '../src/model/pieceOperations';
import { layoutElementId, layoutGroups, readPieces } from '../src/model/pieces';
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

describe('size groups as layout elements (PCE-11)', () => {
	const ids = ['s', 'm', 'l'];
	const sketchWithThree = () => {
		const { sketch } = gradedSketch();
		sketch.setSizeSettings({
			...sketch.sizeSettings,
			sizes: [...sketch.sizeSettings.sizes, { id: 'l', name: 'L', color: '#16a34a' }],
		});
		return sketch;
	};

	it('prints all sizes as one element until grouped', () => {
		const sketch = sketchWithThree();
		const piece = sketch.pieces[0];
		const groups = layoutGroups(piece, ids);
		assert.deepEqual(
			groups.map(g => g.sizeIds),
			[ids]
		);
		assert.equal(layoutElementId(piece, groups, groups[0]), piece.id);
	});

	it('splits into one element per size, or groups the user makes', () => {
		const sketch = sketchWithThree();
		const piece = sketch.pieces[0];
		setSizeGrouping(sketch, piece.id, 'separate');
		assert.deepEqual(
			layoutGroups(piece, ids).map(g => g.sizeIds),
			[['s'], ['m'], ['l']]
		);
		setSizeGrouping(sketch, piece.id, 'custom');
		moveSizeToGroup(sketch, piece.id, 'l', 1);
		const groups = layoutGroups(piece, ids);
		assert.deepEqual(
			groups.map(g => g.sizeIds),
			[['s', 'm'], ['l']]
		);
		// The first group keeps the piece's layout place; the others get their own.
		assert.equal(layoutElementId(piece, groups, groups[0]), piece.id);
		assert.equal(layoutElementId(piece, groups, groups[1]), `${piece.id}~${groups[1].id}`);
		// A size the project no longer has drops out; a new one joins the first group.
		assert.deepEqual(
			layoutGroups(piece, ['s', 'l', 'xl']).map(g => g.sizeIds),
			[['s', 'xl'], ['l']]
		);
		setSizeGrouping(sketch, piece.id, 'together');
		assert.equal(piece.sizeGroups, undefined);
	});

	it('shifts a size within its group, and reads groups back from a file', () => {
		const sketch = sketchWithThree();
		const piece = sketch.pieces[0];
		setSizeOffset(sketch, piece.id, 'all', 'm', { x: 0, y: 50 });
		const group = layoutGroups(piece, ids)[0];
		assert.deepEqual(group.offsets, { m: { x: 0, y: 50 } });
		const height = (offsets = group.offsets) =>
			readExportedSvg(
				artworkSvg(
					gradedArtwork(
						sketch,
						['s', 'm'],
						(s, hiddenIds) =>
							buildSketchArtwork(s, undefined, 1, { regions: false, dimensions: false, hiddenIds, padding: 0 }),
						offsets
					)
				)
			).viewBox[3];
		// Nested: S's hem at 0, M's mark 30 above. Shifted down 50, M spans 20 to 50 below S's hem.
		assert.ok(Math.abs(height({}) - 30) < 0.5 && Math.abs(height() - 50) < 0.5, `${height()} vs ${height({})}`);
		const read = readPieces(JSON.parse(JSON.stringify(sketch.pieces)), piece.id).pieces[0];
		assert.deepEqual(read.sizeGroups, piece.sizeGroups);
		// A size listed in two groups stays in the first.
		const twice = readPieces(
			[
				{
					id: 'p',
					name: 'P',
					placement: {},
					sizeGroups: [
						{ id: 'a', sizeIds: ['s'] },
						{ id: 'b', sizeIds: ['s', 'm'] },
					],
				},
			],
			'p'
		);
		assert.deepEqual(
			twice.pieces[0].sizeGroups?.map(g => g.sizeIds),
			[['s'], ['m']]
		);
	});
});
