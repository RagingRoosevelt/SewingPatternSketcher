import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { DEFAULT_PRINT_SETTINGS, layoutPages, POINTS_PER_MM, readPrintSettings } from '../src/model/print/layout';
import { buildPrintPdf, joinsNeeded, planLayoutPrint, type PrintArtwork } from '../src/model/print/pdf';
import { layoutSheet } from '../src/model/print/layoutSheet';
import {
	INFO_BOX_WIDTH,
	infoBoxMarkup,
	infoBoxAt,
	layoutInfoBox,
	placeInfoBox,
	printableText,
	readInfoBoxPlace,
	readPatternInfo,
	type InfoShape,
	type PatternInfo,
} from '../src/model/print/infoBox';
import { markdownRuns, parseMarkdownBlocks } from '../src/model/markdown';
import {
	composeLayoutArtwork,
	defaultPrintLayouts,
	layoutPrintSettings,
	newLayout,
	pageSize,
	readPrintLayouts,
} from '../src/model/print/printLayouts';

const inch = 72;
const letterSize = pageSize(defaultPrintLayouts(), 'letter')!;
const settings = readPrintSettings(DEFAULT_PRINT_SETTINGS);
// A grid of Letter pages three across and two down, every page printed.
const L = layoutPages(22 * inch, 18 * inch, { ...settings, orientation: 'portrait', placement: { x: 0, y: 0 } })!;
const every = () => 1;
const numbered = (r: number, c: number) => r * L.cols + c + 1;
const texts = (shapes: InfoShape[]) => shapes.filter(s => s.kind === 'text').map(s => s.text);
const legend = { sizes: [], L, pageNo: numbered, boxes: [] };

describe('pattern info text (PRJ-7)', () => {
	it('reads bold and italic runs, and links and code as their text', () => {
		assert.deepEqual(markdownRuns('A **bold** and *slanted* [link](https://x.y) `code`'), [
			{ text: 'A ', bold: false, italic: false },
			{ text: 'bold', bold: true, italic: false },
			{ text: ' and ', bold: false, italic: false },
			{ text: 'slanted', bold: false, italic: true },
			{ text: ' link code', bold: false, italic: false },
		]);
		assert.deepEqual(
			parseMarkdownBlocks('# Shirt\n\nCut 2\n- Front\n  - lining').map(b => b.kind),
			['h', 'p', 'ul']
		);
	});

	it('wraps text inside the box and prints headings bold', () => {
		const info: PatternInfo = { markdown: '# Shirt\n\nOne two three four five six seven eight nine ten.', legend: [] };
		const narrow = layoutInfoBox(info, 80, legend);
		const wide = layoutInfoBox(info, 400, legend);
		assert.ok(narrow.height > wide.height, 'A narrower box is taller');
		const words = narrow.shapes.filter(s => s.kind === 'text');
		assert.equal(words[0].kind === 'text' && words[0].font, 'bold');
		for (const s of narrow.shapes) if (s.kind === 'text') assert.ok(s.x >= 0 && s.x < 80, `${s.text} inside`);
		// The box itself comes first, white under the rest.
		assert.deepEqual(narrow.shapes[0], {
			kind: 'rect',
			x: 0,
			y: 0,
			w: 80,
			h: narrow.height,
			fill: '#ffffff',
			stroke: '#0f172a',
			width: 0.75,
		});
	});

	it('prints a character its fonts lack as a question mark', () => {
		assert.equal(printableText('Shirt ✂ × 2'), 'Shirt ? × 2');
		assert.doesNotThrow(() => layoutInfoBox({ markdown: 'Shirt ✂', legend: [] }, 200, legend));
	});
});

