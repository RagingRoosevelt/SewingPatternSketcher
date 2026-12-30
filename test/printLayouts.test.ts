import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	DEFAULT_PRINT_SETTINGS,
	layoutPages,
	POINTS_PER_MM,
	scaleBoxAt,
	scaleBoxSide,
} from '../src/model/print/layout';
import { buildPrintPdf, planPrint, type PrintArtwork } from '../src/model/print/pdf';
import {
	alignPlacements,
	completePlacements,
	composeLayoutArtwork,
	defaultPrintLayouts,
	distributePlacements,
	labelPoint,
	layoutPrintSettings,
	newLayout,
	PIECE_NAME_STYLE,
	rotatePlacement,
	toPieceFrame,
	pageSize,
	placedBox,
	readPrintLayouts,
	type LayoutPlacement,
} from '../src/model/print/printLayouts';

// A 100 × 50 mm piece whose frame starts at its box's corner.
const piece = (id: string, w = 100, h = 50): { id: string; name: string; artwork: PrintArtwork } => ({
	id,
	name: id.toUpperCase(),
	artwork: { viewBox: [0, 0, w, h], drawables: [{ kind: 'stroke', d: `M0 0 L${w} ${h}`, width: 0.3 }] },
});

describe('print layouts', () => {
	it('reads untrusted layouts, and starts with none', () => {
		assert.deepEqual(readPrintLayouts(undefined), defaultPrintLayouts());
		const read = readPrintLayouts({
			customPageSizes: [
				{ id: 'roll', label: 'Roll', width: 914, height: 2000 },
				{ id: 'letter', width: 1, height: 1 },
				{ id: 'bad', width: -1, height: 5 },
			],
			layouts: [
				{ pageId: 'roll', settings: { margin: 3 }, pieces: { a: { x: 5, y: 'no', rotation: 90 } } },
				{ pageId: 'roll' },
				{ pageId: 'bad' },
				{ pageId: 'a4' },
			],
			activePage: 'a4',
		});
		assert.deepEqual(
			read.customPageSizes.map(p => p.id),
			['roll']
		);
		assert.deepEqual(
			read.layouts.map(l => l.pageId),
			['roll', 'a4']
		);
		assert.deepEqual(read.layouts[0].pieces.a, { x: 5, y: 0, rotation: 90 });
		assert.equal(read.layouts[0].settings.margin, 3);
		assert.equal(read.activePage, 'a4');
		assert.deepEqual(pageSize(read, 'roll'), [914 * POINTS_PER_MM, 2000 * POINTS_PER_MM]);
		// No page sizes until the user adds one: printing is full size until then.
		assert.deepEqual(readPrintLayouts({ layouts: [] }), { customPageSizes: [], layouts: [], activePage: '' });
	});

	it('lines up unplaced pieces after placed ones', () => {
		const layout = newLayout('letter');
		layout.pieces.b = { x: 0, y: 0, rotation: 0 };
		const all = completePlacements(layout, [
			{ id: 'a', viewBox: [-10, -20, 30, 40] },
			{ id: 'b', viewBox: [0, 0, 100, 50] },
		]);
		assert.deepEqual(all.a, { x: 120, y: 20, rotation: 0 });
	});

	it('turns a piece clockwise on the page', () => {
		const box = placedBox([0, 0, 100, 50], { x: 50, y: 0, rotation: 90 });
		assert.deepEqual(
			[box.minX, box.minY, box.maxX, box.maxY].map(v => Math.round(v)),
			[0, 0, 50, 100]
		);
	});

	it('composes the pieces where the layout places them, with their names', () => {
		const layout = newLayout('letter');
		layout.pieces = { a: { x: 0, y: 0, rotation: 0 }, b: { x: 0, y: 60, rotation: 0 } };
		const art = composeLayoutArtwork(layout, [piece('a'), piece('b')]);
		assert.deepEqual(art.viewBox, [0, 0, 100, 110]);
		assert.equal(art.drawables.filter(d => d.kind === 'stroke')[1].matrix?.[5], 60);
		assert.deepEqual(
			art.labels?.map(l => [l.text, l.box[1]]),
			[
				['A', 0],
				['B', 60],
			]
		);
	});

	it('prints a layout on its page size', async () => {
		const layouts = defaultPrintLayouts();
		const layout = newLayout('letter');
		layouts.layouts.push(layout);
		layout.pieces = { a: { x: 0, y: 0, rotation: 0 }, b: { x: 0, y: 300, rotation: 0 } };
		const art = composeLayoutArtwork(layout, [piece('a'), piece('b')]);
		const settings = layoutPrintSettings(layout, { ...DEFAULT_PRINT_SETTINGS, orientation: 'portrait' } as never);
		const plan = planPrint(art, { ...settings, orientation: 'portrait' }, pageSize(layouts, 'letter'));
		assert.equal(plan?.layout.rows, 2);
		const pdf = Buffer.from(
			await buildPrintPdf(art, { ...settings, orientation: 'portrait' }, pageSize(layouts, 'letter'))
		);
		assert.ok(pdf.length > 1000);
	});
});

