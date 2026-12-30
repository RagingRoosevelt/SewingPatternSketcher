import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { artworkSvg, buildSketchArtwork } from '../src/model/io/svgIO';
import { DEFAULT_PRINT_SETTINGS, readPrintSettings } from '../src/model/print/layout';
import {
	constructionOffPages,
	drawablePoints,
	drawnViewBox,
	fitDimensions,
	planPrint,
	readExportedSvg,
	type Drawable,
	type PrintArtwork,
} from '../src/model/print/pdf';
import {
	composeLayoutArtwork,
	defaultPrintLayouts,
	layoutMatrix,
	layoutPrintSettings,
	newLayout,
	pageSize,
	readPrintLayouts,
	type PrintLayout,
} from '../src/model/print/printLayouts';

// A 100 × 50 mm piece; with extras it also draws a dimension and a construction line left of and
// above its box, as Print PDF's Draw options add them (PRJ-5).
const outline: Drawable = { kind: 'stroke', d: 'M0 0 L100 50', width: 0.3 };
const dimension: Drawable = {
	kind: 'stroke',
	d: 'M -25 10 L -5 10',
	width: 0.2,
	part: { kind: 'dimension', id: 'd1' },
};
const construction: Drawable = { kind: 'stroke', d: 'M -40 -10 L 50 -10', width: 0.1, part: { kind: 'construction' } };
const piece = (id: string, extras: boolean): { id: string; name: string; artwork: PrintArtwork } => ({
	id,
	name: id.toUpperCase(),
	artwork: extras
		? { viewBox: [-40, -10, 140, 60], layoutBox: [0, 0, 100, 50], drawables: [outline, dimension, construction] }
		: { viewBox: [0, 0, 100, 50], drawables: [outline] },
});
const layoutWith = (pieces: PrintLayout['pieces'] = {}): PrintLayout => ({ ...newLayout('letter'), pieces });
const poster = (layout: PrintLayout) => layoutPrintSettings(layout, readPrintSettings(DEFAULT_PRINT_SETTINGS));
const letter = pageSize(defaultPrintLayouts(), 'letter');
const plain = (art: PrintArtwork) => art.drawables.filter(d => !d.part);

describe("Print PDF's Draw options (PRJ-5)", () => {
	it('move no piece and add no page: pieces are placed by their layout boxes', () => {
		for (const pieces of [{}, { a: { x: 0, y: 0, rotation: 0 } }]) {
			const without = composeLayoutArtwork(layoutWith(pieces), [piece('a', false), piece('b', false)]);
			const withExtras = composeLayoutArtwork(layoutWith(pieces), [piece('a', true), piece('b', true)]);
			assert.deepEqual(withExtras.viewBox, without.viewBox);
			assert.deepEqual(withExtras.labels, without.labels);
			assert.deepEqual(plain(withExtras), plain(without));
			assert.deepEqual(
				planPrint(withExtras, poster(layoutWith(pieces)), letter)?.layout,
				planPrint(without, poster(layoutWith(pieces)), letter)?.layout
			);
		}
	});

	it('draw a dimension where the layout editor moved it, in the turned piece’s frame', () => {
		const placement = { x: 60, y: 10, rotation: 90, dimensions: { d1: { x: 5, y: 0 } } };
		const composed = composeLayoutArtwork(layoutWith({ a: placement }), [piece('a', true)]);
		const moved = composed.drawables.find(d => d.part?.kind === 'dimension')!;
		assert.deepEqual(moved.part, { kind: 'dimension', id: 'd1', piece: 'a' });
		const [x, y] = drawablePoints(moved)[0];
		// (-25 + 5, 10) in the piece's frame, turned a quarter clockwise and placed.
		const m = layoutMatrix(placement);
		assert.ok(Math.abs(x - (m[0] * -20 + m[2] * 10 + m[4])) < 1e-9);
		assert.ok(Math.abs(y - (m[1] * -20 + m[3] * 10 + m[5])) < 1e-9);
	});

	it('move a dimension that is off the printed pages onto the nearest one, leaving others', () => {
		const layout = layoutWith({ a: { x: 0, y: 0, rotation: 0 } });
		const composed = composeLayoutArtwork(layout, [piece('a', true)]);
		const L = planPrint(composed, poster(layout), letter)!.layout;
		const fitted = fitDimensions(composed, L);
		const points = fitted.drawables.filter(d => d.part?.kind === 'dimension').flatMap(drawablePoints);
		assert.ok(points.every(([x, y]) => x >= -1e-9 && y >= -1e-9));
		// Moved by the least: its left end now at the page's edge.
		assert.ok(Math.abs(Math.min(...points.map(p => p[0]))) < 1e-9);
		assert.deepEqual(plain(fitted), plain(composed));
		// One already on a page stays.
		const onPage = composeLayoutArtwork(layoutWith({ a: { x: 30, y: 30, rotation: 0 } }), [piece('a', true)]);
		const L2 = planPrint(onPage, poster(layout), letter)!.layout;
		assert.deepEqual(fitDimensions(onPage, L2).drawables, onPage.drawables);
	});

	it('name the pieces whose construction lines run off the printed pages', () => {
		const corner = layoutWith({ a: { x: 0, y: 0, rotation: 0 } });
		const off = composeLayoutArtwork(corner, [piece('a', true)]);
		assert.deepEqual(constructionOffPages(off, planPrint(off, poster(corner), letter)!.layout), ['a']);
		const inside = layoutWith({ a: { x: 45, y: 15, rotation: 0 } });
		const on = composeLayoutArtwork(inside, [piece('a', true)]);
		assert.deepEqual(constructionOffPages(on, planPrint(on, poster(inside), letter)!.layout), []);
	});

	it('print full size on one page as big as everything drawn', () => {
		const composed = composeLayoutArtwork(layoutWith({ a: { x: 0, y: 0, rotation: 0 } }), [piece('a', true)]);
		assert.deepEqual(drawnViewBox(composed), [-40, -10, 140, 60]);
		assert.deepEqual(drawnViewBox({ viewBox: [0, 0, 10, 10], drawables: [outline] }), [0, 0, 10, 10]);
	});

	it('save dimensions moved in the layout editor, dropping invalid moves', () => {
		const read = readPrintLayouts({
			layouts: [
				{
					pageId: 'letter',
					pieces: { a: { x: 1, y: 2, rotation: 0, dimensions: { d1: { x: 3, y: -4 }, d2: { x: 'no', y: 1 } } } },
				},
			],
		});
		assert.deepEqual(read.layouts[0].pieces.a.dimensions, { d1: { x: 3, y: -4 } });
		const none = readPrintLayouts({ layouts: [{ pageId: 'letter', pieces: { a: { x: 1, y: 2, rotation: 0 } } }] });
		assert.equal(none.layouts[0].pieces.a.dimensions, undefined);
	});
});