describe('the pattern info legend (PRJ-7)', () => {
	it('shows the sizes in their line styles, the page count and an overview map, as chosen', () => {
		const sizes = [
			{ name: 'S', color: '#ff0000', dash: [] },
			{ name: 'M', color: '#00ff00', dash: [3, 1] },
		];
		const boxes = [[10, 10, 300, 200]];
		const all = layoutInfoBox({ markdown: '', legend: ['sizes', 'pages', 'map'] }, 250, {
			sizes,
			L,
			pageNo: numbered,
			boxes,
		});
		const lines = all.shapes.filter(s => s.kind === 'line');
		assert.deepEqual(
			lines.map(l => l.kind === 'line' && [l.color, l.dash]),
			[
				['#ff0000', undefined],
				['#00ff00', [3 * POINTS_PER_MM, 1 * POINTS_PER_MM]],
			]
		);
		assert.ok(texts(all.shapes).includes('S') && texts(all.shapes).includes('M'));
		assert.ok(texts(all.shapes).join(' ').includes('6 pages · 3 across × 2 down'));
		// The map: one rectangle per piece and per printed page, each page numbered.
		const rects = all.shapes.filter(s => s.kind === 'rect').slice(1);
		assert.equal(rects.length, 1 + L.rows * L.cols);
		for (let n = 1; n <= 6; n++) assert.ok(texts(all.shapes).includes(String(n)));

		const pagesOnly = layoutInfoBox({ markdown: '', legend: ['pages'] }, 250, { sizes, L, pageNo: numbered, boxes });
		assert.equal(pagesOnly.shapes.filter(s => s.kind === 'line').length, 0);
		assert.ok(pagesOnly.height < all.height);
	});
});

describe('the pattern info box on the pages (PRJ-7)', () => {
	it('starts on the first page, stays on a printed page and inside it', () => {
		const first = infoBoxAt(undefined, L, every);
		assert.deepEqual(first, { r: 0, c: 0, x: 4, y: 4, width: INFO_BOX_WIDTH });
		const cw = L.cw / POINTS_PER_MM;
		const kept = infoBoxAt({ r: 1, c: 2, x: 1000, y: -5, width: 1000 }, L, every);
		assert.deepEqual(kept, { r: 1, c: 2, x: 0, y: 0, width: cw });
		// A page no piece is on keeps the box: that page prints (planLayoutPrint).
		const onlyFirst = (r: number, c: number) => (r === 0 && c === 1 ? 1 : 0);
		assert.deepEqual(infoBoxAt({ r: 1, c: 0, x: 10, y: 10, width: 60 }, L, onlyFirst), {
			r: 1,
			c: 0,
			x: 10,
			y: 10,
			width: 60,
		});
		// Kept above the page's bottom edge at its height.
		const ch = L.ch / POINTS_PER_MM;
		assert.equal(infoBoxAt({ r: 0, c: 0, x: 0, y: ch, width: 60 }, L, every, 50).y, ch - 50);
	});

	it('is saved with the layouts, the text once and the place per page size', () => {
		const read = readPrintLayouts({
			customPageSizes: [],
			layouts: [{ pageId: 'letter', settings: {}, pieces: {}, infoBox: { r: 0, c: 1, x: 5, y: 6, width: 70 } }],
			activePage: 'letter',
			info: { markdown: '# Shirt', legend: ['map', 'sizes', 'zigzag'] },
		});
		assert.deepEqual(read.info, { markdown: '# Shirt', legend: ['sizes', 'map'] });
		assert.deepEqual(read.layouts[0].infoBox, { r: 0, c: 1, x: 5, y: 6, width: 70 });
		assert.equal(readPatternInfo({ markdown: '  ', legend: [] }), undefined, 'An empty box is no box');
		assert.equal(readInfoBoxPlace({ r: -1, c: 0, x: 0, y: 0, width: 50 }), undefined);
	});

	it('prints in the PDF, where the layout puts it, without changing the pages', async () => {
		const art: PrintArtwork = {
			viewBox: [0, 0, 400, 300],
			drawables: [{ kind: 'stroke', d: 'M0 0 L400 300', width: 0.3 }],
		};
		const layout = newLayout('letter');
		layout.infoBox = { r: 0, c: 0, x: 20, y: 30, width: 80 };
		const composed = composeLayoutArtwork(layout, [{ id: 'a', name: 'A', artwork: art }]);
		const s = layoutPrintSettings(layout, settings);
		const info: PatternInfo = { markdown: '# Shirt\n\nCut 2 ✂', legend: ['sizes', 'pages', 'map'] };
		const sizes = [{ name: 'S', color: '#ff0000', dash: [] }];
		const plain = await PDFDocument.load(await buildPrintPdf(composed, s, undefined, 'Sizes: S'));
		const boxed = await PDFDocument.load(await buildPrintPdf(composed, s, undefined, 'Sizes: S', { info, sizes }));
		assert.equal(boxed.getPageCount(), plain.getPageCount());
		const placed = placeInfoBox(info, layout.infoBox, { sizes, L, pageNo: every, boxes: [] });
		assert.deepEqual([placed.place.x, placed.place.y, placed.place.width], [20, 30, 80]);
	});
});

