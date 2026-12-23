import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findPdfPieces, guessSizeLayers } from '../src/model/io/pdfPattern';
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
	});

	it('matches nested size outlines, chains open paths, and names the piece from its label', () => {
		// Size M as one closed path; size L as two open halves meeting at the corners.
		const m = square('M', 110, 110, 180);
		const l: VectorPath[] = [
			{ ...square('L', 100, 100, 200, [2, 1]), segments: [{ kind: 'M', x: 100, y: 100 }, { kind: 'L', x: 300, y: 100 }, { kind: 'L', x: 300, y: 300 }] },
			{ ...square('L', 100, 100, 200, [2, 1]), segments: [{ kind: 'M', x: 100, y: 100 }, { kind: 'L', x: 100, y: 300 }, { kind: 'L', x: 300, y: 300 }] },
		];
		const notch = { ...square('M', 150, 110, 2), segments: [{ kind: 'M' as const, x: 150, y: 110 }, { kind: 'L' as const, x: 150, y: 114 }] };
		const label = (text: string, y: number) => ({ layer: 'LABELS', text, x: 150, y, size: 5, angle: 0, width: text.length * 2.5 });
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
		assert.deepEqual(pieces[0].outlines.map(o => [o.layer, o.paths.length]), [['L', 2], ['M', 1]]);
		assert.equal(pieces[0].markings.length, 1);
		assert.equal(pieces[0].name, 'MY PATTERN Front');
	});
});
