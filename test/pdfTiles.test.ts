import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeFile, patternOf, rearrangePattern } from '../src/model/io/pdfImport';
import { assembleText, findPdfPieces, likeElements } from '../src/model/io/pdfPattern';
import {
	arrangeLayouts,
	arrangePages,
	buildSheets,
	formatLayouts,
	joinTiledPages,
	loosePages,
	parseLayouts,
} from '../src/model/io/pdfTiles';
import type { VectorPage, VectorPath, VectorText } from '../src/model/io/pdfVectors';

type P = [number, number];
const line = (layer: string, pts: P[]): VectorPath => ({
	layer,
	stroke: 'rgb(0,0,0)',
	width: 0.5,
	dash: [],
	segments: pts.map(([x, y], i) => ({ kind: i ? ('L' as const) : ('M' as const), x, y })),
});
const text = (t: string, x: number, y: number): VectorText => ({
	layer: 'LABELS',
	text: t,
	x,
	y,
	size: 5,
	angle: 0,
	width: t.length * 2.5,
});
/** A page of a sheet: the paths and texts given in sheet space, moved to the page at `top`. */
const tile = (top: number, paths: VectorPath[], texts: VectorText[]): VectorPage => ({
	widthMm: 200,
	heightMm: 300,
	layers: ['M', 'LABELS'],
	paths: paths.map(p => ({
		...p,
		segments: p.segments.map(s => (s.kind === 'L' || s.kind === 'M' ? { ...s, y: s.y - top } : s)),
	})),
	texts: texts.map(t => ({ ...t, y: t.y - top })),
});
/** A zigzag of four segments down from (x, y0) to y1, as wide as x / 10: a shape to line pages up by. */
const zigzag = (layer: string, x: number, y0: number, y1: number): VectorPath => {
	const step = (y1 - y0) / 4;
	return line(
		layer,
		[0, 1, 2, 3, 4].map(i => [x + (i % 2) * (x / 10), y0 + i * step])
	);
};

describe('joinTiledPages', () => {
	// A 200 × 600 mm sheet split into two pages, one above the other: each page draws whole every
	// path that crosses it. The piece's sides and the zigzags cross the pages' common edge at y 300.
	const left = zigzag('M', 50, 200, 400);
	const right = zigzag('M', 150, 200, 400);
	const top = line('M', [
		[50, 200],
		[150, 200],
	]);
	const bottom = line('M', [
		[150, 400],
		[50, 400],
	]);
	const marks = [20, 30, 170, 180].map(x => zigzag('LABELS', x, 250, 350));
	const crossing = [left, right, ...marks];
	const label = text('FRONT', 80, 298);
	const sheet = [
		tile(0, [...crossing, top], [label, text('TITLE', 10, 20)]),
		tile(300, [...crossing, bottom], [label, text('Cut 2 Self', 80, 330)]),
	];

	it('joins pages that tile one sheet, drawing each path and text once', () => {
		const [page, ...others] = joinTiledPages(sheet);
		assert.equal(others.length, 0);
		assert.equal(page.widthMm, 200);
		assert.equal(page.heightMm, 600);
		assert.deepEqual(
			page.tiles?.map(t => [t.x, Math.round(t.y)]),
			[
				[0, 0],
				[0, 300],
			]
		);
		assert.equal(page.paths.length, crossing.length + 2);
		assert.deepEqual(page.texts.map(t => t.text).sort(), ['Cut 2 Self', 'FRONT', 'TITLE']);
		// The second page's own path, back in sheet space.
		const first = page.paths.find(
			p => p.segments.length === 2 && p.segments[0].kind === 'M' && p.segments[0].x === 150
		);
		assert.ok(first?.segments[0].kind === 'M' && Math.abs(first.segments[0].y - 400) < 1e-9);
	});

	it('finds a piece drawn across the pages whole', () => {
		const pieces = findPdfPieces(joinTiledPages(sheet)[0], { sizeLayers: ['M'] });
		assert.equal(pieces.length, 1);
		// 100 × 200, less the left zigzag's two 5 mm teeth, plus the right one's 15 mm ones.
		assert.ok(
			Math.abs(pieces[0].outlines[0].area - (100 * 200 - 500 + 1500)) < 1,
			`area ${pieces[0].outlines[0].area}`
		);
	});

	it('keeps apart pages that repeat paths inside them', () => {
		// The same marks drawn on two pages at a page's height apart, but inside each page: a piece
		// repeated, not a sheet split.
		const inside = [20, 30, 40, 170, 180].map(x => zigzag('LABELS', x, 50, 250));
		const pages = joinTiledPages(
			[
				tile(0, inside, []),
				tile(
					300,
					inside.map(p => ({ ...p })),
					[]
				),
			].map((p, i) => ({
				...p,
				// The second page draws them at the same place on its own page.
				paths: i ? inside : p.paths,
			}))
		);
		assert.equal(pages.length, 2);
		assert.equal(pages[0].tiles, undefined);
	});
});