describe('the pattern info box adds its own page (PRJ-7)', () => {
	const piece = { id: 'a', name: 'Front', artwork: { viewBox: [0, 0, 100, 100], drawables: [] } as PrintArtwork };
	const boxed = (infoBox?: { r: number; c: number; x: number; y: number; width: number }) => {
		const layout = newLayout('letter');
		layout.settings.orientation = 'portrait';
		if (infoBox) layout.infoBox = infoBox;
		const composed = composeLayoutArtwork(layout, [piece]);
		return planLayoutPrint(composed, layoutPrintSettings(layout, settings), letterSize, {
			info: { markdown: '# Shirt', legend: ['map'] },
			sizes: [],
		});
	};

	it('prints a page past the grid, or one no piece is on, when the box sits there', () => {
		const alone = boxed();
		assert.deepEqual([alone.plan!.layout.cols, alone.plan!.layout.rows], [1, 1]);
		const past = boxed({ r: 0, c: 2, x: 5, y: 5, width: 60 });
		const L = past.plan!.layout;
		assert.equal(L.cols, 3);
		const { pageNo, count } = joinsNeeded(past.art, L);
		assert.ok(pageNo(0, 2) > 0, 'The box’s page prints');
		assert.equal(pageNo(0, 1), 0, 'The page between is left out');
		assert.equal(count, 2);
		assert.deepEqual([past.box!.place.r, past.box!.place.c], [0, 2]);
		// The box's label has no name, so pages never list it as a piece.
		assert.equal(past.art.labels!.at(-1)!.text, '');
	});

	it('names the pieces on the overview map, and leaves the box itself off it', () => {
		const past = boxed({ r: 0, c: 2, x: 5, y: 5, width: 60 });
		const words = past.box!.shapes.filter(s => s.kind === 'text').map(s => s.kind === 'text' && s.text);
		assert.ok(words.includes('Front'));
		// One piece rectangle (the box's own is left out), then the two printed pages.
		const rects = past.box!.shapes.filter(s => s.kind === 'rect');
		assert.equal(rects.length, 1 + 1 + 2);
	});

	it('is drawn in a saved SVG arranged as the layout, on its page', () => {
		const layout = newLayout('letter');
		layout.infoBox = { r: 0, c: 2, x: 5, y: 5, width: 60 };
		const sheet = layoutSheet(layout, [piece], settings, letterSize, {
			info: { markdown: '# Shirt', legend: [] },
			sizes: [],
		})!;
		assert.ok(sheet.infoBox && sheet.infoBox.x > 400);
		assert.equal(sheet.pages.length, 2);
		const markup = infoBoxMarkup(sheet.infoBox.shapes);
		assert.match(markup, /<text [^>]*font-weight="bold"[^>]*>Shirt<\/text>/);
	});
});
