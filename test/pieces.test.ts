import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { placePoint, readPieces, relativePlacement } from '../src/model/pieces';
import {
	addGhost,
	addPiece,
	deletePiece,
	importPieces,
	pieceGhostMarkup,
	setGhostHidden,
	setGhostPlacement,
	switchPiece,
} from '../src/model/pieceOperations';
import { GhostProjectionHost } from '../src/canvas/ghostProjection';
import { buildSketchArtwork } from '../src/model/io/svgIO';
import { applySketchParameters } from '../src/model/parameterOperations';
import { readExportedSvg } from '../src/model/print/pdf';

const view = { panX: 0, panY: 0, zoom: 1 };

function square(sketch: SketchDocument, size: number) {
	const pts = [
		[0, 0],
		[size, 0],
		[size, size],
		[0, size],
	].map(([x, y]) => sketch.addPoint({ x, y }));
	for (let i = 0; i < 4; i++) sketch.addLine(pts[i].id, pts[(i + 1) % 4].id);
}

describe('placements', () => {
	it('maps one piece into another frame', () => {
		const base = { x: 100, y: 0, rotation: 90 };
		const other = { x: 100, y: 50, rotation: 90 };
		const rel = relativePlacement(base, other);
		// Other's origin is 50 up on the sheet: in base's rotated frame that is +x.
		assert.ok(Math.abs(rel.x - 50) < 1e-9 && Math.abs(rel.y) < 1e-9 && rel.rotation === 0);
		const p = placePoint({ x: 10, y: 0, rotation: 90 }, 1, 0);
		assert.ok(Math.abs(p.x - 10) < 1e-9 && Math.abs(p.y - 1) < 1e-9);
	});

	it('reads untrusted pieces and falls back to one piece', () => {
		assert.equal(readPieces(undefined, undefined).pieces.length, 1);
		const read = readPieces(
			[
				{ id: 'a', name: 'Front', placement: { x: 'no' } },
				{ id: 'a', name: 'dup' },
				{ id: 'b', name: '', snapshot: { points: [] } },
			],
			'b'
		);
		assert.deepEqual(
			read.pieces.map(p => [p.id, p.name, p.placement.x]),
			[
				['a', 'Front', 0],
				['b', 'Piece 2', 0],
			]
		);
		assert.equal(read.activeId, 'b');
		assert.equal(read.pieces[1].snapshot, undefined);
	});
});

