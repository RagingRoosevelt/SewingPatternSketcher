import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findPatternPieces, piecesToSketch } from '../src/model/io/pdfImport';
import {
	findPdfPieces,
	guessSizeLayers,
	likeElements,
	mergePdfPieces,
	type NotationType,
	pieceSizeIssue,
	type SheetElement,
} from '../src/model/io/pdfPattern';
import type { VectorPage, VectorPath } from '../src/model/io/pdfVectors';

const square = (layer: string, x: number, y: number, s: number, dash: number[] = []): VectorPath => ({
	layer,
	stroke: 'rgb(0,0,0)',
	width: 0.5,
	dash,
	segments: [
		{ kind: 'M', x, y },
		{ kind: 'L', x: x + s, y },
		{ kind: 'L', x: x + s, y: y + s },
		{ kind: 'L', x, y: y + s },
		{ kind: 'Z' },
	],
});

describe('findPdfPieces', () => {
	it('guesses size layers', () => {
		assert.deepEqual(guessSizeLayers(['LABELS', 'XS', 'M', '2XL', '36', 'Layer 1']), ['XS', 'M', '2XL', '36']);
		assert.deepEqual(guessSizeLayers(['size 0', 'Size 12', 'size M', 'Labels']), ['size 0', 'Size 12', 'size M']);
	});

	it('matches nested size outlines, chains open paths, and names the piece from its label', () => {
		// Size M as one closed path; size L as two open halves meeting at the corners.
		const m = square('M', 110, 110, 180);
		const l: VectorPath[] = [
			{
				...square('L', 100, 100, 200, [2, 1]),
				segments: [
					{ kind: 'M', x: 100, y: 100 },
					{ kind: 'L', x: 300, y: 100 },
					{ kind: 'L', x: 300, y: 300 },
				],
			},
			{
				...square('L', 100, 100, 200, [2, 1]),
				segments: [
					{ kind: 'M', x: 100, y: 100 },
					{ kind: 'L', x: 100, y: 300 },
					{ kind: 'L', x: 300, y: 300 },
				],
			},
		];
		const notch = {
			...square('M', 150, 110, 2),
			segments: [
				{ kind: 'M' as const, x: 150, y: 110 },
				{ kind: 'L' as const, x: 150, y: 114 },
			],
		};
		const label = (text: string, y: number) => ({
			layer: 'LABELS',
			text,
			x: 150,
			y,
			size: 5,
			angle: 0,
			width: text.length * 2.5,
		});
		const page: VectorPage = {
			widthMm: 800,
			heightMm: 1100,
			layers: ['M', 'L', 'LABELS'],
			paths: [m, ...l, notch, square('LABELS', 600, 600, 76.2)],
			texts: [label('MY PATTERN', 200), label('Front', 207), label('Cut 2 Self', 214)],
		};
		const pieces = findPdfPieces(page, { sizeLayers: ['M', 'L'] });
		// The labelless square on the shared layer (a test square) is not a piece.
		assert.equal(pieces.length, 1);
		assert.deepEqual(
			pieces[0].outlines.map(o => [o.layer, o.paths.length]),
			[
				['L', 2],
				['M', 1],
			]
		);
		assert.equal(pieces[0].markings.length, 1);
		assert.equal(pieces[0].name, 'MY PATTERN Front');
	});
});

describe('pieceSizeIssue', () => {
	const outline = (layer: string, area: number, fromLayer?: string) => ({
		layer,
		fromLayer,
		paths: [],
		polygon: [],
		area,
	});
	const piece = (...outlines: ReturnType<typeof outline>[]) => ({ name: 'P', outlines, markings: [], texts: [] });
	it('accepts one outline per size, or one for every size', () => {
		assert.equal(pieceSizeIssue(piece(outline('L', 2), outline('M', 1)), ['M', 'L']), null);
		assert.equal(pieceSizeIssue(piece(outline('PATTERN', 2)), ['M', 'L']), null);
	});
	it('flags a missing or doubled size, and a size matched by style', () => {
		assert.match(pieceSizeIssue(piece(outline('L', 2)), ['M', 'L'])!, /No outline for M/);
		assert.match(pieceSizeIssue(piece(outline('L', 2), outline('L', 1)), ['M', 'L'])!, /Two outlines are on size L/);
		assert.match(pieceSizeIssue(piece(outline('L', 2), outline('M', 1, 'L')), ['M', 'L'])!, /matched by line style/);
	});
	it('merges pieces, largest outline first', () => {
		const a = piece(outline('M', 1));
		mergePdfPieces(a, piece(outline('L', 2)));
		assert.deepEqual(
			a.outlines.map(o => o.layer),
			['L', 'M']
		);
	});
});

