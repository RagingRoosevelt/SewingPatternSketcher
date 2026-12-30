import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cheapestAssignment, guessElementSizes, marksOnOutlines, namedSizes } from '../src/model/io/pdfElementSizes';
import { piecesToSketch } from '../src/model/io/pdfImport';
import type { NotationType, PdfPiece, PdfPieceOutline, SheetElement } from '../src/model/io/pdfPattern';
import type { VectorPath, VectorText } from '../src/model/io/pdfVectors';

type Pt = [number, number];

const line = (pts: Pt[], layer = 'MARKS', closed = false): VectorPath => ({
	layer,
	stroke: 'rgb(0,0,0)',
	width: 0.35,
	dash: [],
	segments: [
		...pts.map(([x, y], i) => ({ kind: i ? ('L' as const) : ('M' as const), x, y })),
		...(closed ? [{ kind: 'Z' as const }] : []),
	],
});

/** A rectangle's outline on a size layer. */
const outline = (layer: string, x0: number, y0: number, x1: number, y1: number): PdfPieceOutline => {
	const corners: Pt[] = [
		[x0, y0],
		[x1, y0],
		[x1, y1],
		[x0, y1],
	];
	return {
		layer,
		paths: [line(corners, layer, true)],
		polygon: corners.map(([x, y]) => ({ x, y })),
		area: (x1 - x0) * (y1 - y0),
	};
};

/** A small round dot, as a closed polygon. */
const dot = (cx: number, cy: number, r = 1): VectorPath =>
	line(
		Array.from({ length: 8 }, (_, i) => [cx + r * Math.cos((i * Math.PI) / 4), cy + r * Math.sin((i * Math.PI) / 4)]),
		'MARKS',
		true
	);

const text = (t: string, x: number, y: number, layer = 'MARKS'): VectorText => ({
	layer,
	text: t,
	x,
	y,
	size: 3,
	angle: 0,
	width: t.length * 1.8,
});

const SIZES = ['S', 'M', 'L'];

/** Nested squares 5 mm apart: S from 150 to 250, M from 145 to 255, L from 140 to 260. */
const nested = () => [
	outline('L', 140, 140, 260, 260),
	outline('M', 145, 145, 255, 255),
	outline('S', 150, 150, 250, 250),
];

const piece = (markings: VectorPath[], texts: VectorText[] = [], outlines = nested()): PdfPiece => ({
	name: 'P',
	outlines,
	markings,
	texts,
});

describe('guessing the sizes of markings', () => {
	it('gives a graded notch the size whose outline it sits on, and leaves marks for every size alone', () => {
		// Slits 3 mm into the piece from each size's top edge.
		const notches = [
			line([
				[190, 150],
				[190, 153],
			]),
			line([
				[195, 145],
				[195, 148],
			]),
			line([
				[200, 140],
				[200, 143],
			]),
		];
		const grainline = line([
			[200, 170],
			[200, 230],
		]);
		// One lengthen line drawn across all the outlines, out to the largest.
		const lengthen = line([
			[140, 200],
			[260, 200],
		]);
		const sizes = guessElementSizes([piece([...notches, grainline, lengthen])], SIZES);
		assert.deepEqual(
			notches.map(n => sizes.get(n)),
			[['S'], ['M'], ['L']]
		);
		assert.equal(sizes.has(grainline), false);
		assert.equal(sizes.has(lengthen), false);
	});

	it('puts a notch reaching from its outline to the next on the one it points away from', () => {
		// Clear notches on the top edge show the notches point into the piece.
		const clear = [
			line([
				[190, 150],
				[190, 153],
			]),
			line([
				[195, 145],
				[195, 148],
			]),
			line([
				[200, 140],
				[200, 143],
			]),
		];
		// On the left, the outlines are as far apart as the notches are long: each ends on the next.
		const reaching = [
			line([
				[140, 210],
				[145, 210],
			]),
			line([
				[145, 216],
				[150, 216],
			]),
			line([
				[150, 222],
				[155, 222],
			]),
		];
		const sizes = guessElementSizes([piece([...clear, ...reaching])], SIZES);
		assert.deepEqual(
			reaching.map(n => sizes.get(n)),
			[['L'], ['M'], ['S']]
		);
	});

	it("gives a graded dart's legs and point the size whose outline it opens on", () => {
		// Each size's dart opens on its top edge; the larger sizes' legs run across the smaller outlines.
		const dart = (top: number) => ({
			legs: [
				line([
					[225, top],
					[230, top + 40],
				]),
				line([
					[235, top],
					[230, top + 40],
				]),
			],
			point: dot(230, top + 40),
		});
		const darts = [dart(150), dart(145), dart(140)];
		const sizes = guessElementSizes([piece(darts.flatMap(d => [...d.legs, d.point]))], SIZES);
		for (const [i, d] of darts.entries()) {
			assert.deepEqual(
				d.legs.map(l => sizes.get(l)),
				[[SIZES[i]], [SIZES[i]]]
			);
			assert.deepEqual(sizes.get(d.point), [SIZES[i]]);
		}
	});

	it('gives copies of a mark the sizes of the labels beside them', () => {
		// A row of dots, each labelled. Unlabelled, they would go the other way, in step with the
		// outlines: the largest size's nearest the top edge.
		const dots = [dot(200, 190), dot(200, 196), dot(200, 202)];
		const labels = [text('S', 203, 191), text('M', 203, 197), text('L', 203, 203)];
		const sizes = guessElementSizes([piece(dots, labels)], SIZES);
		assert.deepEqual(
			dots.map(d => sizes.get(d)),
			[['S'], ['M'], ['L']]
		);
	});

	it('matches a row of copies to the sizes they keep in step with, but not marks the same for every size', () => {
		// Placement dots 20 mm in from each size's bottom right corner.
		const graded = [dot(230, 230), dot(235, 235), dot(240, 240)];
		// Buttons down the middle, 40 mm apart: the same on every size.
		const buttons = [dot(200, 160, 2), dot(200, 200, 2), dot(200, 240, 2)];
		const sizes = guessElementSizes([piece([...graded, ...buttons])], SIZES);
		assert.deepEqual(
			graded.map(d => sizes.get(d)),
			[['S'], ['M'], ['L']]
		);
		for (const b of buttons) assert.equal(sizes.has(b), false);
	});

	it('shares out copies where the outlines run together: one per size in a stack, and a row in step along an edge', () => {
		// The sizes share their left, top and bottom edges; only the right edge grows.
		const outlines = [
			outline('L', 150, 150, 260, 250),
			outline('M', 150, 150, 255, 250),
			outline('S', 150, 150, 250, 250),
		];
		const stack = [0, 1, 2].map(() =>
			line([
				[150, 200],
				[153, 200],
			])
		);
		// Notches on the shared top edge, each 50 mm from its size's right end.
		const row = [200, 205, 210].map(x =>
			line([
				[x, 150],
				[x, 153],
			])
		);
		const sizes = guessElementSizes([piece([...stack, ...row], [], outlines)], SIZES);
		assert.deepEqual(stack.map(n => sizes.get(n)?.[0]).sort(), ['L', 'M', 'S']);
		assert.deepEqual(
			row.map(n => sizes.get(n)),
			[['S'], ['M'], ['L']]
		);
	});

	it('puts text that names sizes on them', () => {
		const label = text('M', 200, 200);
		const sizeLabel = text('size L', 200, 210);
		const note = text('Cut 2 self', 180, 220);
		const sizes = guessElementSizes([piece([], [label, sizeLabel, note])], SIZES);
		assert.deepEqual(sizes.get(label), ['M']);
		assert.deepEqual(sizes.get(sizeLabel), ['L']);
		assert.equal(sizes.has(note), false);
		assert.deepEqual(namedSizes('30\n32', ['size 30', 'size 32', 'size 34']), ['size 30', 'size 32']);
		assert.equal(namedSizes('30 cm', ['size 30']), null);
	});

	it('finds the marks that meet the outlines as notches and darts do', () => {
		const notch = line([
			[190, 150],
			[190, 153],
		]);
		const grainline = line([
			[200, 170],
			[200, 230],
		]);
		const found = marksOnOutlines(piece([notch, grainline]));
		assert.deepEqual([...found], [notch]);
	});

	it('shares out the cheapest assignment', () => {
		assert.deepEqual(
			cheapestAssignment([
				[4, 1, 3],
				[2, 0, 5],
				[3, 2, 2],
			]),
			[1, 0, 2]
		);
	});
});

