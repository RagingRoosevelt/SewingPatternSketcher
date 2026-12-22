import { getLoadedFont } from '../canvas/fonts';
import { getGeometryKernel } from '../kernel';
import type { TextCommand } from '../kernel/textTypes';
import type { SketchText } from '../model/primitives/text';
import type { SketchDocument } from '../model/sketch';
import type { TextLayoutOptions } from './textPath';
import { layoutGlyphs, prepareTextGlyphs } from './textGlyphs';

type Point = [x: number, y: number];

export type TextContourSegment =
	| { type: 'line'; a: Point; b: Point }
	| { type: 'cubic'; p0: Point; p1: Point; p2: Point; p3: Point };

export interface TextGlyphContours {
	/** The glyph and which of its kind it is in the text: typing other letters does not change it. */
	key: string;
	/** Closed outlines in sketch coordinates, as the font has them within a step of its grid. */
	contours: TextContourSegment[][];
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

type Cubic = Extract<TextContourSegment, { type: 'cubic' }>;

const pointOn = ({ p0, p1, p2, p3 }: Cubic, t: number): Point => {
	const s = 1 - t;
	const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
	return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
};

/** The unit direction a curve leaves its start in, or reaches its end in. */
function direction({ p0, p1, p2, p3 }: Cubic, end: boolean): Point {
	const [from, to] = end ? [distance(p2, p3) > 1e-12 ? p2 : p1, p3] : [p0, distance(p0, p1) > 1e-12 ? p1 : p2];
	const length = distance(from, to) || 1;
	return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

/** Samples of each curve of a run that {@link fitCubic} goes by. */
const SAMPLES = 8;

/** One cubic in place of a smooth run of them, its ends and end directions kept, within `tolerance`. */
function fitCubic(run: readonly Cubic[], tolerance: number): Cubic | undefined {
	const points = run.flatMap(curve => Array.from({ length: SAMPLES }, (_, i) => pointOn(curve, i / SAMPLES)));
	const p0 = run[0].p0;
	const p3 = run[run.length - 1].p3;
	points.push(p3);
	const start = direction(run[0], false);
	const end = direction(run[run.length - 1], true);
	const at = [0];
	for (let i = 1; i < points.length; i++) at.push(at[i - 1] + distance(points[i - 1], points[i]));
	const length = at[at.length - 1];
	let places = at.map(along => along / length);
	for (let round = 0; round < 8; round++) {
		// Least squares for how far the two inner points lie along the end directions.
		let [aa, ab, bb, ax, bx] = [0, 0, 0, 0, 0];
		for (const [i, t] of places.entries()) {
			const s = 1 - t;
			const [b1, b2] = [3 * s * s * t, 3 * s * t * t];
			const [w0, w3] = [s * s * s + b1, t * t * t + b2];
			const a: Point = [start[0] * b1, start[1] * b1];
			const b: Point = [-end[0] * b2, -end[1] * b2];
			const rest: Point = [points[i][0] - w0 * p0[0] - w3 * p3[0], points[i][1] - w0 * p0[1] - w3 * p3[1]];
			aa += a[0] * a[0] + a[1] * a[1];
			ab += a[0] * b[0] + a[1] * b[1];
			bb += b[0] * b[0] + b[1] * b[1];
			ax += a[0] * rest[0] + a[1] * rest[1];
			bx += b[0] * rest[0] + b[1] * rest[1];
		}
		const determinant = aa * bb - ab * ab;
		if (Math.abs(determinant) < 1e-12 * aa * bb) return undefined;
		const [u, v] = [(ax * bb - bx * ab) / determinant, (bx * aa - ax * ab) / determinant];
		if (u <= length * 1e-3 || v <= length * 1e-3) return undefined;
		const curve: Cubic = {
			type: 'cubic',
			p0,
			p1: [p0[0] + start[0] * u, p0[1] + start[1] * u],
			p2: [p3[0] - end[0] * v, p3[1] - end[1] * v],
			p3,
		};
		let off = 0;
		// Move every sample to the place on the curve nearest to it.
		places = places.map((t, i) => {
			const [before, here, after] = [t - 1e-4, t, t + 1e-4].map(place => pointOn(curve, place));
			const rate: Point = [(after[0] - before[0]) / 2e-4, (after[1] - before[1]) / 2e-4];
			const miss: Point = [points[i][0] - here[0], points[i][1] - here[1]];
			const speed = rate[0] * rate[0] + rate[1] * rate[1];
			off = Math.max(off, Math.abs(miss[0] * rate[1] - miss[1] * rate[0]) / Math.sqrt(speed));
			return Math.min(1, Math.max(0, t + (miss[0] * rate[0] + miss[1] * rate[1]) / speed));
		});
		places[0] = 0;
		places[places.length - 1] = 1;
		// The first round's samples are not yet across from their places.
		if (round && off <= tolerance) return curve;
	}
	return undefined;
}

/**
 * Joins the short curves fonts draw their rounds with, wherever they run on smoothly: every curve
 * becomes a face of the solids made of the text.
 */
function joinCurves(contour: readonly TextContourSegment[], tolerance: number): TextContourSegment[] {
	const smooth = (a: TextContourSegment, b: TextContourSegment) => {
		if (a.type !== 'cubic' || b.type !== 'cubic') return false;
		const [from, to] = [direction(a, true), direction(b, false)];
		return from[0] * to[0] + from[1] * to[1] > 0.9995;
	};
	// Start at a corner, so that no run is cut in two by where the font happens to start.
	const before = (i: number) => contour[(i + contour.length - 1) % contour.length];
	const corner = contour.findIndex((segment, i) => !smooth(before(i), segment));
	const segments = corner > 0 ? [...contour.slice(corner), ...contour.slice(0, corner)] : contour;
	const joined: TextContourSegment[] = [];
	for (let i = 0; i < segments.length; ) {
		let best = segments[i];
		let next = i + 1;
		const first = segments[i];
		if (first.type === 'cubic') {
			const run: Cubic[] = [first];
			for (let j = i + 1; j < segments.length && smooth(segments[j - 1], segments[j]); j++) {
				run.push(segments[j] as Cubic);
				const [from, to] = [direction(first, false), direction(segments[j] as Cubic, true)];
				// A cubic that turns further than about a right angle follows a round badly.
				if (from[0] * to[0] + from[1] * to[1] < -0.2) break;
				const curve = fitCubic(run, tolerance);
				if (!curve) break;
				best = curve;
				next = j + 1;
			}
		}
		joined.push(best);
		i = next;
	}
	return joined;
}

/** The closed contours the commands of one glyph draw, without pieces shorter than `tolerance`. */
function readContours(commands: readonly TextCommand[], tolerance: number): TextContourSegment[][] {
	const contours: TextContourSegment[][] = [];
	let segments: TextContourSegment[] = [];
	let start: Point = [0, 0];
	let at: Point = start;
	const line = (to: Point) => {
		if (distance(at, to) <= tolerance) return;
		segments.push({ type: 'line', a: at, b: to });
		at = to;
	};
	const cubic = (p1: Point, p2: Point, to: Point) => {
		if (Math.max(distance(at, p1), distance(at, p2), distance(at, to)) <= tolerance) return;
		segments.push({ type: 'cubic', p0: at, p1, p2, p3: to });
		at = to;
	};
	const close = () => {
		line(start);
		// A last piece too short to keep still has to end where the contour starts.
		const last = segments[segments.length - 1];
		if (last?.type === 'line') last.b = start;
		else if (last) last.p3 = start;
		if (segments.length > 1 || last?.type === 'cubic') contours.push(segments);
		segments = [];
		at = start;
	};
	for (const command of commands) {
		if (command.type === 'Z') {
			close();
			continue;
		}
		const to: Point = [command.x, command.y];
		if (command.type === 'Q') {
			const control: Point = [command.x1, command.y1];
			cubic(mix(at, control, 2 / 3), mix(to, control, 2 / 3), to);
		} else if (command.type === 'C') {
			cubic([command.x1, command.y1], [command.x2, command.y2], to);
		} else if (command.type === 'L') {
			line(to);
		} else {
			close();
			start = at = to;
		}
	}
	close();
	return contours;
}

/**
 * The outlines of a text in sketch coordinates, by glyph. Undefined while its own font is not
 * loaded: another font would give another shape.
 */
export function getTextContours(text: SketchText, sketch: SketchDocument): TextGlyphContours[] | undefined {
	const font = getLoadedFont(text.fontFamily, text.bold, text.italic);
	if (!font) return undefined;
	const options: TextLayoutOptions = {
		mode: text.mode,
		text: text.text,
		height: text.height,
		characterSpacing: text.characterSpacing,
		verticalAlignment: text.verticalAlignment,
		placement: text.placement,
		fitToPath: text.fitToPath,
		flipHorizontal: text.flipHorizontal,
		flipVertical: text.flipVertical,
		alignment: text.alignment,
		rectangleCorners: text.getRectangleCorners(sketch) ?? undefined,
		coordSystem: 'cad',
	};
	const curve =
		text.mode === 'text_on_path' && text.targetPrimitiveId
			? sketch.toGeoCurve(text.targetPrimitiveId, text.targetPrimitiveType)
			: null;
	const input = prepareTextGlyphs(options, font, curve);
	if (!input) return [];
	const commands = getGeometryKernel().textGeometry(input);
	// The kernel only places the commands of the glyphs: each keeps its own, in order.
	if (commands.length !== input.glyphs.reduce((sum, glyph) => sum + glyph.commands.length, 0)) return [];
	// Fonts place their points on a grid: within a step of it the outline is as good as the font's.
	const tolerance = Math.min(text.height / font.unitsPerEm, 5e-3);
	const kinds = new Map<number, number>();
	let offset = 0;
	return layoutGlyphs(options, font).flatMap(({ glyph: { index } }, i) => {
		const { length } = input.glyphs[i].commands;
		const count = kinds.get(index) ?? 0;
		kinds.set(index, count + 1);
		const contours = readContours(commands.slice(offset, (offset += length)), text.height * 1e-6).map(contour =>
			joinCurves(contour, tolerance)
		);
		return contours.length ? [{ key: `${index}-${count}`, contours }] : [];
	});
}
