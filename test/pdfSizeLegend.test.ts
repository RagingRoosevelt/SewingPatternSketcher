import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeFile, findPatternPieces, patternOf, piecesToSketch, sizeLegendFiles } from '../src/model/io/pdfImport';
import { guessSizeLayers, pieceSizeIssue } from '../src/model/io/pdfPattern';
import { legendLayers, readSizeLegend } from '../src/model/io/pdfSizeLegend';
import type { VectorPage, VectorPath, VectorText } from '../src/model/io/pdfVectors';

type P = [number, number];
const path = (layer: string, width: number, dash: number[], pts: P[], closed = false): VectorPath => ({
	layer,
	stroke: 'rgb(0,0,0)',
	width,
	dash,
	segments: [
		...pts.map(([x, y], i) => ({ kind: i ? ('L' as const) : ('M' as const), x, y })),
		...(closed ? [{ kind: 'Z' as const }] : []),
	],
});
/** A closed octagon round (cx, cy), r across: a piece outline with sloped sides. */
const octagon = (layer: string, width: number, dash: number[], cx: number, cy: number, r: number) =>
	path(
		layer,
		width,
		dash,
		Array.from(
			{ length: 8 },
			(_, i): P => [cx + r * Math.cos(((i + 0.5) * Math.PI) / 4), cy + r * Math.sin(((i + 0.5) * Math.PI) / 4)]
		),
		true
	);
const text = (t: string, x: number, y: number, size = 5): VectorText => ({
	layer: '',
	text: t,
	x,
	y,
	size,
	angle: 0,
	width: t.length * size * 0.5,
});
/** A label, its lines a line apart. */
const label = (lines: string[], x: number, y: number) => lines.map((l, i) => text(l, x, y + i * 7));

// Sizes drawn on one layer, told apart by line style; size 3's is the sheet's plain line.
const styles = {
	'size 1': { width: 0.5, dash: [2, 1] },
	'size 2': { width: 0.4, dash: [1, 1] },
	'size 3': { width: 0.5, dash: [] },
	'size 4': { width: 0.3, dash: [3, 1] },
};
const plain = (pts: P[]) => path('', 0.5, [], pts);
/**
 * The size legend at (x, y): each size's name, its letters set as two runs as some PDFs do, beside
 * a 30 mm line in its style.
 */
const legend = (x: number, y: number, sizes: (keyof typeof styles)[]) => ({
	paths: sizes.map((s, i) =>
		path('', styles[s].width, styles[s].dash, [
			[x + 25, y + i * 8 - 1.7],
			[x + 55, y + i * 8 - 1.7],
		])
	),
	texts: sizes.flatMap((s, i) => [text('si', x, y + i * 8), text(s.slice(2), x + 5, y + i * 8)]),
});