/** A page `w` × `h` at (x, y) on a sheet, drawing the given sheet paths in its own space. */
const pageAt = (x: number, y: number, paths: VectorPath[], w = 100, h = 150): VectorPage => ({
	widthMm: w,
	heightMm: h,
	layers: [...new Set(paths.map(p => p.layer))],
	paths: paths.map(p => ({
		...p,
		segments: p.segments.map(s => (s.kind === 'L' || s.kind === 'M' ? { ...s, x: s.x - x, y: s.y - y } : s)),
	})),
	texts: [],
});
/** A closed octagon round (cx, cy), r across: a piece outline with sloped sides. */
const octagon = (layer: string, cx: number, cy: number, r: number): VectorPath => {
	const pts: P[] = Array.from({ length: 8 }, (_, i) => [
		cx + r * Math.cos(((i + 0.5) * Math.PI) / 4),
		cy + r * Math.sin(((i + 0.5) * Math.PI) / 4),
	]);
	const path = line(layer, pts);
	return { ...path, segments: [...path.segments, { kind: 'Z' }] };
};

describe('print-at-home pages', () => {
	it('joins pages whose shared paths are each drawn twice in one place', () => {
		// Three bent lines crossing the edge between two pages side by side, each drawn twice.
		const shared = [40, 70, 100].map(y =>
			line('M', [
				[80, y],
				[100, y + 10 + y / 10],
				[130, y],
			])
		);
		const twice = [...shared, ...shared.map(p => ({ ...p }))];
		const sheets = arrangePages([pageAt(0, 0, twice), pageAt(100, 0, twice)]);
		assert.equal(sheets.length, 1);
		assert.deepEqual(
			sheets[0].at.map(p => [Math.round(p.x), Math.round(p.y)]),
			[
				[0, 0],
				[100, 0],
			]
		);
	});

	it('says which pages carry on past their edges, but not for frames, hairlines or far-off artwork', () => {
		// Page 1's three outlines run off its right side, with no page there.
		const cut = pageAt(
			0,
			0,
			[0, 1, 2].map(i => octagon('M', 90, 75, 30 + 5 * i))
		);
		// Page 2 has a frame round it and a hairline over its edge, and artwork far beyond it.
		const box = line('M', [
			[-5, -5],
			[105, -5],
			[105, 155],
			[-5, 155],
		]);
		const frame: VectorPath = { ...box, segments: [...box.segments, { kind: 'Z' }] };
		const hairline = {
			...line('M', [
				[50, 50],
				[120, 90],
			]),
			width: 0.1,
		};
		const far = [0, 1, 2].map(i => octagon('M', 400, 75, 20 + 5 * i));
		const tidy = pageAt(0, 0, [frame, hairline, ...far]);
		const pages = [cut, tidy];
		assert.deepEqual(loosePages(pages, arrangePages(pages)), [0]);
	});

	// A 280 × 290 mm sheet printed on six 100 × 150 mm pages, three across, overlapping by 10 mm:
	// two outlines cross every page, too few shared paths for the pages to fit by themselves.
	const outlines = [octagon('S', 140, 145, 110), octagon('M', 140, 145, 125)];
	const grid = [0, 1, 2, 3, 4, 5].map(k => pageAt((k % 3) * 90, Math.floor(k / 3) * 140, outlines));

	it('puts pages together by an assembly map, lining them up by what they share', () => {
		assert.equal(arrangePages(grid).length, 6);
		// The overlap given as none: each page moves to where the outlines line up.
		const [sheet] = arrangeLayouts(grid, parseLayouts('1 2 3\n4 5 6'));
		assert.deepEqual(sheet.pages, [0, 1, 2, 3, 4, 5]);
		assert.deepEqual(
			sheet.at.map(p => [Math.round(p.x), Math.round(p.y)]),
			[
				[0, 0],
				[90, 0],
				[180, 0],
				[0, 140],
				[90, 140],
				[180, 140],
			]
		);
		const pattern = patternOf([arrangeFile('pattern.pdf', grid, parseLayouts('1 2 3\n4 5 6'))]);
		assert.equal(pattern.pages.length, 1);
		// Each outline drawn once, and found whole as one piece with both sizes.
		assert.equal(pattern.pages[0].paths.length, 2);
		const pieces = findPdfPieces(pattern.pages[0], { sizeLayers: ['S', 'M'] });
		assert.deepEqual(
			pieces.map(p => p.outlines.map(o => o.layer)),
			[['M', 'S']]
		);
	});

	it('leaves an empty spot in a map empty, and a page left out of it on its own', () => {
		const sheets = arrangeLayouts(grid, parseLayouts('1 2 3\n4 - 6'));
		assert.deepEqual(
			sheets.map(s => s.pages),
			[[0, 1, 2, 3, 5], [4]]
		);
		assert.deepEqual(sheets[0].at.map(p => [Math.round(p.x), Math.round(p.y)]).at(-1), [180, 140]);
	});

	it('reads and writes assembly maps', () => {
		const layouts = parseLayouts('1 2 3\n4 - 6\n\n7, 8', 5, 6);
		assert.deepEqual(layouts, [
			{
				rows: [
					[0, 1, 2],
					[3, null, 5],
				],
				overlapX: 5,
				overlapY: 6,
			},
			{ rows: [[6, 7]], overlapX: 5, overlapY: 6 },
		]);
		assert.equal(formatLayouts(layouts.map(l => l.rows)), '1 2 3\n4 - 6\n\n7 8');
	});

	it("arranges one file's pages again by the user's map, or back by themselves", () => {
		const pattern = patternOf([arrangeFile('a.pdf', grid), arrangeFile('b.pdf', [grid[0]])]);
		assert.equal(pattern.pages.length, 7);
		const mapped = rearrangePattern(pattern, 0, parseLayouts('1 2 3\n4 5 6'));
		assert.deepEqual(mapped.sheetPages, [[0, 1, 2, 3, 4, 5], [0]]);
		assert.deepEqual(mapped.pageFiles, ['a.pdf', 'b.pdf']);
		assert.ok(mapped.files?.[0].layouts);
		assert.equal(rearrangePattern(mapped, 0).pages.length, 7);
	});

	// Two 100 × 150 mm pages side by side, butted together.
	const sideBySide = {
		pages: [0, 1],
		at: [
			{ x: 0, y: 0 },
			{ x: 100, y: 0 },
		],
	};
	const rect = (x0: number, y0: number, x1: number, y1: number): VectorPath => {
		const box = line('', [
			[x0, y0],
			[x1, y0],
			[x1, y1],
			[x0, y1],
		]);
		return { ...box, segments: [...box.segments, { kind: 'Z' }] };
	};

	it('finds a long rectangular piece across pages, but not their frames', () => {
		// A waistband across both pages, as big as most of a page; each page's frame inside it; and
		// a frame as big as a page that sits across both. Frames are drawn in a finer line.
		const band = rect(20, 40, 180, 100);
		const frame = (x0: number, y0: number, x1: number, y1: number) => ({ ...rect(x0, y0, x1, y1), width: 0.3 });
		const across = frame(50, 0, 150, 150);
		const pages = [
			pageAt(0, 0, [band, across, frame(5, 5, 95, 145)]),
			pageAt(100, 0, [band, across, frame(105, 5, 195, 145)]),
		];
		pages[0].texts = [text('Waistband', 60, 70), text('Cut 1 Self', 60, 77)];
		const [sheet] = buildSheets(pages, [sideBySide]);
		const pieces = findPdfPieces(sheet, { sizeLayers: [] });
		assert.deepEqual(
			pieces.map(p => [p.name, p.outlines.map(o => Math.round(o.area))]),
			[['Waistband', [160 * 60]]]
		);
	});

	it('keeps a text once that two pages split into runs their own way', () => {
		const run = (t: string, x: number, y: number): VectorText => ({ ...text(t, x, y), width: t.length * 2.5 });
		// The label crosses the pages' common edge: the first page draws "Front Po" and "cket", the
		// second "Front Pocket" whole; the first draws only "Fro" of the line below, the second all.
		const pages: VectorPage[] = [
			{ ...pageAt(0, 0, []), texts: [run('Front Po', 80, 50), run('cket', 100, 50), run('Fro', 80, 60)] },
			{ ...pageAt(100, 0, []), texts: [run('Front Pocket', -20, 50), run('Front', -20, 60)] },
		];
		const [sheet] = buildSheets(pages, [sideBySide]);
		assert.deepEqual(
			assembleText(sheet.texts).map(t => t.text),
			['Front Pocket\nFront']
		);
	});

	it('keeps each line once that two pages group into paths their own way', () => {
		// Size S's outline crosses the pages' common edge in two halves: the first page draws them as
		// one path of two parts, the second as two paths. Size M's is drawn whole on both.
		const halves = [
			line('S', [
				[100, 30],
				[60, 30],
				[60, 120],
				[100, 120],
			]),
			line('S', [
				[100, 120],
				[140, 120],
				[140, 30],
				[100, 30],
			]),
		];
		const both: VectorPath = { ...halves[0], segments: halves.flatMap(h => h.segments) };
		const outer = octagon('M', 100, 75, 70);
		const pages = [pageAt(0, 0, [both, outer]), pageAt(100, 0, [...halves, outer])];
		pages[0].texts = [text('Pocket', 70, 70), text('Cut 2 Self', 70, 77)];
		const [sheet] = buildSheets(pages, [sideBySide]);
		assert.equal(sheet.paths.filter(p => p.layer === 'S').length, 2);
		const pieces = findPdfPieces(sheet, { sizeLayers: ['S', 'M'] });
		assert.deepEqual(
			pieces.map(p => [p.name, p.outlines.map(o => o.layer)]),
			[['Pocket', ['M', 'S']]]
		);
	});
});

