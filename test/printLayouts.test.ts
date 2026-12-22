import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_PRINT_SETTINGS, POINTS_PER_MM } from '../src/model/print/layout';
import { buildPrintPdf, planPrint, type PrintArtwork } from '../src/model/print/pdf';
import {
	completePlacements,
	composeLayoutArtwork,
	defaultPrintLayouts,
	layoutPrintSettings,
	newLayout,
	pageSize,
	placedBox,
	readPrintLayouts,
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
		assert.equal(art.drawables[1].matrix?.[5], 60);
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