describe('size legends', () => {
	const key = legend(20, 20, ['size 1', 'size 2', 'size 3']);
	// A measurements table: size names beside lines, all in one style.
	const table = {
		paths: [0, 1, 2].map(i =>
			plain([
				[300, 30 + i * 6 - 1.7],
				[340, 30 + i * 6 - 1.7],
			])
		),
		texts: [0, 1, 2].map(i => text(String(30 + i), 280, 30 + i * 6)),
	};
	// A graded piece, its three outlines nested; a piece drawn once for every size, in the plain
	// line; and a grainline in each piece, in it too.
	const nested = (cx: number, cy: number, r: number) =>
		(['size 3', 'size 2', 'size 1'] as const).map((s, i) =>
			octagon('', styles[s].width, styles[s].dash, cx, cy, r + 6 * i)
		);
	const graded = nested(200, 300, 90);
	const back = nested(450, 250, 50);
	const page: VectorPage = {
		widthMm: 600,
		heightMm: 800,
		layers: [''],
		paths: [
			...key.paths,
			...table.paths,
			...graded,
			...back,
			octagon('', 0.5, [], 450, 600, 60),
			...[0, 1, 2, 3, 4, 5, 6, 7].map(i =>
				plain([
					[150 + 10 * i, 250],
					[150 + 10 * i, 350],
				])
			),
			...[0, 1, 2, 3].map(i =>
				plain([
					[430 + 10 * i, 570],
					[430 + 10 * i, 630],
				])
			),
		],
		texts: [
			...key.texts,
			...table.texts,
			...label(['Front', 'Cut 2 Self'], 170, 300),
			...label(['Pocket', 'Cut 1 Self', 'All Sizes'], 420, 600),
			...label(['Back', 'Cut 2 Self'], 430, 250),
		],
	};

	it("reads which line style is which size from the sheet's legend, not from a table", () => {
		assert.deepEqual(readSizeLegend([page]), [
			{ name: 'size 1', style: '0.50|2.0,1.0' },
			{ name: 'size 2', style: '0.40|1.0,1.0' },
			{ name: 'size 3', style: '0.50|' },
		]);
	});

	it("puts each size's lines on a layer of its own, but not the sheet's plain line", () => {
		const [sized] = legendLayers([page], readSizeLegend([page])) ?? [];
		assert.deepEqual(sized.layers, ['', 'size 1', 'size 2', 'size 3']);
		const layerOf = (p: VectorPath) => sized.paths[page.paths.indexOf(p)].layer;
		assert.deepEqual(graded.map(layerOf), ['', 'size 2', 'size 1']);
		assert.equal(layerOf(table.paths[0]), '');
	});

	it('finds every size of a graded piece, and a piece drawn once for all sizes', () => {
		const [file] = sizeLegendFiles([{ name: 'pattern.pdf', pages: [page] }]);
		const pattern = patternOf([{ ...arrangeFile(file.name, file.pages), legend: file.legend }]);
		const sizes = guessSizeLayers(pattern.layers);
		assert.deepEqual(sizes, ['size 1', 'size 2', 'size 3']);
		const pieces = findPatternPieces(pattern, sizes);
		assert.deepEqual(
			pieces.map(p => [p.name, p.outlines.map(o => o.layer)]),
			[
				['Front', ['size 1', 'size 2', 'size 3']],
				['Back', ['size 1', 'size 2', 'size 3']],
				['Pocket', ['']],
			]
		);
		assert.equal(pieceSizeIssue(pieces[0], sizes), null);
		// Each size keeps its line style.
		const sketch = piecesToSketch(pieces, sizes);
		assert.deepEqual(
			sketch.sizeSettings.sizes.map(s => [s.name, s.dash]),
			[
				['1', [2, 1]],
				['2', [1, 1]],
				['3', []],
			]
		);
	});

	it('leaves a PDF with a layer per size as it is', () => {
		const layered: VectorPage = {
			...page,
			layers: ['', 'A', 'B'],
			paths: page.paths.map(p => (p.dash.length ? { ...p, layer: p.width === 0.4 ? 'B' : 'A' } : p)),
		};
		assert.equal(legendLayers([layered], readSizeLegend([layered])), null);
	});

	it("leaves the sizes alone where the outlines' dashes are not the legend's", () => {
		// Size 2's outlines have their dashes fitted to their lengths, so only size 1's match the legend.
		const fitted: VectorPage = {
			...page,
			paths: page.paths.map(p => (p === graded[1] || p === back[1] ? { ...p, dash: [1.2, 1.2] } : p)),
		};
		assert.equal(legendLayers([fitted], readSizeLegend([fitted])), null);
	});

	it('joins a legend split over two pages of a print-at-home file', () => {
		// The legend crosses the edge between two pages, one above the other: its first two sizes are
		// on the first page, the others on the second, and each page draws only its own.
		const top = legend(20, 280, ['size 1', 'size 2']);
		const bottom = legend(20, 12, ['size 3', 'size 4']);
		const pages: VectorPage[] = [
			{ widthMm: 200, heightMm: 300, layers: [''], ...top },
			{ widthMm: 200, heightMm: 300, layers: [''], ...bottom },
		];
		assert.deepEqual(
			readSizeLegend(pages).map(e => e.name),
			['size 1', 'size 2', 'size 3', 'size 4']
		);
	});
});
