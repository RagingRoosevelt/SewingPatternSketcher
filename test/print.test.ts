import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { SketchDocument } from '../src/model/sketch';
import {
	DEFAULT_PRINT_SETTINGS,
	POINTS_PER_MM,
	joinMarks,
	keyPoints,
	readJoinMarks,
	layoutPages,
	readPrintSettings,
	type PrintSettings,
} from '../src/model/print/layout';
import { buildPrintPdf, joinsNeeded, planPrint, readExportedSvg } from '../src/model/print/pdf';
import { artworkSvg, buildSketchArtwork } from '../src/model/io/svgIO';

const settings = (overrides: Partial<PrintSettings> = {}): PrintSettings => ({
	...readPrintSettings(DEFAULT_PRINT_SETTINGS),
	...overrides,
});
const inch = 72;

describe('layoutPages', () => {
	it('tiles 24 in on Letter with 1/4 in margins and 1/2 in overlap four across', () => {
		const L = layoutPages(24 * inch, 24 * inch, settings({ orientation: 'portrait' }))!;
		// 8 in printable, 7.5 in steps.
		assert.equal(L.cw, 8 * inch);
		assert.equal(L.step[0], 7.5 * inch);
		assert.deepEqual([L.cols, L.rows], [4, 3]);
		assert.ok(L.off[0] >= 0 && L.off[0] < L.step[0]);
		// Centered: equal space left and right.
		const right = (L.cols - 1) * L.step[0] + L.cw - L.off[0] - 24 * inch;
		assert.ok(Math.abs(right - L.off[0]) < 1e-9);
	});

	it('picks the orientation with fewer pages', () => {
		const wide = layoutPages(20 * inch, 7 * inch, settings({ join: 'trim' }))!;
		assert.equal(wide.page[0] > wide.page[1], true);
		assert.equal(wide.ov, 0);
		assert.deepEqual([wide.cols, wide.rows], [2, 1]);
	});

	it('keeps a placed sketch and grows the grid to hold it', () => {
		const centered = layoutPages(7 * inch, 9 * inch, settings({ orientation: 'portrait' }))!;
		assert.deepEqual([centered.cols, centered.rows], [1, 1]);
		const moved = layoutPages(7 * inch, 9 * inch, settings({ orientation: 'portrait', placement: { x: 50, y: 0 } }))!;
		assert.equal(moved.off[0], 50 * POINTS_PER_MM);
		assert.deepEqual([moved.cols, moved.rows], [2, 1]);
	});

	it('sizes a full-size page to the sketch plus margins', () => {
		const L = layoutPages(1000, 500, settings({ mode: 'full', margin: 10 }))!;
		assert.deepEqual(L.page, [1000 + 20 * POINTS_PER_MM, 500 + 20 * POINTS_PER_MM]);
		assert.deepEqual([L.cols, L.rows, L.ov], [1, 1, 0]);
	});

	it('refuses margins that leave no room', () => {
		assert.equal(layoutPages(100, 100, settings({ margin: 200 })), null);
	});

	it('puts two keys on every join', () => {
		const L = layoutPages(14 * inch, 18 * inch, settings({ orientation: 'portrait' }))!;
		assert.deepEqual([L.cols, L.rows], [2, 2]);
		assert.equal(keyPoints(L).length, 8);
		// Only joins a piece crosses get keys: here just the one right of the first page.
		assert.equal(keyPoints(L, (r, c, side) => r === 0 && c === 0 && side === 'right').length, 2);
	});

	it('puts keys where the layout saved them, kept on their join', () => {
		const L = layoutPages(14 * inch, 18 * inch, settings({ orientation: 'portrait' }))!;
		const marks = joinMarks(L, undefined, { '0,0,right': [10, 9999], '0,0,down': [] });
		const right = marks.filter(m => m.join === '0,0,right');
		assert.deepEqual(
			right.map(m => [m.x, m.y]),
			[
				[L.step[0] + L.ov / 2, 10 * POINTS_PER_MM],
				[L.step[0] + L.ov / 2, L.ch],
			]
		);
		// A join whose keys were all removed has none; the others keep their two.
		assert.equal(marks.filter(m => m.join === '0,0,down').length, 0);
		assert.equal(marks.length, 2 + 0 + 2 + 2);
		assert.deepEqual(readJoinMarks({ '0,0,right': [1, 'x', 2], bad: [1], '1,0,down': 3 }), { '0,0,right': [1, 2] });
	});
});