describe('scale boxes (PRT-7)', () => {
	const L = layoutPages(500 * POINTS_PER_MM, 500 * POINTS_PER_MM, { ...DEFAULT_PRINT_SETTINGS, paper: 'letter' })!;
	const [w, h] = [L.cw / POINTS_PER_MM, L.ch / POINTS_PER_MM];

	it('sits at the bottom left, clear of the overlap, sized by the unit', () => {
		const box = scaleBoxAt(undefined, 0, 0, L, 'in');
		assert.equal(box.size, '2in');
		assert.equal(box.x, 5);
		assert.ok(Math.abs(box.y + 50.8 + 5 + L.ov / POINTS_PER_MM - h) < 1e-9);
		// The same pair prints 5 cm in a metric layout.
		const metric = scaleBoxAt(undefined, 0, 0, L, 'mm');
		assert.ok(Math.abs(metric.y + 50 + 5 + L.ov / POINTS_PER_MM - h) < 1e-9);
		assert.deepEqual(scaleBoxSide('1.5in', 'in'), { mm: 38.1, label: '1 1/2 in' });
		assert.deepEqual(scaleBoxSide('1.5in', 'mm'), { mm: 40, label: '4 cm' });
	});

	it('keeps a moved box on its page', () => {
		const boxes = { '1,2': { x: 9999, y: -40, size: '1in' as const } };
		assert.deepEqual(scaleBoxAt(boxes, 1, 2, L, 'in'), { x: w - 25.4, y: 0, size: '1in' });
		assert.deepEqual(scaleBoxAt(boxes, 1, 2, L, 'mm'), { x: w - 25, y: 0, size: '1in' });
		// Other pages keep the default.
		assert.equal(scaleBoxAt(boxes, 0, 0, L, 'mm').size, '2in');
	});

	it('is saved with its layout, dropping invalid boxes', () => {
		const layout = { ...newLayout('letter'), scaleBoxes: { '0,0': { x: 10, y: 20, size: '4in' as const } } };
		const raw = JSON.parse(JSON.stringify({ customPageSizes: [], layouts: [layout], activePage: 'letter' }));
		raw.layouts[0].scaleBoxes.bad = { x: 1, y: 1, size: '4in' };
		raw.layouts[0].scaleBoxes['0,1'] = { x: 1, y: 1, size: '5cm' };
		assert.deepEqual(readPrintLayouts(raw).layouts[0].scaleBoxes, layout.scaleBoxes);
		assert.deepEqual(layoutPrintSettings(layout, DEFAULT_PRINT_SETTINGS).scaleBoxes, layout.scaleBoxes);
	});
});

describe('piece names on the layout (PRJ-5)', () => {
	it('sit at the box center unless moved, and stay inside the box', () => {
		const p = { x: 0, y: 0, rotation: 0 };
		assert.deepEqual(labelPoint([0, 0, 100, 50], p), { x: 50, y: 25 });
		assert.deepEqual(labelPoint([0, 0, 100, 50], { ...p, label: { x: 500, y: -3 } }), { x: 100, y: 0 });
	});

	it('maps a layout point back into a turned piece', () => {
		const p = { x: 200, y: 100, rotation: 90 };
		const frame = toPieceFrame(p, 200 - 30, 100 + 10);
		// A quarter turn clockwise takes the frame's (10, 30) to (-30, 10).
		assert.ok(Math.abs(frame.x - 10) < 1e-9 && Math.abs(frame.y - 30) < 1e-9);
	});

	it('print upright at their spot, and are saved', () => {
		const layout = newLayout('letter');
		layout.pieces = { a: { x: 10, y: 20, rotation: 0, label: { x: 30, y: 5 } } };
		const art = composeLayoutArtwork(layout, [piece('a')]);
		const name = art.drawables.find(d => d.kind === 'text');
		assert.ok(name && name.kind === 'text' && !name.matrix);
		assert.deepEqual(
			[name.text, name.x, name.y, name.size * POINTS_PER_MM, name.font],
			['A', 40, 25, PIECE_NAME_STYLE.size, 'helvetica']
		);
		layout.pieces.a.nameStyle = { font: 'times', size: 36 };
		const styled = composeLayoutArtwork(layout, [piece('a')]).drawables.find(d => d.kind === 'text');
		assert.ok(styled?.kind === 'text' && styled.font === 'times' && Math.abs(styled.size * POINTS_PER_MM - 36) < 1e-9);
		const raw = JSON.parse(JSON.stringify({ customPageSizes: [], layouts: [layout], activePage: 'letter' }));
		raw.layouts[0].pieces.a.nameStyle.font = 'comic';
		const read = readPrintLayouts(raw).layouts[0].pieces.a;
		assert.deepEqual([read.label, read.nameStyle], [{ x: 30, y: 5 }, { size: 36 }]);
	});
});