describe('page marks', () => {
	// Four pages, two across and two down, each 100 × 150 mm, with an octagonal piece across all
	// of them. Each page draws its own frame, half of a diamond at the middle of each side (two
	// slanted lines), its page number and a label naming the join below it: the same on every
	// page, in its own space. The piece has two placement marks drawn like the diamonds' lines.
	const corners = [
		[0, 0],
		[100, 0],
		[0, 150],
		[100, 150],
	];
	const box = (x0: number, y0: number, x1: number, y1: number): VectorPath => {
		const b = line('', [
			[x0, y0],
			[x1, y0],
			[x1, y1],
			[x0, y1],
		]);
		return { ...b, segments: [...b.segments, { kind: 'Z' }], width: 0.35 };
	};
	const slant = (x: number, y: number, dx: number, dy: number) =>
		line('', [
			[x, y],
			[x + dx, y + dy],
		]);
	const halves = [
		[50, 0, 1],
		[50, 150, -1],
	].flatMap(([x, y, s]) => [slant(x - 12, y, 12, 12 * s), slant(x, y + 12 * s, 12, -12 * s)]);
	const sides = [
		[0, 75, 1],
		[100, 75, -1],
	].flatMap(([x, y, s]) => [slant(x, y - 12, 12 * s, 12), slant(x + 12 * s, y, -12 * s, 12)]);
	// The placement marks, on the first page and the last.
	const placement = [slant(70, 100, 12, 12), slant(122, 180, 12, 12)];
	const piece = octagon('M', 100, 150, 90);
	const pages = corners.map(([x, y], k) => {
		const page = pageAt(x, y, [piece, ...(k === 0 ? [placement[0]] : k === 3 ? [placement[1]] : [])]);
		page.layers = ['M', '', 'LABELS'];
		page.paths.push(box(5, 5, 95, 145), ...halves, ...sides);
		page.texts = [text(String(k + 1), 48, 147), text(`${k + 1}A`, 45, 140)];
		if (k === 0) page.texts.push(text('Front', 60, 90), text('Cut 2 Self', 60, 97));
		return page;
	});
	const sheet = { pages: [0, 1, 2, 3], at: corners.map(([x, y]) => ({ x, y })) };

	it('keeps what every page draws in one place on itself apart from the pattern', () => {
		const [joined] = buildSheets(pages, [sheet]);
		// The piece drawn once, and the two placement marks.
		assert.equal(joined.paths.length, 3);
		assert.deepEqual(
			joined.texts.map(t => t.text),
			['Front', 'Cut 2 Self']
		);
		// Each page's frame and diamond halves, numbers and labels, where the page puts them.
		assert.equal(joined.guides?.paths.length, 4 * 9);
		assert.deepEqual(
			joined.guides?.texts.map(t => t.text),
			['1', '1A', '2', '2A', '3', '3A', '4', '4A']
		);
		assert.deepEqual(
			joined.guides?.texts.filter(t => t.text.endsWith('A')).map(t => [t.x, t.y]),
			[
				[45, 140],
				[145, 140],
				[45, 290],
				[145, 290],
			]
		);
	});

	it('selects placement marks without the marks that tape the pages together', () => {
		const [joined] = buildSheets(pages, [sheet]);
		const pieces = findPdfPieces(joined, { sizeLayers: [] });
		assert.deepEqual(
			pieces.map(p => [p.name, p.markings.length]),
			[['Front', 2]]
		);
		const [mark] = pieces[0].markings;
		assert.equal(likeElements(pieces, mark, [], 'placement').length, 2);
	});

	it('leaves alone what only one page draws there', () => {
		// The placement marks are each on one page; a page drawing its number in its own place
		// keeps it, as no other page draws a text there.
		const own = pages.map((p, k) => (k === 3 ? { ...p, texts: [text('4', 20, 20)] } : p));
		const [joined] = buildSheets(own, [sheet]);
		assert.ok(joined.texts.some(t => t.text === '4'));
		assert.equal(joined.paths.length, 3);
	});
});