describe('readPrintSettings', () => {
	it('keeps valid fields and defaults the rest', () => {
		const read = readPrintSettings({ paper: 'a3', margin: -1, marks: ['circle', 'star'], placement: { x: 1 } });
		assert.equal(read.paper, 'a3');
		assert.equal(read.margin, DEFAULT_PRINT_SETTINGS.margin);
		assert.deepEqual(read.marks, ['circle']);
		assert.equal(read.placement, null);
	});
});

describe('print artwork', () => {
	const sketch = new SketchDocument();
	sketch.importSVG(readFileSync(new URL('./fixtures/file-versions/v1.svg', import.meta.url), 'utf8'));
	const svg = sketch.exportSVG(undefined, 1, { regions: false, images: false, dimensions: false, padding: 0.2 });
	const artwork = readExportedSvg(svg);

	it('reads strokes, dashes, fills and text in millimeters', () => {
		const kinds = new Set(artwork.drawables.map(d => d.kind));
		assert.deepEqual([...kinds].sort(), ['fill', 'stroke', 'text']);
		assert.ok(artwork.drawables.some(d => d.kind === 'stroke' && d.dash));
		assert.ok(artwork.drawables.every(d => d.kind !== 'stroke' || d.width > 0));
		const [, , w, h] = artwork.viewBox;
		assert.ok(w > 100 && h > 100, `${w} × ${h}`);
	});

	it('builds a PDF with one page per tile', async () => {
		const s = settings({ paper: 'a4' });
		const plan = planPrint(artwork, s)!;
		const pdf = await PDFDocument.load(await buildPrintPdf(artwork, s));
		assert.equal(pdf.getPageCount(), plan.layout.cols * plan.layout.rows);
		assert.deepEqual(pdf.getPage(0).getSize(), { width: plan.layout.page[0], height: plan.layout.page[1] });
	});

	it('leaves out pages no piece touches, numbering the rest in order', async () => {
		const s = settings({ paper: 'a4' });
		const L = planPrint(artwork, s)!.layout;
		const [vx, vy, w, h] = artwork.viewBox;
		assert.ok(L.cols > 1 && L.rows > 1, `${L.cols} × ${L.rows}`);
		// Two small pieces in opposite corners: the other corner pages are empty.
		const corners = {
			...artwork,
			labels: [
				{ text: 'A', box: [vx, vy, vx + 1, vy + 1] as [number, number, number, number] },
				{ text: 'B', box: [vx + w - 1, vy + h - 1, vx + w, vy + h] as [number, number, number, number] },
			],
		};
		const { pageNo, count } = joinsNeeded(corners, L);
		assert.equal(pageNo(0, 0), 1);
		assert.equal(pageNo(0, L.cols - 1), 0);
		assert.equal(pageNo(L.rows - 1, L.cols - 1), count);
		assert.equal(count, 2);
		const pdf = await PDFDocument.load(await buildPrintPdf(corners, s));
		assert.equal(pdf.getPageCount(), 2);
	});

	it('builds one true-size page in full-size mode', async () => {
		const pdf = await PDFDocument.load(await buildPrintPdf(artwork, settings({ mode: 'full', margin: 0 })));
		assert.equal(pdf.getPageCount(), 1);
		const { width } = pdf.getPage(0).getSize();
		assert.ok(Math.abs(width - artwork.viewBox[2] * POINTS_PER_MM) < 1e-6);
	});
});

describe('saved print settings', () => {
	it('round-trips through the file', () => {
		const sketch = new SketchDocument();
		const chosen = settings({
			mode: 'poster',
			paper: 'tabloid',
			join: 'trim',
			marks: ['diamond'],
			placement: { x: 3, y: 4 },
		});
		sketch.printSettings = chosen;
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.printSettings, chosen);
	});

	it('opens a version 1 file with default print settings', () => {
		const sketch = new SketchDocument();
		sketch.printSettings = settings({ paper: 'a3' });
		sketch.importSVG(readFileSync(new URL('./fixtures/file-versions/v1.svg', import.meta.url), 'utf8'));
		assert.deepEqual(sketch.printSettings, settings());
	});
});