describe('removed scale boxes (PRT-7)', () => {
	it('leave their page without a box, and are saved', () => {
		const L = layoutPages(500 * POINTS_PER_MM, 500 * POINTS_PER_MM, { ...DEFAULT_PRINT_SETTINGS })!;
		assert.equal(scaleBoxAt({ '0,1': null }, 0, 1, L, 'in'), null);
		assert.ok(scaleBoxAt({ '0,1': null }, 0, 0, L, 'in'));
		const raw = {
			customPageSizes: [],
			layouts: [{ ...newLayout('letter'), scaleBoxes: { '0,1': null } }],
			activePage: 'letter',
		};
		assert.deepEqual(readPrintLayouts(raw).layouts[0].scaleBoxes, { '0,1': null });
	});
});

describe('turning, aligning and spacing pieces (PRT-5)', () => {
	const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} ≠ ${b}`);
	const center = (viewBox: PrintArtwork['viewBox'], p: LayoutPlacement) => {
		const b = placedBox(viewBox, p);
		return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
	};

	it('turns a piece to any angle about its box center', () => {
		const viewBox = piece('a').artwork.viewBox;
		const start: LayoutPlacement = { x: 20, y: 10, rotation: 0 };
		const turned = rotatePlacement(viewBox, start, 90);
		assert.equal(turned.rotation, 90);
		near(center(viewBox, turned).x, center(viewBox, start).x, 'center x');
		near(center(viewBox, turned).y, center(viewBox, start).y, 'center y');
		assert.equal(rotatePlacement(viewBox, start, -30).rotation, 330);
		assert.equal(rotatePlacement(viewBox, start, 360).rotation, 0);
		// Many small steps, as a slider makes, keep the piece where it is.
		let p = start;
		for (let i = 1; i <= 900; i++) p = rotatePlacement(viewBox, p, i * 0.1);
		assert.equal(p.rotation, 90);
		near(center(viewBox, p).x, center(viewBox, start).x, 'center x after steps');
		near(center(viewBox, p).y, center(viewBox, start).y, 'center y after steps');
	});

	it('lines up edges and centers of the box around the selected pieces', () => {
		const [a, b] = [piece('a', 100, 50), piece('b', 40, 20)];
		const items = [a, b].map(x => ({ id: x.id, viewBox: x.artwork.viewBox }));
		const placements: Record<string, LayoutPlacement> = {
			a: { x: 0, y: 0, rotation: 0 },
			b: { x: 200, y: 100, rotation: 0 },
			other: { x: 500, y: 500, rotation: 0 },
		};
		const box = (how: Parameters<typeof alignPlacements>[2], id: 'a' | 'b') =>
			placedBox(id === 'a' ? a.artwork.viewBox : b.artwork.viewBox, alignPlacements(items, placements, how)[id]);
		assert.equal(box('left', 'b').minX, 0);
		assert.equal(box('left', 'b').minY, 100, 'Aligning across keeps the height');
		assert.equal(box('right', 'a').maxX, 240);
		assert.equal(box('center', 'a').minX, 70);
		assert.equal(box('center', 'b').minX, 100);
		assert.equal(box('top', 'b').minY, 0);
		assert.equal(box('bottom', 'a').maxY, 120);
		assert.equal(box('middle', 'a').minY, 35);
		assert.equal(box('middle', 'b').minY, 50);
		assert.deepEqual(alignPlacements(items, placements, 'left').other, placements.other);
		assert.deepEqual(alignPlacements(items.slice(0, 1), placements, 'left'), placements, 'One piece stays put');
		// A turned piece lines up by its box on the page.
		const turned = { ...placements, a: rotatePlacement(a.artwork.viewBox, placements.a, 90) };
		const left = alignPlacements(items, turned, 'right');
		near(placedBox(a.artwork.viewBox, left.a).maxX, placedBox(b.artwork.viewBox, left.b).maxX, 'right edges');
	});

	it('spaces pieces with equal gaps, the first and last staying put', () => {
		const pieces = [piece('a', 10, 10), piece('b', 20, 10), piece('c', 30, 10)];
		const items = pieces.map(x => ({ id: x.id, viewBox: x.artwork.viewBox }));
		// Out of order on the page: c is last whatever its place in the list.
		const placements: Record<string, LayoutPlacement> = {
			a: { x: 0, y: 0, rotation: 0 },
			c: { x: 100, y: 30, rotation: 0 },
			b: { x: 15, y: 80, rotation: 0 },
		};
		const spaced = distributePlacements(items, placements, 'x');
		const at = (id: string) => placedBox(pieces.find(p => p.id === id)!.artwork.viewBox, spaced[id]);
		assert.equal(at('a').minX, 0);
		assert.equal(at('b').minX, 45);
		assert.equal(at('c').minX, 100);
		assert.equal(at('b').minY, 80, 'Spacing across keeps the height');
		assert.deepEqual(distributePlacements(items.slice(0, 2), placements, 'x'), placements, 'Two pieces stay put');
		const down = distributePlacements(items, placements, 'y');
		const top = (id: string) => placedBox(pieces.find(p => p.id === id)!.artwork.viewBox, down[id]).minY;
		assert.deepEqual([top('a'), top('c'), top('b')], [0, 40, 80]);
	});
});
