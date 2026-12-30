import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { addPiece, switchPiece, withPieceSketch } from '../src/model/pieceOperations';
import { artworkSvg, buildSketchArtwork } from '../src/model/io/svgIO';
import { joinsNeeded, planPrint, readExportedSvg, type PrintArtwork } from '../src/model/print/pdf';
import { DEFAULT_PRINT_SETTINGS, POINTS_PER_MM } from '../src/model/print/layout';
import {
	composeLayoutArtwork,
	defaultPrintLayouts,
	layoutPrintSettings,
	newLayout,
	pageSize,
	readPrintLayouts,
} from '../src/model/print/printLayouts';
import { layoutSheet } from '../src/model/print/layoutSheet';

const view = { panX: 0, panY: 0, zoom: 1 };
const letter = pageSize(defaultPrintLayouts(), 'letter')!;
const box = (id: string, w: number, h: number): { id: string; name: string; artwork: PrintArtwork } => ({
	id,
	name: id,
	artwork: { viewBox: [0, 0, w, h], drawables: [{ kind: 'stroke', d: `M0 0 L${w} ${h}`, width: 0.3 }] },
});

function square(sketch: SketchDocument, size: number) {
	const pts = [
		[0, 0],
		[size, 0],
		[size, size],
		[0, size],
	].map(([x, y]) => sketch.addPoint({ x, y }));
	for (let i = 0; i < 4; i++) sketch.addLine(pts[i].id, pts[(i + 1) % 4].id);
}

/** Two pieces, Front (40 mm) and Back (10 mm), Back active. */
function twoPieces(): SketchDocument {
	const sketch = new SketchDocument();
	square(sketch, 40);
	const back = addPiece(sketch, 'Back');
	switchPiece(sketch, back.id, view);
	square(sketch, 10);
	return sketch;
}

/** Each piece as the layout editor builds it: print artwork with no draw options. */
const layoutPieces = (sketch: SketchDocument) =>
	sketch.pieces.map(piece => ({
		id: piece.id,
		name: piece.name,
		artwork: withPieceSketch(sketch, piece.id, s =>
			readExportedSvg(artworkSvg(buildSketchArtwork(s, undefined, 1, { regions: false, padding: 0.2 })))
		)!,
	}));