describe('print artwork parts (PRJ-5)', () => {
	it('reads each dimension, construction lines and the layout box from the exported SVG', () => {
		const art = readExportedSvg(
			'<svg viewBox="-10 -10 40 40" data-layout-box="0 0 20 20">' +
				'<g id="solid"><line x1="0" y1="0" x2="20" y2="20" stroke="#000" stroke-width="0.3" /></g>' +
				'<g id="construction"><line x1="-10" y1="0" x2="30" y2="0" stroke="#000" stroke-width="0.1" /></g>' +
				'<g id="S-dimensions"><g transform="translate(1 2)"><g class="dimension-item" data-id="c7" data-type="constraint">' +
				'<line x1="0" y1="-5" x2="20" y2="-5" stroke="#000" stroke-width="0.2" /><text x="10" y="-6" font-size="3">20</text>' +
				'</g></g></g></svg>',
			{ dimensions: true }
		);
		assert.deepEqual(art.layoutBox, [0, 0, 20, 20]);
		assert.deepEqual(
			art.drawables.map(d => d.part),
			[undefined, { kind: 'construction' }, { kind: 'dimension', id: 'c7' }, { kind: 'dimension', id: 'c7' }]
		);
		assert.equal(readExportedSvg('<svg viewBox="0 0 1 1"></svg>').layoutBox, undefined);
	});

	it('exports the bounds a piece is placed by, without its construction lines', () => {
		const sketch = new SketchDocument();
		const [a, b, c, d] = [
			{ x: 0, y: 0 },
			{ x: 10, y: 10 },
			{ x: 200, y: 0 },
			{ x: 300, y: 0 },
		].map(p => sketch.addPoint(p).id);
		sketch.addLine(a, b);
		sketch.addLine(c, d, 'construction');
		const art = buildSketchArtwork(sketch, undefined, 1, { regions: false, construction: true, padding: 0 });
		assert.deepEqual(art.layoutBounds, [0, -10, 10, 10]);
		assert.equal(art.bounds[2], 300);
		const read = readExportedSvg(artworkSvg(art));
		assert.deepEqual(read.layoutBox, [0, -10, 10, 10]);
		assert.ok(read.drawables.some(drawable => drawable.part?.kind === 'construction'));
		// Nothing extra drawn: the bounds place it.
		assert.equal(buildSketchArtwork(sketch, undefined, 1, { regions: false, padding: 0 }).layoutBounds, undefined);
	});
});
