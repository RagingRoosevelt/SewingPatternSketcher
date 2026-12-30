import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findPatternPieces, piecesToSketch } from '../src/model/io/pdfImport';
import {
	findPdfPieces,
	guessSizeLayers,
	likeElements,
	mergePdfPieces,
	type NotationType,
	pathPoints,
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

	it('puts a line drawn across a piece from edge to edge on it, though it starts a hair outside', () => {
		const line = (x0: number, x1: number, y: number): VectorPath => ({
			...square('', 0, 0, 1),
			segments: [
				{ kind: 'M', x: x0, y },
				{ kind: 'L', x: x1, y },
			],
		});
		// A lengthen line from size L's cutting line to the far one, starting 0.1 mm outside it; a
		// line off the piece altogether, and one from 30 mm off it into it (a callout's leader).
		const lengthen = line(89.9, 310, 200);
		const page: VectorPage = {
			widthMm: 800,
			heightMm: 1100,
			layers: ['M', 'L', ''],
			paths: [square('M', 100, 100, 200), square('L', 90, 90, 220), lengthen, line(400, 500, 200), line(60, 200, 250)],
			texts: [{ layer: '', text: 'Cut 2 Self', x: 150, y: 150, size: 5, angle: 0, width: 25 }],
		};
		const [piece] = findPdfPieces(page, { sizeLayers: ['M', 'L'] });
		assert.deepEqual(piece.markings, [lengthen]);
	});

	it('names a piece whose label spells the count and is set with wide leading', () => {
		// Lines 1.9 font sizes apart, and "CUT TWO" for "Cut 2"; the title both labels share is left out.
		const label = (text: string, x: number, line: number) => ({
			layer: 'LABELS',
			text,
			x,
			y: 200 + line * 9.5,
			size: 5,
			angle: 0,
			width: text.length * 2.5,
		});
		const page: VectorPage = {
			widthMm: 800,
			heightMm: 1100,
			layers: ['M', 'LABELS'],
			paths: [square('M', 100, 100, 250), square('M', 400, 100, 250)],
			texts: [
				...['MY PATTERN #9101', 'SIDE FRONT', 'CUT TWO MAIN FABRIC'].map((t, i) => label(t, 150, i)),
				...['MY PATTERN #9101', 'FACING', 'CUT ONE ON FOLD'].map((t, i) => label(t, 450, i)),
			],
		};
		const pieces = findPdfPieces(page, { sizeLayers: ['M'] });
		assert.deepEqual(pieces.map(p => p.name).sort(), ['FACING', 'SIDE FRONT']);
	});

	it('treats a small loop of a shared layer inside a sized piece as a marking', () => {
		// A circled piece number on the shared layer, inside the piece's two size outlines.
		const page: VectorPage = {
			widthMm: 800,
			heightMm: 1100,
			layers: ['M', 'L', 'LABELS'],
			paths: [square('M', 110, 110, 180), square('L', 100, 100, 200), square('LABELS', 150, 150, 50)],
			texts: [],
		};
		const [piece] = findPdfPieces(page, { sizeLayers: ['M', 'L'] });
		assert.deepEqual(
			piece.outlines.map(o => o.layer),
			['L', 'M']
		);
		assert.equal(piece.markings.length, 1);
	});
});