describe('a layout as the saved SVG arranges it (FIL-4)', () => {
	it('places pieces as the PDF does and has its printed pages, whole sheets', () => {
		const layout = newLayout('letter');
		// One piece sits left of the corner: everything moves in, as in the PDF.
		layout.pieces = {
			a: { x: -20, y: 0, rotation: 0 },
			b: { x: 400, y: 30, rotation: 90 },
		};
		const pieces = [box('a', 100, 50), box('b', 100, 50)];
		const sheet = layoutSheet(layout, pieces, DEFAULT_PRINT_SETTINGS, letter)!;
		const art = composeLayoutArtwork(layout, pieces);
		// The composed artwork draws each piece with its matrix.
		for (const [i, p] of pieces.entries()) {
			const drawn = art.drawables.filter(d => d.kind === 'stroke')[i];
			assert.deepEqual(drawn.matrix, sheet.matrices[p.id], p.id);
		}
		const plan = planPrint(art, layoutPrintSettings(layout, DEFAULT_PRINT_SETTINGS), letter)!;
		const L = plan.layout;
		const { count } = joinsNeeded(art, L);
		assert.equal(sheet.pages.length, count);
		assert.deepEqual(
			sheet.pages.map(p => p.number),
			Array.from({ length: count }, (_, i) => i + 1)
		);
		const k = POINTS_PER_MM;
		for (const page of sheet.pages) {
			assert.ok(Math.abs(page.width - L.page[0] / k) < 1e-9 && Math.abs(page.height - L.page[1] / k) < 1e-9);
		}
		// The first page starts a margin before the grid's corner, which the artwork's corner is off.
		assert.ok(Math.abs(sheet.pages[0].x - (-L.margin - L.off[0]) / k) < 1e-9);
		const [bx, by, bw, bh] = sheet.bounds;
		for (const p of sheet.pages) {
			assert.ok(
				p.x >= bx - 1e-9 && p.y >= by - 1e-9 && p.x + p.width <= bx + bw + 1e-9 && p.y + p.height <= by + bh + 1e-9
			);
		}
	});

	it('saves the pieces where the layout puts them, with its pages for Inkscape', () => {
		const sketch = twoPieces();
		const layouts = readPrintLayouts({
			customPageSizes: [],
			layouts: [
				{
					pageId: 'letter',
					settings: {},
					pieces: { piece_1: { x: 10, y: 10, rotation: 0 }, piece_2: { x: 120, y: 10, rotation: 90 } },
				},
			],
			activePage: 'letter',
			svgLayout: 'letter',
		});
		assert.equal(layouts.svgLayout, 'letter');
		sketch.printLayouts = layouts;
		const sheet = layoutSheet(layouts.layouts[0], layoutPieces(sketch), DEFAULT_PRINT_SETTINGS, letter)!;
		const svg = sketch.exportSVG(undefined, 1, { regions: false }, undefined, sheet);

		assert.match(
			svg,
			/<svg xmlns="http:\/\/www.w3.org\/2000\/svg" xmlns:inkscape="[^"]+" xmlns:sodipodi="[^"]+" viewBox="/
		);
		assert.equal(svg.match(/<inkscape:page /g)?.length, sheet.pages.length);
		assert.match(
			svg,
			/<inkscape:page id="page-1" inkscape:label="Page 1" x="[-\d.]+" y="[-\d.]+" width="215.9" height="279.4" \/>/
		);
		assert.equal(svg.match(/viewBox="([^"]+)"/)?.[1], sheet.bounds.map(v => v.toFixed(2)).join(' '));
		// Front unturned, Back turned a quarter clockwise, each at its place.
		const front = sheet.matrices.piece_1;
		assert.match(
			svg,
			new RegExp(`<g id="piece_1" data-piece-name="Piece 1" transform="matrix\\(1 0 0 1 ${front[4]} ${front[5]}\\)">`)
		);
		assert.match(svg, /<g id="piece_2" data-piece-name="Back" transform="matrix\(0 1 -1 0 [-\d.]+ [-\d.]+\)">/);
		assert.match(svg, /<g id="piece_2-solid"/);

		// The choice reopens with the project.
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(svg).success, true);
		assert.equal(reopened.printLayouts.svgLayout, 'letter');
		assert.equal(reopened.pieces.length, 2);
	});

	it('scales the pages and places with the SVG units', () => {
		const sketch = twoPieces();
		const layout = newLayout('letter');
		const sheet = layoutSheet(layout, layoutPieces(sketch), DEFAULT_PRINT_SETTINGS, letter)!;
		const svg = sketch.exportSVG(undefined, 2, { regions: false }, undefined, sheet);
		assert.match(
			svg,
			/<inkscape:page id="page-1" inkscape:label="Page 1" x="[-\d.]+" y="[-\d.]+" width="431.8" height="558.8" \/>/
		);
		const back = sheet.matrices.piece_2;
		assert.match(
			svg,
			new RegExp(
				`<g id="piece_2" data-piece-name="Back" transform="matrix\\(1 0 0 1 ${back[4] * 2} ${back[5] * 2}\\)">`
			)
		);
	});

	it('draws each size group where the layout places it, with its sizes moved', () => {
		const sketch = new SketchDocument();
		sketch.setSizeSettings({
			sizes: [
				{ id: 's', name: 'S', color: '#ff0000' },
				{ id: 'm', name: 'M', color: '#00ff00' },
			],
			active: 's',
			hidden: [],
		});
		square(sketch, 40);
		sketch.pieces[0].sizeGroups = [
			{ id: 'a', sizeIds: ['s'] },
			{ id: 'b', sizeIds: ['m'], offsets: { m: { x: 5, y: 0 } } },
		];
		const matrices = { piece_1: [1, 0, 0, 1, 0, 0], 'piece_1~b': [1, 0, 0, 1, 100, 0] };
		const svg = sketch.exportSVG(undefined, 2, { regions: false }, undefined, {
			matrices: matrices as never,
			pages: [],
			bounds: [0, 0, 200, 50],
		});
		assert.match(svg, /<g id="piece_1" data-piece-name="Piece 1 \(S\)" transform="matrix\(1 0 0 1 0 0\)">/);
		assert.match(svg, /<g id="piece_1-b" data-piece-name="Piece 1 \(M\)" transform="matrix\(1 0 0 1 200 0\)">/);
		// M's shift, in the SVG's units; no pages, so no Inkscape markup.
		assert.match(svg, /<g id="piece_1-b-size-m" transform="translate\(10 0\)"/);
		assert.doesNotMatch(svg, /inkscape:page/);
	});

	it('records only a layout that exists', () => {
		const raw = { customPageSizes: [], layouts: [{ pageId: 'a4', settings: {}, pieces: {} }], activePage: 'a4' };
		assert.equal(readPrintLayouts({ ...raw, svgLayout: 'a4' }).svgLayout, 'a4');
		assert.equal('svgLayout' in readPrintLayouts({ ...raw, svgLayout: 'letter' }), false);
		assert.equal('svgLayout' in readPrintLayouts(raw), false);
	});
});
