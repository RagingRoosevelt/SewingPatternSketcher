import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	appendBezierCurve,
	closePath,
	fill,
	fillAndStroke,
	lineTo,
	moveTo,
	PDFDocument,
	type PDFOperator,
	setFillingRgbColor,
	stroke,
} from 'pdf-lib';
import { readVectorPages } from '../src/model/io/pdfVectors';

/** A one-page PDF drawing the given operators. */
async function drawn(...ops: PDFOperator[][]): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.addPage([300, 300]).pushOperators(setFillingRgbColor(0.2, 0.2, 0.2), ...ops.flat());
	return doc.save();
}

describe('reading paths', () => {
	it('drops a fill that covers nothing, keeping the line', async () => {
		const [page] = await readVectorPages(
			await drawn(
				// A straight line filled and stroked, as one page of a tiled pattern draws a line
				// that the page beside it only strokes.
				[moveTo(10, 10), lineTo(200, 10), fillAndStroke()],
				// A line doubling back on itself, and a flat curve: no area either.
				[moveTo(10, 50), lineTo(100, 50), lineTo(40, 50), closePath(), fillAndStroke()],
				[moveTo(10, 80), appendBezierCurve(50, 80, 90, 80, 120, 80), fillAndStroke()],
				// A fill alone that covers nothing draws nothing at all.
				[moveTo(10, 100), lineTo(100, 100), closePath(), fill()],
				// A triangle keeps its fill.
				[moveTo(10, 150), lineTo(60, 150), lineTo(35, 190), closePath(), fillAndStroke()],
				[moveTo(10, 250), lineTo(60, 250), stroke()]
			)
		);
		assert.deepEqual(
			page.paths.map(p => [p.stroke !== undefined, p.fill !== undefined]),
			[
				[true, false],
				[true, false],
				[true, false],
				[true, true],
				[true, false],
			]
		);
	});
});