describe('notations', () => {
	const mark = (layer: string, pts: [number, number][], width = 0.35, dash: number[] = []): VectorPath => ({
		layer,
		stroke: 'rgb(0,0,0)',
		width,
		dash,
		segments: pts.map(([x, y], i) => ({ kind: i ? ('L' as const) : ('M' as const), x, y })),
	});
	it('matches marks of any size layer by shape and size, and long lines at any length', () => {
		const notchM = mark('M', [
			[0, 0],
			[2, 4],
			[4, 0],
		]);
		const notchL = mark(
			'L',
			[
				[10, 0],
				[12, 4],
				[14, 0],
			],
			0.5,
			[2, 1]
		);
		const bigV = mark('M', [
			[0, 0],
			[20, 40],
			[40, 0],
		]);
		const grain1 = mark('INFO', [
			[0, 0],
			[0, 100],
		]);
		const grain2 = mark('INFO', [
			[5, 0],
			[5, 160],
		]);
		const dashed = mark(
			'INFO',
			[
				[9, 0],
				[9, 160],
			],
			0.35,
			[2, 1]
		);
		const piece = { name: 'P', outlines: [], markings: [notchM, notchL, bigV, grain1, grain2, dashed], texts: [] };
		assert.deepEqual(likeElements([piece], notchM, ['M', 'L']), [notchM, notchL]);
		assert.deepEqual(likeElements([piece], grain1, ['M', 'L']), [grain1, grain2]);
	});

	it('converts classified markings to pattern symbols, sewing lines and notes', () => {
		const outline = square('M', 0, 0, 100);
		const grain = mark('INFO', [
			[50, 10],
			[50, 90],
		]);
		const notch = mark('M', [
			[30, 0],
			[32, 4],
			[34, 0],
		]);
		const fold = mark(
			'INFO',
			[
				[10, 50],
				[90, 50],
			],
			0.35,
			[2, 1]
		);
		const plain = mark('INFO', [
			[10, 20],
			[20, 20],
		]);
		const note = { layer: 'INFO', text: 'Interface\nboth', x: 20, y: 70, size: 5, angle: 0, width: 20 };
		const grainText = { layer: 'INFO', text: 'Straight\ngrain', x: 52, y: 50, size: 4, angle: 0, width: 20 };
		const piece = {
			name: 'P',
			outlines: [
				{
					layer: 'M',
					paths: [outline],
					polygon: [
						{ x: 0, y: 0 },
						{ x: 100, y: 0 },
						{ x: 100, y: 100 },
						{ x: 0, y: 100 },
					],
					area: 10000,
				},
			],
			markings: [grain, notch, fold, plain],
			texts: [note, grainText],
		};
		const notations = new Map<SheetElement, NotationType>([
			[grain, 'grainline'],
			[notch, 'notch'],
			[fold, 'fold'],
			[note, 'notes'],
			[grainText, 'grainline'],
		]);
		const source = piecesToSketch([piece], ['M'], notations);
		// The only piece is the active one, so its geometry is the sketch's own.
		const snap = source.takeSnapshot() as unknown as {
			symbols: { type: string; curveId?: string; label?: string }[];
			lines: { lineType: string }[];
			texts: { text: string }[];
		};
		assert.deepEqual(snap.symbols.map(s => s.type).sort(), ['grainline', 'notch']);
		assert.equal(snap.symbols.find(s => s.type === 'grainline')!.label, 'Straight grain');
		assert.ok(snap.symbols.find(s => s.type === 'notch')!.curveId, 'notch sits on the outline edge');
		assert.equal(snap.lines.filter(l => l.lineType === 'fold').length, 1);
		assert.deepEqual(
			snap.texts.map(t => t.text),
			['Interface\nboth']
		);
	});
});