describe('chaining outlines drawn in pieces', () => {
	type P = [number, number];
	const line = (pts: P[], dash: number[] = []): VectorPath => ({
		layer: 'L',
		stroke: 'rgb(0,0,0)',
		width: 0.5,
		dash,
		segments: pts.map(([x, y], i) => ({ kind: i ? ('L' as const) : ('M' as const), x, y })),
	});
	const outlineOf = (paths: VectorPath[]) => {
		const page: VectorPage = { widthMm: 800, heightMm: 1100, layers: ['L'], paths, texts: [] };
		const pieces = findPdfPieces(page, { sizeLayers: ['L'] });
		assert.equal(pieces.length, 1);
		assert.equal(pieces[0].outlines.length, 1);
		return pieces[0];
	};
	// Three sides of the 220 mm square from (90, 90) to (310, 310), drawn as one path from its
	// bottom right corner round to its top right one; each test draws the right side its own way.
	const threeSides = line([
		[310, 310],
		[90, 310],
		[90, 90],
		[310, 90],
	]);

	it('bridges a dashed outline exported as dashes, dots and corners broken at its gaps', () => {
		const long = [2.6, 2.6, 0.9, 1.7, 0.9, 2.6];
		const short = [0.9, 1.7, 0.9, 2.6];
		const corners: P[] = [
			[90, 90],
			[310, 90],
			[310, 310],
			[90, 310],
		];
		const paths: VectorPath[] = [];
		for (const [i, c] of corners.entries()) {
			const n = corners[(i + 1) % 4];
			const p = corners[(i + 3) % 4];
			const u: P = [Math.sign(n[0] - c[0]), Math.sign(n[1] - c[1])];
			const v: P = [Math.sign(c[0] - p[0]), Math.sign(c[1] - p[1])];
			const at = (from: P, d: P, t: number): P => [from[0] + d[0] * t, from[1] + d[1] * t];
			// A solid corner, a 2.6 mm gap, a short dash run, a 1.3 mm gap, a long dash run, 2.6 mm.
			paths.push(line([at(c, v, -1.3), c, at(c, u, 1.3)]));
			paths.push(line([at(c, u, 3.9), at(c, u, 8.6)], short));
			paths.push(line([at(c, u, 9.9), at(n, u, -3.9)], long));
		}
		const piece = outlineOf(paths);
		const outline = piece.outlines[0];
		assert.ok(Math.abs(outline.area - 220 * 220) < 50, `area ${outline.area}`);
		// The 12 paths and a straight line across each of the 12 gaps, so it is drawn closed.
		assert.equal(outline.paths.length, 24);
		// The size keeps the outline's dash, not its solid corners'.
		const sketch = piecesToSketch([piece], ['L']);
		assert.deepEqual(sketch.sizeSettings.sizes[0].dash, long);
	});

	it("leaves a notch drawn in the outline's line out of the outline", () => {
		// The right side broken where a V notch meets it; the notch's ends nearly touch the breaks,
		// so the notch and the two short pieces between them would close a small loop.
		const notch = line([
			[309.9, 201.5],
			[306, 200],
			[309.9, 198.5],
		]);
		const right = [
			line([
				[310, 90],
				[310, 198.7],
			]),
			line([
				[310, 198.7],
				[310, 200],
			]),
			line([
				[310, 200],
				[310, 201.3],
			]),
			line([
				[310, 201.3],
				[310, 310],
			]),
		];
		const piece = outlineOf([notch, ...right, threeSides]);
		assert.ok(Math.abs(piece.outlines[0].area - 220 * 220) < 1, `area ${piece.outlines[0].area}`);
		assert.deepEqual(piece.markings, [notch]);
	});

	it("goes on past a dart whose cap stops just short of the side seam, not back up the dart's line", () => {
		const cap = line([
			[310, 190],
			[318, 200],
			[310, 210],
		]);
		const dartLine = line([
			[310.1, 209.6],
			[310.1, 190.4],
		]);
		const right = [
			line([
				[310, 90],
				[310, 190],
			]),
			cap,
			dartLine,
			// 0.51 mm from the cap's end: more than the 0.5 mm tolerance.
			line([
				[310.1, 210.5],
				[310, 310],
			]),
		];
		const piece = outlineOf([...right, threeSides]);
		assert.ok(Math.abs(piece.outlines[0].area - (220 * 220 + 80)) < 10, `area ${piece.outlines[0].area}`);
		assert.deepEqual(piece.markings, [dartLine]);
	});

	it('splits an outline path that draws a notch before carrying on, where the next path ends on it', () => {
		const right = [
			line([
				[310, 310],
				[310, 200],
			]),
			// Out to the notch's tip and back, then up the seam through (310, 200).
			line([
				[309.9, 198.4],
				[306, 200],
				[310, 201.6],
				[310, 90],
			]),
		];
		const piece = outlineOf([...right, threeSides]);
		assert.ok(Math.abs(piece.outlines[0].area - 220 * 220) < 1, `area ${piece.outlines[0].area}`);
		assert.equal(piece.markings.length, 1);
		assert.deepEqual(
			piece.markings[0].segments.map(s => (s.kind === 'Z' ? s.kind : [s.x, s.y])),
			[
				[309.9, 198.4],
				[306, 200],
				[310, 201.6],
				[310, 200],
			]
		);
	});

	it('takes in the corners of a dotted outline drawn shorter than the join tolerance', () => {
		// The right side dotted, its two corners drawn as solid paths under half a millimetre long
		// whose ends nearly meet; without them the gaps are too wide to join or bridge.
		const top = line([
			[310.3, 90.1],
			[310, 90.45],
		]);
		const bottom = line([
			[310, 309.55],
			[310.3, 309.9],
		]);
		const right = line(
			[
				[310, 91.4],
				[310, 308.6],
			],
			[0.7, 0.7]
		);
		const piece = outlineOf([threeSides, top, right, bottom]);
		assert.ok(Math.abs(piece.outlines[0].area - 220 * 220) < 5, `area ${piece.outlines[0].area}`);
		assert.ok(piece.outlines[0].paths.includes(top) && piece.outlines[0].paths.includes(bottom));
		assert.equal(piece.markings.length, 0);
	});

	it('turns the corner a side is drawn past, leaving the overshoot out', () => {
		// The right side curves up to the top right corner, then runs straight on 1.5 mm past it,
		// where the top edge starts: a solid corner piece, then the dashed rest of the edge.
		const right: VectorPath = {
			...line([]),
			dash: [3.5, 0.7],
			segments: [
				{ kind: 'M', x: 310, y: 310 },
				{ kind: 'C', x1: 312, y1: 240, x2: 312, y2: 160, x: 310, y: 90 },
				{ kind: 'L', x: 310, y: 88.5 },
			],
		};
		const corner = line([
			[310, 90],
			[309.6, 90],
		]);
		const top = line(
			[
				[308.9, 90],
				[90, 90],
			],
			[3.5, 0.7]
		);
		const rest = line(
			[
				[90, 90],
				[90, 310],
				[310, 310],
			],
			[3.5, 0.7]
		);
		const piece = outlineOf([right, corner, top, rest]);
		const outline = piece.outlines[0];
		assert.ok(Math.abs(outline.area - 220 * 220) < 400, `area ${outline.area}`);
		// Not the 1.5 mm past the corner.
		assert.ok(outline.paths.includes(corner));
		assert.ok(outline.polygon.every(p => p.y > 90 - 1e-6));
	});

	it('closes an outline drawn as one path that runs on past its start', () => {
		const piece = outlineOf([
			line([
				[90, 90],
				[310, 90],
				[310, 310],
				[90, 310],
				[90, 90],
				[91, 90],
			]),
		]);
		assert.ok(Math.abs(piece.outlines[0].area - 220 * 220) < 1, `area ${piece.outlines[0].area}`);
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

	it('turns a piece the user turned, a quarter turn clockwise at a time', () => {
		// A piece 100 wide and 40 high on the sheet, with a grainline across it.
		const outline: VectorPath = {
			...square('M', 0, 0, 1),
			segments: [
				{ kind: 'M', x: 0, y: 0 },
				{ kind: 'L', x: 100, y: 0 },
				{ kind: 'L', x: 100, y: 40 },
				{ kind: 'L', x: 0, y: 40 },
				{ kind: 'Z' },
			],
		};
		const grain: VectorPath = {
			...square('M', 0, 0, 1),
			segments: [
				{ kind: 'M', x: 20, y: 20 },
				{ kind: 'L', x: 80, y: 20 },
			],
		};
		const piece = {
			name: 'Yoke',
			outlines: [
				{
					layer: 'M',
					paths: [outline],
					polygon: [
						{ x: 0, y: 0 },
						{ x: 100, y: 0 },
						{ x: 100, y: 40 },
						{ x: 0, y: 40 },
					],
					area: 4000,
				},
			],
			markings: [grain],
			texts: [],
			turns: 1,
		};
		const source = piecesToSketch([piece], ['M'], new Map([[grain, 'grainline' as NotationType]]));
		const points = [...source.points.values()];
		const xs = points.map(p => p.x);
		const ys = points.map(p => p.y);
		// Now 40 wide and 100 high, its top right corner at the bottom right.
		assert.equal(Math.round(Math.max(...xs) - Math.min(...xs)), 40);
		assert.equal(Math.round(Math.max(...ys) - Math.min(...ys)), 100);
		assert.ok(points.some(p => Math.abs(p.x - 20) < 1e-9 && Math.abs(p.y + 50) < 1e-9));
		// And the grainline runs up and down.
		const symbol = [...source.symbols.values()].find(s => s.type === 'grainline') as { lineId: string };
		const line = source.lines.get(symbol.lineId)!;
		const [a, b] = [source.points.get(line.p1Id)!, source.points.get(line.p2Id)!];
		assert.ok(Math.abs(a.x - b.x) < 1e-9);
		assert.equal(Math.round(Math.abs(a.y - b.y)), 60);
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
	it("knows which side of a notch's edge is out of the piece from its outline, on a concave piece", () => {
		// A U whose middle, between its arms, is not the piece; a notch on the left arm's inner edge.
		const outline: VectorPath = {
			layer: 'M',
			stroke: 'rgb(0,0,0)',
			width: 0.5,
			dash: [],
			segments: [
				{ kind: 'M', x: 0, y: 0 },
				{ kind: 'L', x: 30, y: 0 },
				{ kind: 'L', x: 30, y: 60 },
				{ kind: 'L', x: 70, y: 60 },
				{ kind: 'L', x: 70, y: 0 },
				{ kind: 'L', x: 100, y: 0 },
				{ kind: 'L', x: 100, y: 100 },
				{ kind: 'L', x: 0, y: 100 },
				{ kind: 'Z' },
			],
		};
		const notch: VectorPath = {
			...outline,
			segments: [
				{ kind: 'M', x: 30, y: 28.5 },
				{ kind: 'L', x: 33, y: 30 },
				{ kind: 'L', x: 30, y: 31.5 },
			],
		};
		const piece = {
			name: 'U',
			outlines: [
				{
					layer: 'M',
					paths: [outline],
					polygon: pathPoints(outline),
					area: 7600,
				},
			],
			markings: [notch],
			texts: [],
		};
		const source = piecesToSketch([piece], ['M'], new Map([[notch, 'notch' as NotationType]]));
		const symbol = [...source.symbols.values()].find(s => s.type === 'notch') as {
			curveId: string;
			side: 1 | -1;
			pointId: string;
		};
		const line = source.lines.get(symbol.curveId)!;
		const [a, b] = [source.points.get(line.p1Id)!, source.points.get(line.p2Id)!];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		// Out of the piece is toward the gap between the arms, to the right of the left arm.
		assert.ok(-dy * symbol.side > 0, 'out of the piece points into the gap');
		assert.ok(Math.abs(dx) < 1e-9);
	});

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