describe('importing markings on their sizes', () => {
	const twoSizes = () => [outline('M', 145, 145, 255, 255), outline('S', 150, 150, 250, 250)];

	it("puts a notch on the sizes guessed for it, on its own size's outline, pointing as drawn", () => {
		// Into the piece from M's top edge, and out of it from M's bottom edge.
		const inward = line([
			[195, 145],
			[195, 148],
		]);
		const outward = line([
			[195, 255],
			[195, 258],
		]);
		const found = [piece([inward, outward], [], twoSizes())];
		const notations = new Map<SheetElement, NotationType>([
			[inward, 'notch'],
			[outward, 'notch'],
		]);
		const source = piecesToSketch(
			found,
			['M', 'S'],
			notations,
			new Map([
				[inward, ['M']],
				[outward, ['M']],
			])
		);
		const m = source.sizeSettings.sizes.find(s => s.name === 'M')!.id;
		const notches = [...source.symbols.values()] as {
			type: string;
			pointId: string;
			curveId?: string;
			notchDirection?: string;
		}[];
		assert.equal(notches.length, 2);
		for (const n of notches) {
			const curve = source.lines.get(n.curveId!) as { sizes?: string[] } | undefined;
			assert.deepEqual(curve?.sizes, [m], "the notch sits on M's outline");
		}
		const byY = (n: (typeof notches)[number]) => source.points.get(n.pointId)!.y;
		const [top, bottom] = [...notches].sort((a, b) => byY(b) - byY(a));
		assert.equal(top.notchDirection, 'in');
		assert.equal(bottom.notchDirection, 'out');
		assert.deepEqual((source.points.get(top.pointId) as { sizes?: string[] }).sizes, [m]);
	});

	it('puts unclassified markings and notes on the sizes set for them, and every size when set so', () => {
		const mark = line([
			[200, 200],
			[210, 200],
		]);
		const onS = line(
			[
				[200, 210],
				[210, 210],
			],
			'S'
		);
		const note = text('Pocket', 180, 220);
		const found = [piece([mark, onS], [note], twoSizes())];
		const source = piecesToSketch(
			found,
			['M', 'S'],
			new Map([[note, 'notes' as NotationType]]),
			new Map<SheetElement, string[]>([
				[mark, ['S']],
				[note, ['M']],
				// Set to every size, though drawn on S's layer.
				[onS, []],
			])
		);
		const ids = Object.fromEntries(source.sizeSettings.sizes.map(s => [s.name, s.id]));
		const lines = [...source.lines.values()] as { sizes?: string[]; lineType: string }[];
		// Outlines are on their sizes; of the two marks, one is on S and one on every size.
		const marks = lines.filter(l => l.lineType !== 'construction').slice(-2);
		assert.deepEqual(
			marks.map(l => l.sizes),
			[[ids.S], undefined]
		);
		assert.deepEqual(
			[...source.texts.values()].map(t => t.sizes),
			[[ids.M]]
		);
	});
});