describe('findPatternPieces', () => {
	const page = (size: string, s: number): VectorPage => ({
		widthMm: 800,
		heightMm: 1100,
		layers: [size, 'LABELS'],
		paths: [square(size, 100, 100, s)],
		texts: ['MY PATTERN', 'Front', 'Cut 2 Self'].map((text, i) => ({
			layer: 'LABELS',
			text,
			x: 150,
			y: 200 + 7 * i,
			size: 5,
			angle: 0,
			width: text.length * 2.5,
		})),
	});
	it("joins a piece's sizes from several files, by name", () => {
		const pattern = {
			pages: [page('M', 200), page('XL', 260)],
			pageFiles: ['a.pdf', 'b.pdf'],
			layers: ['M', 'LABELS', 'XL'],
		};
		const pieces = findPatternPieces(pattern, ['M', 'XL']);
		assert.equal(pieces.length, 1);
		assert.deepEqual(
			pieces[0].outlines.map(o => o.layer),
			['XL', 'M']
		);
	});
	it('keeps same-named pieces of one file apart', () => {
		const pattern = { pages: [page('M', 200), page('M', 260)], pageFiles: ['a.pdf', 'a.pdf'], layers: ['M', 'LABELS'] };
		assert.equal(findPatternPieces(pattern, ['M']).length, 2);
	});
});

describe('notches on curves', () => {
	it('puts a notch on a curved outline edge', () => {
		// A closed outline: a curved top edge, then straight sides.
		const outline: VectorPath = {
			layer: 'M',
			stroke: 'rgb(0,0,0)',
			width: 0.5,
			dash: [],
			segments: [
				{ kind: 'M', x: 0, y: 0 },
				{ kind: 'C', x1: 30, y1: -20, x2: 70, y2: -20, x: 100, y: 0 },
				{ kind: 'L', x: 100, y: 100 },
				{ kind: 'L', x: 0, y: 100 },
				{ kind: 'Z' },
			],
		};
		// The curve's middle is at (50, -15); the notch's open end touches it.
		const notch: VectorPath = {
			...outline,
			segments: [
				{ kind: 'M', x: 48, y: -15 },
				{ kind: 'L', x: 50, y: -11 },
				{ kind: 'L', x: 52, y: -15 },
			],
		};
		const piece = {
			name: 'P',
			outlines: [
				{
					layer: 'size M',
					paths: [outline],
					polygon: [
						{ x: 0, y: -15 },
						{ x: 100, y: -15 },
						{ x: 100, y: 100 },
						{ x: 0, y: 100 },
					],
					area: 10000,
				},
			],
			markings: [{ ...notch, layer: 'size M' }],
			texts: [],
		};
		piece.outlines[0].paths[0] = { ...outline, layer: 'size M' };
		const source = piecesToSketch([piece], ['size M'], new Map([[piece.markings[0], 'notch' as NotationType]]));
		const snap = source.takeSnapshot() as unknown as { symbols: { curveId?: string }[]; splines: { id: string }[] };
		assert.equal(snap.symbols[0].curveId, snap.splines[0].id);
		assert.deepEqual(
			source.sizeSettings.sizes.map(s => [s.name, s.dash]),
			[['M', []]]
		);
	});
});

describe('text matching', () => {
	const t = (text: string) => ({ layer: 'INFO', text, x: 0, y: 0, size: 4.9, angle: 0, width: 10 });
	it('matches a symbol wording by what it says, numbers aside; notes by style', () => {
		const [fold1, fold2, v1, v2, note] = [t('cut on fold'), t('Cut  on fold'), t('V1'), t('V2'), t('Interface')];
		const piece = { name: 'P', outlines: [], markings: [], texts: [fold1, fold2, v1, v2, note] };
		assert.deepEqual(likeElements([piece], fold1, [], 'place_on_fold'), [fold1, fold2]);
		assert.deepEqual(likeElements([piece], v1, [], 'omit'), [v1, v2]);
		assert.equal(likeElements([piece], note, [], 'notes').length, 5);
	});
});