describe('optional print layers (PRT-1)', () => {
	const svg = `<svg viewBox="0 0 100 100"><defs><marker id="arrow"><path d="M 0 1.5 L 16 5 L 0 8.5 z" fill="#111111" /></marker></defs>
		<g id="regions"><path d="M0 0 L10 0 L10 10 Z" fill="#bae6fd" fill-opacity="0.5" /></g>
		<g id="solid"><line x1="0" y1="0" x2="10" y2="0" stroke="#000000" stroke-width="0.2" /></g>
		<g id="dimensions"><line x1="0" y1="20" x2="40" y2="20" stroke="#000000" stroke-width="0.1" marker-start="url(#arrow)" marker-end="url(#arrow)" /><text x="20" y="18" font-size="3">40</text></g>
	</svg>`;

	it('leaves regions and dimensions out unless asked', () => {
		const art = readExportedSvg(svg);
		assert.deepEqual(
			art.drawables.map(d => d.kind),
			['stroke']
		);
	});

	it('prints region fills in their color and dimensions with arrowheads, never marker templates', () => {
		const art = readExportedSvg(svg, { regions: true, dimensions: true });
		const fills = art.drawables.filter(d => d.kind === 'fill');
		const region = fills.find(d => d.color === '#bae6fd');
		assert.ok(region && region.kind === 'fill' && region.opacity === 0.5);
		// Two arrowheads, tips on the dimension line's ends; the marker's own path is not drawn.
		const heads = fills.filter(d => d !== region);
		assert.equal(heads.length, 2);
		assert.ok(heads.some(d => d.d.startsWith('M 40 20')) && heads.some(d => d.d.startsWith('M 0 20')));
		assert.ok(art.drawables.some(d => d.kind === 'text' && d.text === '40'));
	});
	it('draws construction lines dashed and thin only when asked, never the axes', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 50, y: 0 });
		const c = sketch.addPoint({ x: 50, y: 30 });
		sketch.addLine(a.id, b.id);
		sketch.addLine(b.id, c.id, 'construction');
		const count = (layers: { construction?: boolean }) =>
			(sketch.exportSVG(undefined, 1, { regions: false, images: false, ...layers, padding: 0 }).match(/<line /g) ?? [])
				.length;
		assert.equal(count({}), 1);
		assert.equal(count({ construction: true }), 2);
		const svg = sketch.exportSVG(undefined, 1, { regions: false, images: false, construction: true, padding: 0 });
		assert.match(svg, /<g id="construction"[^>]*stroke-dasharray=/);
		const strokes = readExportedSvg(svg).drawables.filter(d => d.kind === 'stroke');
		assert.equal(strokes.length, 2);
		assert.ok(strokes.some(d => d.kind === 'stroke' && d.dash));
	});

	it('prints fold and stitch lines by default, and only the line types chosen, without moving pieces', () => {
		assert.deepEqual(DEFAULT_PRINT_SETTINGS.lineTypes, ['fold', 'stitch']);
		assert.deepEqual(readPrintSettings({}).lineTypes, ['fold', 'stitch']);
		assert.deepEqual(readPrintSettings({ lineTypes: ['stitch', 'centerline', 'zigzag'] }).lineTypes, [
			'centerline',
			'stitch',
		]);
		assert.deepEqual(readPrintSettings({ lineTypes: [] }).lineTypes, []);

		const sketch = new SketchDocument();
		const p = (x: number, y: number) => sketch.addPoint({ x, y }).id;
		sketch.addLine(p(0, 0), p(50, 0));
		sketch.addLine(p(0, 10), p(50, 10), 'fold');
		sketch.addLine(p(0, 20), p(50, 20), 'stitch');
		// A centerline past the piece: leaving it out must not change where the piece goes.
		sketch.addLine(p(-30, 30), p(80, 30), 'centerline');
		const art = (lineTypes?: PrintSettings['lineTypes']) =>
			readExportedSvg(
				artworkSvg(
					buildSketchArtwork(sketch, undefined, 1, {
						regions: false,
						images: false,
						padding: 0,
						drawingLineTypes: lineTypes,
					})
				)
			);
		const strokes = (lineTypes?: PrintSettings['lineTypes']) =>
			art(lineTypes).drawables.filter(d => d.kind === 'stroke').length;
		assert.equal(strokes(), 4);
		assert.equal(strokes(['fold', 'stitch']), 3);
		assert.equal(strokes([]), 1);
		const all = art();
		const sewing = art(['fold', 'stitch']);
		assert.deepEqual(sewing.layoutBox, all.viewBox);
		assert.ok(sewing.viewBox[2] < all.viewBox[2], 'The print itself leaves the centerline out');
	});
});
