import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFontSync, getLoadedFont, loadFontAsync } from '../src/canvas/fonts';
import { getTextContours, type TextContourSegment } from '../src/math/textContours';
import { prepareTextGlyphs } from '../src/math/textGlyphs';
import { getGeometryKernel } from '../src/kernel';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import type { TextSnapshot } from '../src/model/primitives/text';

const HEIGHT = 8;

function sketchText(text: string, extra: Partial<TextSnapshot> = {}) {
	const sketch = new SketchDocument();
	const corners = [
		[-50, 20],
		[50, 20],
		[50, -20],
		[-50, -20],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y), false).id) as [string, string, string, string];
	const entity = sketch.addText({
		mode: 'text',
		text,
		fontFamily: 'Arial',
		bold: false,
		italic: false,
		height: HEIGHT,
		characterSpacing: 0,
		placement: 'above',
		fitToPath: false,
		flipHorizontal: false,
		flipVertical: false,
		alignment: 'center',
		rectanglePointIds: corners,
		...extra,
	});
	return { sketch, entity };
}

function sample(segment: TextContourSegment, t: number): [number, number] {
	if (segment.type === 'line')
		return [segment.a[0] + (segment.b[0] - segment.a[0]) * t, segment.a[1] + (segment.b[1] - segment.a[1]) * t];
	const s = 1 - t;
	return [0, 1].map(
		i =>
			s ** 3 * segment.p0[i] +
			3 * s * s * t * segment.p1[i] +
			3 * s * t * t * segment.p2[i] +
			t ** 3 * segment.p3[i]
	) as [number, number];
}

const start = (segment: TextContourSegment) => (segment.type === 'line' ? segment.a : segment.p0);
const end = (segment: TextContourSegment) => (segment.type === 'line' ? segment.b : segment.p3);

test('text outlines are closed and stay on the outlines of the font', () => {
	const font = getFontSync('Arial')!;
	const { sketch, entity } = sketchText('Bg&8');
	const glyphs = getTextContours(entity, sketch)!;
	assert.deepEqual(
		glyphs.map(glyph => glyph.contours.length),
		[3, 2, 3, 3]
	);
	const segments = glyphs.flatMap(glyph => glyph.contours).flat();
	for (const contour of glyphs.flatMap(glyph => glyph.contours)) {
		contour.forEach((segment, i) => assert.deepEqual(end(segment), start(contour[(i + 1) % contour.length])));
	}
	const input = prepareTextGlyphs(
		{ ...entity.serialize(), rectangleCorners: entity.getRectangleCorners(sketch)!, coordSystem: 'cad' },
		font
	)!;
	const commands = getGeometryKernel().textGeometry(input);
	assert.ok(segments.length < 0.85 * commands.filter(({ type }) => type !== 'M' && type !== 'Z').length, 'rounds are joined');
	const outline = segments.flatMap(segment => Array.from({ length: 200 }, (_, i) => sample(segment, i / 200)));
	let at = [0, 0];
	for (const command of commands) {
		if (command.type === 'Z') continue;
		if (command.type === 'Q') {
			// The middle of each curve of the font, where a joined one would leave it.
			const middle = [
				at[0] / 4 + command.x1 / 2 + command.x / 4,
				at[1] / 4 + command.y1 / 2 + command.y / 4,
			];
			const off = Math.min(...outline.map(([x, y]) => Math.hypot(x - middle[0], y - middle[1])));
			assert.ok(off < 0.02, `${off} off the font`);
		}
		at = [command.x, command.y];
	}
});

test('a glyph keeps its name when other letters are typed before it', () => {
	const keys = (text: string) => {
		const { sketch, entity } = sketchText(text);
		return getTextContours(entity, sketch)!.map(glyph => glyph.key);
	};
	const [a, b, second] = keys('ABA');
	assert.equal(new Set([a, b, second]).size, 3);
	assert.deepEqual(keys('XABA').slice(1), [a, b, second]);
	assert.deepEqual(keys('A B'), [a, b], 'a space has no outline');
	assert.deepEqual(keys(''), []);
});

test('a font that is not loaded gives no outlines instead of those of another font', async () => {
	assert.ok(getFontSync('Arial'));
	const { sketch, entity } = sketchText('A', { fontFamily: 'Missing Sans' });
	assert.equal(getLoadedFont('Missing Sans'), null);
	assert.equal(getTextContours(entity, sketch), undefined);

	// In the browser too, where a font is fetched or asked of the system.
	const before = { window: globalThis.window, process: globalThis.process, fetch: globalThis.fetch };
	const asked: string[] = [];
	Object.assign(globalThis, { window: {}, process: undefined, fetch: async (url: unknown) => (asked.push(String(url)), { ok: false }) });
	try {
		assert.equal(await loadFontAsync('Missing Sans'), null);
	} finally {
		Object.assign(globalThis, before);
	}
	assert.deepEqual(asked, [], 'no bundled font is fetched in its place');
});