describe('pattern pieces', () => {
	it('keeps each piece apart, with shared parameters', () => {
		const sketch = new SketchDocument();
		applySketchParameters(sketch, [{ name: 'w', expression: '10' }]);
		square(sketch, 40);
		const back = addPiece(sketch, 'Back');

		switchPiece(sketch, back.id, view);
		assert.equal(sketch.points.size, 0);
		assert.equal(sketch.parameters.get('w')?.value, 10);
		square(sketch, 10);
		applySketchParameters(sketch, [{ name: 'w', expression: '20' }]);

		switchPiece(sketch, 'piece_1', view);
		assert.equal(sketch.points.size, 4);
		assert.equal(sketch.parameters.get('w')?.value, 20);
		assert.equal(sketch.pieces.find(p => p.id === back.id)!.snapshot!.points.length, 4);
	});

	it('renames a parameter in every piece that uses it', () => {
		const sketch = new SketchDocument();
		applySketchParameters(sketch, [{ name: 'w', expression: '40' }]);
		const a = sketch.addPoint({ x: 0, y: 0 }, true);
		const b = sketch.addPoint({ x: 40, y: 0 });
		sketch.addLine(a.id, b.id);
		const c = sketch.addDistanceConstraint(a.id, b.id, 40)!;
		assert.equal(sketch.updateDimensionalConstraint(c.id, 'w'), true);
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		const result = applySketchParameters(sketch, [{ name: 'width', expression: '50' }], new Map([['w', 'width']]));
		assert.equal(result.success, true);
		switchPiece(sketch, 'piece_1', view);
		const dim = sketch.constraints.get(c.id) as unknown as { expression?: string; targetDistance: number };
		assert.equal(dim.expression, 'width');
		assert.ok(Math.abs(dim.targetDistance - 50) < 1e-6);
	});

	it('imports chosen pieces from another project, resolving parameters and sizes', () => {
		const other = new SketchDocument();
		other.setSizeSettings({
			sizes: [
				{ id: 'x1', name: 'M', color: '#2563eb' },
				{ id: 'x2', name: 'XL', color: '#16a34a' },
			],
			active: 'x1',
			hidden: [],
		});
		applySketchParameters(other, [
			{ name: 'w', expression: '30' },
			{ name: 'hem', expression: '5', sizeExpressions: { x1: '5', x2: '7' } },
		]);
		square(other, 30);
		const line = [...other.lines.values()][0];
		other.setEntitySizes([line.id], ['x2']);
		const mark = [...other.lines.values()][1];
		other.setEntitySizes([mark.id], ['x1']);
		const sleeve = addPiece(other, 'Piece 1');
		switchPiece(other, sleeve.id, view);
		square(other, 12);
		const svg = other.exportSVG();

		const sketch = new SketchDocument();
		sketch.setSizeSettings({ sizes: [{ id: 'm', name: 'M', color: '#e11d48' }], active: 'm', hidden: [] });
		applySketchParameters(sketch, [{ name: 'w', expression: '40' }]);
		square(sketch, 40);
		const source = new SketchDocument();
		assert.equal(source.importSVG(svg).success, true);
		const result = importPieces(
			sketch,
			source,
			source.pieces.map(p => p.id)
		);

		assert.deepEqual(
			sketch.pieces.map(p => p.name),
			['Piece 1', 'Piece 1 (2)', 'Piece 1 (3)']
		);
		assert.deepEqual(result.keptParameters, ['w']);
		assert.deepEqual(result.droppedSizes, ['XL']);
		assert.equal(sketch.parameters.get('w')!.expression, '40');
		assert.deepEqual(sketch.parameters.get('hem')!.sizeExpressions, { m: '5' });
		// On XL only (a size this project lacks): now on all sizes. On M: on this project's M.
		const imported = sketch.pieces[1].snapshot!;
		const lines = imported.lines as Array<{ id: string; sizes?: string[] }>;
		assert.equal(lines.find(l => l.id === line.id)!.sizes, undefined);
		assert.deepEqual(lines.find(l => l.id === mark.id)!.sizes, ['m']);
		switchPiece(sketch, sketch.pieces[2].id, view);
		assert.equal(sketch.points.size, 4);
	});

	it('saves every piece and reopens on the active one', () => {
		const sketch = new SketchDocument();
		square(sketch, 40);
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		square(sketch, 10);

		const svg = sketch.exportSVG();
		assert.match(svg, /<g id="piece_1" data-piece-name="Piece 1"/);
		assert.match(svg, /<g id="piece_2" data-piece-name="Back" transform="translate\(/);
		assert.match(svg, /<g id="piece_2-solid"/);

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(svg).success, true);
		assert.equal(reopened.activePieceId, back.id);
		assert.equal(reopened.points.size, 4);
		assert.deepEqual(
			reopened.pieces.map(p => p.name),
			['Piece 1', 'Back']
		);
		switchPiece(reopened, 'piece_1', view);
		assert.ok([...reopened.points.values()].some(p => p.x === 40));
	});

	it('lines pieces up left to right on export, clear of each other however they grow', () => {
		const sketch = new SketchDocument();
		square(sketch, 40);
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		square(sketch, 10);
		const width = () => readExportedSvg(sketch.exportSVG(undefined, 1, { regions: false, padding: 0 })).viewBox[2];
		// 40 + 20 gap + 10.
		assert.ok(Math.abs(width() - 70) < 0.5, String(width()));
		switchPiece(sketch, 'piece_1', view);
		square(sketch, 100);
		assert.ok(Math.abs(width() - 130) < 0.5, String(width()));
	});

	it('shows ghosts only in the editor, saves them, drops them with their piece', () => {
		const sketch = new SketchDocument();
		square(sketch, 40);
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		square(sketch, 10);
		const ghost = addGhost(sketch, 'piece_1')!;
		assert.equal(addGhost(sketch, back.id), undefined);
		setGhostPlacement(sketch, ghost.id, { x: 5, y: 0, rotation: 0 });
		const markup = pieceGhostMarkup(sketch, s => buildSketchArtwork(s, undefined, 1, { regions: false }));
		assert.match(markup, /data-ghost-id="ghost_1" transform="matrix\(1 0 0 1 5 0\)"/);

		const svg = sketch.exportSVG();
		// Only the metadata knows the ghost; the artwork has one group per piece and no ghost.
		const artwork = svg.slice(svg.indexOf('</metadata>'));
		assert.doesNotMatch(artwork, /ghost/);
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(svg).success, true);
		assert.deepEqual(reopened.pieces.find(p => p.id === back.id)?.ghosts, [
			{ id: 'ghost_1', pieceId: 'piece_1', placement: { x: 5, y: 0, rotation: 0 } },
		]);

		deletePiece(reopened, 'piece_1', view);
		assert.equal(reopened.pieces[0].ghosts, undefined);
	});

	it('hides a ghost without removing it, and shows it again (PCE-10)', () => {
		const sketch = new SketchDocument();
		square(sketch, 40);
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		const ghost = addGhost(sketch, 'piece_1')!;
		setGhostPlacement(sketch, ghost.id, { x: 5, y: 0, rotation: 0 });
		const markup = () => pieceGhostMarkup(sketch, s => buildSketchArtwork(s, undefined, 1, { regions: false }));
		const projection = new GhostProjectionHost(sketch, {} as never, {} as never, () => {});
		assert.equal(projection.available(), true);

		setGhostHidden(sketch, ghost.id, true);
		assert.equal(markup(), '');
		assert.equal(projection.available(), false, 'nothing to project from');
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.pieces.find(p => p.id === back.id)?.ghosts, [
			{ id: 'ghost_1', pieceId: 'piece_1', placement: { x: 5, y: 0, rotation: 0 }, hidden: true },
		]);

		setGhostHidden(sketch, ghost.id, false);
		assert.match(markup(), /data-ghost-id="ghost_1"/);
		assert.equal(sketch.pieces.find(p => p.id === back.id)?.ghosts?.[0].hidden, undefined);
	});

	it('deletes all but the last piece', () => {
		const sketch = new SketchDocument();
		square(sketch, 40);
		const back = addPiece(sketch, 'Back', 'piece_1');

		deletePiece(sketch, 'piece_1', view);
		assert.equal(sketch.activePieceId, back.id);
		assert.equal(sketch.points.size, 4);
		assert.equal(deletePiece(sketch, back.id, view), undefined);
		assert.equal(sketch.pieces.length, 1);
	});
});
