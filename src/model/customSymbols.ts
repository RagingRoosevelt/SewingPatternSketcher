import type { LineSymbolType, PointSymbolType, SymbolGraphic } from './symbols';
import { readSymbolDesign, type SymbolDesign } from './symbolDesignFormat';

/** Symbol types that can take a user graphic (SYM-13). Darts are drawn from their geometry. */
export type CustomizableSymbolType = LineSymbolType | PointSymbolType;
export const CUSTOMIZABLE_TYPES: readonly CustomizableSymbolType[] = [
	'grainline',
	'place_on_fold',
	'buttonhole',
	'lengthen',
	'notch',
	'button',
	'scissors',
];
export const isLineType = (type: CustomizableSymbolType): type is LineSymbolType =>
	type === 'grainline' || type === 'place_on_fold' || type === 'buttonhole' || type === 'lengthen';

type Pt = [number, number];

/** A shape of a user graphic (SYM-14): normalized path data, in the graphic's units, y down. */
export interface CustomSymbolPath {
	d: string;
	fill: boolean;
	stroke: boolean;
	/** Keeps its printed size when the symbol stretches or scales; parts not dimensioned stretch (SYM-2). */
	dimensioned?: boolean;
	/** A guide in the editor, never printed. Dimensioned, it still holds its part of the symbol at size. */
	construction?: boolean;
	/** Dash and gap lengths in graphic units, for a dashed line. */
	dash?: string;
	/**
	 * Graphics solved from a design (`solved`): how far each coordinate of `d` moves, in its order, for
	 * each mm the symbol grows (SYM-14). Absent: it does not move.
	 */
	rates?: string;
}

/** Fixed text in a user graphic, centered on `at` (SYM-14). */
export interface CustomSymbolText {
	text: string;
	at: Pt;
	/** Height in graphic units. */
	size: number;
	/** The way it reads, degrees, y down. */
	angle: number;
	dimensioned?: boolean;
	/** Graphics solved from a design: how far `at` moves for each mm the symbol grows. */
	rate?: Pt;
}

/**
 * A user graphic for a symbol type (SYM-13, SYM-14). Paths are normalized to absolute M, L, C and
 * Z commands in the graphic's own units, y down; of a supplied SVG only shapes and plain text are kept (SYM-15).
 */
export interface CustomSymbolGraphic {
	id: string;
	name: string;
	type: CustomizableSymbolType;
	paths: CustomSymbolPath[];
	/** Fixed text drawn with the shapes. */
	texts?: CustomSymbolText[];
	/** The graphic's bounds: x, y, width, height. */
	box: [number, number, number, number];
	/** Printed size in mm of one graphic unit. */
	mmPerUnit: number;
	/** Point symbols: where the symbol sits, and the way it points (degrees, y down). For notches, out of the piece. */
	anchor?: Pt;
	direction?: number;
	/** Buttons: the reference circle's radius; parts not dimensioned scale with the button's diameter. */
	radius?: number;
	/** Line symbols: the two end anchors. */
	start?: Pt;
	end?: Pt;
	/**
	 * Graphics made before dimensioned parts (file version 6): the stretching part as fractions from
	 * start to end. Without it, the dimensioned parts say what keeps its size (SYM-2).
	 */
	stretch?: [number, number];
	/** Where the label goes, and the way it reads (degrees, y down; along the symbol for line symbols). */
	label?: {
		at: Pt;
		angle: number;
		rate?: Pt;
		/** Line symbols: the wording printed on symbols of the type that have no label of their own. */
		text?: string;
	};
	/**
	 * Solved from its design (SYM-14): the parts' rates say how it stretches (line symbols, per mm of
	 * length past its drawn length) or scales (buttons, per mm of radius past the reference circle's),
	 * in place of dimensioned parts and stretch zones.
	 */
	solved?: boolean;
	/**
	 * Notches: drawn on the piece's side of the edge, as a notch pointing into the piece; one pointing
	 * out of the piece is mirrored across the edge (SYM-5). Absent: the drawing turns to point the way
	 * the notch does.
	 */
	pieceSide?: boolean;
	/** The drawing as the editor keeps it, to edit again (SYM-14). */
	design?: SymbolDesign;
}

// --- SVG reading: geometry only, so no script, handler, link or style can come through (SYM-15). ---

type Seg =
	| ['M', number, number]
	| ['L', number, number]
	| ['C', number, number, number, number, number, number]
	| ['Z'];
type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m1: Matrix, m2: Matrix): Matrix {
	const [a, b, c, d, e, f] = m1;
	const [A, B, C, D, E, F] = m2;
	return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

function parseTransform(text: string | undefined): Matrix {
	let m = IDENTITY;
	for (const [, fn, args] of (text ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
		const v = args
			.split(/[\s,]+/)
			.filter(Boolean)
			.map(Number);
		if (v.some(n => !Number.isFinite(n))) continue;
		let next: Matrix = IDENTITY;
		if (fn === 'matrix' && v.length === 6) next = v as Matrix;
		else if (fn === 'translate') next = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
		else if (fn === 'scale') next = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
		else if (fn === 'rotate') {
			const r = ((v[0] ?? 0) * Math.PI) / 180;
			const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
			const rot: Matrix = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
			next = multiply(multiply([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
		} else if (fn === 'skewX') next = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
		else if (fn === 'skewY') next = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
		m = multiply(m, next);
	}
	return m;
}

/** Cubic Béziers for an SVG elliptical arc, endpoint form (SVG spec appendix F.6). */
function arcToCubics(
	x1: number,
	y1: number,
	rx: number,
	ry: number,
	phi: number,
	large: boolean,
	sweep: boolean,
	x2: number,
	y2: number
): Seg[] {
	if (rx === 0 || ry === 0) return [['L', x2, y2]];
	rx = Math.abs(rx);
	ry = Math.abs(ry);
	const [cp, sp] = [Math.cos(phi), Math.sin(phi)];
	const dx = (x1 - x2) / 2;
	const dy = (y1 - y2) / 2;
	const x1p = cp * dx + sp * dy;
	const y1p = -sp * dx + cp * dy;
	const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
	if (lambda > 1) {
		rx *= Math.sqrt(lambda);
		ry *= Math.sqrt(lambda);
	}
	const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
	const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
	const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
	const cxp = (k * rx * y1p) / ry;
	const cyp = (-k * ry * x1p) / rx;
	const cx = cp * cxp - sp * cyp + (x1 + x2) / 2;
	const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
	const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
	const t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
	let dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
	if (!sweep && dt > 0) dt -= 2 * Math.PI;
	if (sweep && dt < 0) dt += 2 * Math.PI;
	const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
	const step = dt / n;
	const alpha = (4 / 3) * Math.tan(step / 4);
	const point = (t: number): Pt => [
		cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp,
		cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp,
	];
	const deriv = (t: number): Pt => [
		-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp,
		-rx * Math.sin(t) * sp + ry * Math.cos(t) * cp,
	];
	const segs: Seg[] = [];
	for (let i = 0; i < n; i++) {
		const [ta, tb] = [t1 + i * step, t1 + (i + 1) * step];
		const [pa, pb, da, db] = [point(ta), point(tb), deriv(ta), deriv(tb)];
		segs.push([
			'C',
			pa[0] + alpha * da[0],
			pa[1] + alpha * da[1],
			pb[0] - alpha * db[0],
			pb[1] - alpha * db[1],
			pb[0],
			pb[1],
		]);
	}
	return segs;
}

/** Absolute M, L, C, Z segments of SVG path data. Unknown commands end the path. */
export function normalizePath(d: string): Seg[] {
	const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
	const segs: Seg[] = [];
	let i = 0;
	let cmd = '';
	let [x, y, sx, sy] = [0, 0, 0, 0];
	let [lcx, lcy] = [0, 0];
	let lastCubic = false;
	let lastQuad = false;
	let [qx, qy] = [0, 0];
	const num = () => Number(tokens[i++]);
	const hasNum = () => i < tokens.length && !/[a-zA-Z]/.test(tokens[i]);
	while (i < tokens.length) {
		if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
		else if (!cmd) return segs;
		const rel = cmd === cmd.toLowerCase();
		const C = cmd.toUpperCase();
		const ox = rel ? x : 0;
		const oy = rel ? y : 0;
		let cubic = false;
		let quad = false;
		if (C === 'Z') {
			segs.push(['Z']);
			[x, y] = [sx, sy];
			// Numbers after Z are an error; stop rather than repeat Z.
			if (hasNum()) return segs;
		} else if (C === 'M') {
			if (!hasNum()) return segs;
			[x, y] = [ox + num(), oy + num()];
			[sx, sy] = [x, y];
			segs.push(['M', x, y]);
			cmd = rel ? 'l' : 'L';
		} else if (C === 'L' || C === 'H' || C === 'V') {
			if (!hasNum()) return segs;
			if (C === 'L') [x, y] = [ox + num(), oy + num()];
			else if (C === 'H') x = ox + num();
			else y = oy + num();
			segs.push(['L', x, y]);
		} else if (C === 'C' || C === 'S') {
			if (!hasNum()) return segs;
			let x1: number;
			let y1: number;
			if (C === 'C') [x1, y1] = [ox + num(), oy + num()];
			else [x1, y1] = lastCubic ? [2 * x - lcx, 2 * y - lcy] : [x, y];
			const [x2, y2] = [ox + num(), oy + num()];
			[x, y] = [ox + num(), oy + num()];
			segs.push(['C', x1, y1, x2, y2, x, y]);
			[lcx, lcy] = [x2, y2];
			cubic = true;
		} else if (C === 'Q' || C === 'T') {
			if (!hasNum()) return segs;
			const [px, py] = [x, y];
			if (C === 'Q') [qx, qy] = [ox + num(), oy + num()];
			else [qx, qy] = lastQuad ? [2 * x - qx, 2 * y - qy] : [x, y];
			[x, y] = [ox + num(), oy + num()];
			segs.push([
				'C',
				px + (2 / 3) * (qx - px),
				py + (2 / 3) * (qy - py),
				x + (2 / 3) * (qx - x),
				y + (2 / 3) * (qy - y),
				x,
				y,
			]);
			quad = true;
		} else if (C === 'A') {
			if (!hasNum()) return segs;
			const [rx, ry, rot, large, sweep] = [num(), num(), num(), num(), num()];
			const [px, py] = [x, y];
			[x, y] = [ox + num(), oy + num()];
			segs.push(...arcToCubics(px, py, rx, ry, (rot * Math.PI) / 180, large !== 0, sweep !== 0, x, y));
		} else {
			return segs;
		}
		lastCubic = cubic;
		lastQuad = quad;
		if (segs.some(s => s.slice(1).some(n => !Number.isFinite(n as number)))) return [];
	}
	return segs;
}

const fmt = (n: number) => String(Number(n.toFixed(4)));
export const segsToD = (segs: Seg[]) =>
	segs
		.map(
			s =>
				s[0] +
				s
					.slice(1)
					.map(n => fmt(n as number))
					.join(' ')
		)
		.join(' ');

function transformSegs(segs: Seg[], m: Matrix): Seg[] {
	const tp = (x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
	return segs.map(s => {
		if (s[0] === 'Z') return s;
		if (s[0] === 'C') return ['C', ...tp(s[1], s[2]), ...tp(s[3], s[4]), ...tp(s[5], s[6])] as Seg;
		return [s[0], ...tp(s[1], s[2])] as Seg;
	});
}

const attributes = (text: string): Record<string, string> => {
	const out: Record<string, string> = {};
	for (const m of text.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = m[3] ?? m[4] ?? '';
	// Inline style fill, stroke and a text's size and anchor count like attributes; nothing else of a style is read.
	for (const m of (out.style ?? '').matchAll(/(?<![\w-])(fill|stroke|font-size|text-anchor)\s*:\s*([^;]+)/g)) {
		out[m[1]] = m[2].trim();
	}
	return out;
};

/** Subpaths of one shape. A filled shape with a subpath inside another (a hole) stays whole. */
function subpaths(segs: Seg[], filled: boolean): Seg[][] {
	const parts: Seg[][] = [];
	for (const s of segs) {
		if (s[0] === 'M' || !parts.length) parts.push([]);
		parts.at(-1)!.push(s);
	}
	const drawn = parts.filter(p => p.length > 1);
	if (!filled || drawn.length < 2) return drawn.length ? drawn : [segs];
	const boxes = drawn.map(p => bounds(segCoordinates(p)));
	const inside = (a: number[], b: number[]) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
	return boxes.some((a, i) => boxes.some((b, j) => i !== j && inside(a, b))) ? [segs] : drawn;
}

const segCoordinates = (segs: Seg[]): Pt[] =>
	segs.flatMap(s => {
		const out: Pt[] = [];
		for (let k = 1; k + 1 < s.length; k += 2) out.push([s[k] as number, s[k + 1] as number]);
		return out;
	});

/** min x, min y, max x, max y. */
function bounds(points: readonly Pt[]): [number, number, number, number] {
	let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [x, y] of points) {
		minX = Math.min(minX, x);
		minY = Math.min(minY, y);
		maxX = Math.max(maxX, x);
		maxY = Math.max(maxY, y);
	}
	return [minX, minY, maxX, maxY];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Plain characters of an SVG text's content: tags dropped, entities decoded, no control characters. */
function plainText(content: string): string {
	return cleanText(
		content.replace(/<[^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
			if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
			const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
			return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
		})
	);
}

const MAX_TEXT = 200;

/** A symbol text as stored: one line of at most 200 characters, no control characters. */
export const cleanText = (text: string) =>
	text
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_TEXT);

const numbers = (text: string | undefined) =>
	(text ?? '')
		.split(/[\s,]+/)
		.filter(Boolean)
		.map(Number);

function shapeSegs(name: string, a: Record<string, string>): Seg[] {
	const n = (k: string) => Number(a[k] ?? 0);
	if (name === 'path') return normalizePath(a.d ?? '');
	if (name === 'line')
		return [
			['M', n('x1'), n('y1')],
			['L', n('x2'), n('y2')],
		];
	if (name === 'polyline' || name === 'polygon') {
		const v = numbers(a.points);
		const segs: Seg[] = [];
		for (let i = 0; i + 1 < v.length; i += 2) segs.push([i ? 'L' : 'M', v[i], v[i + 1]]);
		if (name === 'polygon' && segs.length) segs.push(['Z']);
		return segs;
	}
	if (name === 'rect') {
		const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
		if (!(w > 0 && h > 0)) return [];
		return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
	}
	const [cx, cy] = [n('cx'), n('cy')];
	const [rx, ry] = name === 'circle' ? [n('r'), n('r')] : [n('rx'), n('ry')];
	if (!(rx > 0 && ry > 0)) return [];
	return [
		['M', cx + rx, cy],
		...arcToCubics(cx + rx, cy, rx, ry, 0, false, true, cx - rx, cy),
		...arcToCubics(cx - rx, cy, rx, ry, 0, false, true, cx + rx, cy),
		['Z'],
	];
}

/** A text element of an SVG as plain text, centered, with its transform; null when it has no characters. */
function svgText(attrText: string, content: string, m: Matrix): CustomSymbolText | null {
	const text = plainText(content);
	if (!text) return null;
	const a = attributes(attrText);
	// Position and size from the text, or else from its first tspan.
	const span = attributes(content.match(/<tspan\b([^>]*)>/i)?.[1] ?? '');
	const first = (k: string) => numbers(a[k] ?? span[k])[0];
	const local = parseTransform(a.transform);
	const t = multiply(m, local);
	const size = Number.parseFloat(a['font-size'] ?? span['font-size'] ?? '16') || 16;
	const anchor = a['text-anchor'] ?? span['text-anchor'] ?? 'start';
	// The center: half the text's width on from a start anchor, back from an end one; up from the baseline.
	const width = size * 0.55 * text.length;
	const shift = anchor === 'middle' ? 0 : anchor === 'end' ? -width / 2 : width / 2;
	const [x, y] = [(first('x') || 0) + shift, (first('y') || 0) - size * 0.35];
	const scale = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]));
	const at: Pt = [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
	const angle = (Math.atan2(t[1], t[0]) * 180) / Math.PI;
	if (!at.every(Number.isFinite) || !(scale > 0) || !Number.isFinite(angle)) return null;
	return { text, at, size: size * scale, angle: Number(angle.toFixed(2)) };
}

/**
 * Reads a user's symbol SVG as geometry (SYM-15): paths, lines, polylines, polygons, rects, circles
 * and ellipses with their transforms and whether they are filled or stroked, each subpath its own
 * shape, and text as plain characters. Everything else — scripts, event handlers, links, images,
 * fonts, styles — is not read, so cannot run or fetch.
 */
export function importSymbolSvg(
	text: string
):
	| { paths: CustomSymbolGraphic['paths']; box: CustomSymbolGraphic['box']; texts?: CustomSymbolText[] }
	| { error: string } {
	const body = text
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
		.replace(
			/<(script|style|foreignObject|metadata|title|desc|defs|clipPath|mask|pattern|symbol|marker)\b[\s\S]*?<\/\1\s*>/gi,
			''
		);
	const groups: Array<{ m: Matrix; fill?: string; stroke?: string }> = [];
	const paths: CustomSymbolGraphic['paths'] = [];
	const texts: CustomSymbolText[] = [];
	const points: Pt[] = [];
	for (const match of body.matchAll(
		/<(\/?)(g|svg|path|line|polyline|polygon|rect|circle|ellipse|text)\b([^>]*?)(\/?)>/gi
	)) {
		const [, closing, name, attrText, selfClosing] = match;
		const tag = name.toLowerCase();
		if (tag === 'g' || tag === 'svg') {
			if (closing) groups.pop();
			else if (!selfClosing) {
				const a = attributes(attrText);
				const parent = groups.at(-1);
				groups.push({
					m: multiply(parent?.m ?? IDENTITY, tag === 'g' ? parseTransform(a.transform) : IDENTITY),
					fill: a.fill ?? parent?.fill,
					stroke: a.stroke ?? parent?.stroke,
				});
			}
			continue;
		}
		if (closing) continue;
		const parent = groups.at(-1);
		if (tag === 'text') {
			if (selfClosing) continue;
			const start = (match.index ?? 0) + match[0].length;
			const end = body.slice(start).search(/<\/text\s*>/i);
			const t = svgText(attrText, body.slice(start, end < 0 ? undefined : start + end), parent?.m ?? IDENTITY);
			if (t) {
				texts.push(t);
				points.push(...textCorners(t));
			}
			continue;
		}
		const a = attributes(attrText);
		const segs = transformSegs(shapeSegs(tag, a), multiply(parent?.m ?? IDENTITY, parseTransform(a.transform)));
		if (segs.length < 2) continue;
		const fill = a.fill ?? parent?.fill;
		const stroke = a.stroke ?? parent?.stroke;
		const filled = fill === undefined ? tag !== 'line' && tag !== 'polyline' : fill !== 'none';
		const stroked = stroke !== undefined && stroke !== 'none';
		if (!filled && !stroked) continue;
		points.push(...segCoordinates(segs));
		// Each subpath is a shape of its own in the editor, so an arrow's heads can keep their size (SYM-14).
		for (const part of subpaths(segs, filled)) paths.push({ d: segsToD(part), fill: filled, stroke: stroked });
	}
	const [minX, minY, maxX, maxY] = bounds(points);
	if (!paths.length || !Number.isFinite(minX)) return { error: 'The SVG has no shapes this app can use.' };
	return {
		paths,
		box: [minX, minY, Math.max(maxX - minX, 1e-6), Math.max(maxY - minY, 1e-6)],
		...(texts.length && { texts }),
	};
}

/** On-curve and control points of path data, in order. */
export function pathCoordinates(d: string): Pt[] {
	return [...d.matchAll(/(-?[\d.]+(?:e[-+]?\d+)?) (-?[\d.]+(?:e[-+]?\d+)?)/gi)].map(m => [Number(m[1]), Number(m[2])]);
}

/** A text's corners, from its size: about half an em a character, as print measures it. */
export function textCorners(t: CustomSymbolText): Pt[] {
	const [w, h] = [t.size * 0.55 * Math.max(1, t.text.length), t.size];
	const r = (t.angle * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	return [
		[-w / 2, -h / 2],
		[w / 2, -h / 2],
		[w / 2, h / 2],
		[-w / 2, h / 2],
	].map(([x, y]) => [t.at[0] + c * x - s * y, t.at[1] + s * x + c * y]);
}

/** The points of a part (a shape or a text), for its stretch of the symbol and its bounds. */
export const partPoints = (part: CustomSymbolPath | CustomSymbolText): Pt[] =>
	'd' in part ? pathCoordinates(part.d) : textCorners(part);

/** Line symbols: the start–end axis, and a point's distance along it from start. */
function lineAxis(g: CustomSymbolGraphic) {
	const s0 = g.start ?? [g.box[0], g.box[1]];
	const s1 = g.end ?? [g.box[0] + g.box[2], g.box[1]];
	const length = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) || 1;
	const dir: Pt = [(s1[0] - s0[0]) / length, (s1[1] - s0[1]) / length];
	const along = ([x, y]: Pt) => (x - s0[0]) * dir[0] + (y - s0[1]) * dir[1];
	const across = ([x, y]: Pt) => -(x - s0[0]) * dir[1] + (y - s0[1]) * dir[0];
	return { start: s0, dir, length, along, across };
}

/**
 * The stretches of a line symbol's start–end axis that stretch with the symbol's length, as
 * distances from start in graphic units, in order (SYM-2, SYM-14). A dimensioned part — a shape, a
 * guide or a text — keeps the stretch of the axis it spans at its printed size; the rest of the axis
 * stretches. With nothing dimensioned the whole axis stretches; with it all dimensioned, nothing does.
 * Graphics made before dimensioned parts give their stretch range.
 */
export function stretchZones(g: CustomSymbolGraphic): Array<[number, number]> {
	const axis = lineAxis(g);
	const clip = (v: number) => Math.min(axis.length, Math.max(0, v));
	if (g.stretch) {
		const [a, b] = [clip(g.stretch[0] * axis.length), clip(g.stretch[1] * axis.length)];
		return [[Math.min(a, b), Math.max(a, b)]];
	}
	const fixed = [...g.paths, ...(g.texts ?? [])]
		.filter(p => p.dimensioned)
		.map(p => {
			const along = partPoints(p).map(axis.along);
			return [clip(Math.min(...along)), clip(Math.max(...along))] as Pt;
		})
		.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
		.sort((p, q) => p[0] - q[0]);
	if (!fixed.length) return [[0, axis.length]];
	const zones: Array<[number, number]> = [];
	let at = 0;
	for (const [a, b] of fixed) {
		if (a - at > 1e-9 * axis.length) zones.push([at, a]);
		at = Math.max(at, b);
	}
	if (axis.length - at > 1e-9 * axis.length) zones.push([at, axis.length]);
	return zones;
}

/**
 * Distance along the pattern's line, in mm, of a distance along the graphic's axis: the stretching
 * zones share what the line's length leaves after the rest keeps its printed size, each in
 * proportion to its own length. With no zone the graphic keeps its size, centered on the line.
 */
function alongMap(axisLength: number, k: number, length: number, zones: Array<[number, number]>) {
	if (!zones.length) {
		const offset = (length - axisLength * k) / 2;
		return (along: number) => offset + along * k;
	}
	const zoneLength = zones.reduce((sum, [a, b]) => sum + b - a, 0);
	const extra = Math.max(0, length - (axisLength - zoneLength) * k);
	const sized = zones.map(
		([a, b]) => [a, b, zoneLength > 1e-12 ? (extra * (b - a)) / zoneLength : extra / zones.length] as const
	);
	return (along: number) => {
		let [pos, out] = [0, 0];
		for (const [a, b, printed] of sized) {
			if (along <= a) return out + (along - pos) * k;
			out += (a - pos) * k;
			if (along <= b) return out + (b > a ? ((along - a) / (b - a)) * printed : 0);
			out += printed;
			pos = b;
		}
		return out + (along - pos) * k;
	};
}

/** A new graphic with starting anchors the user then moves in the editor (SYM-14). */
export function newCustomGraphic(
	id: string,
	name: string,
	type: CustomizableSymbolType,
	imported: { paths: CustomSymbolGraphic['paths']; box: CustomSymbolGraphic['box']; texts?: CustomSymbolText[] }
): CustomSymbolGraphic {
	const [x, y, w, h] = imported.box;
	const base = { id, name, type, ...imported };
	if (isLineType(type)) {
		return dimensionShortParts({
			...base,
			mmPerUnit: 20 / w,
			start: [x, y + h / 2],
			end: [x + w, y + h / 2],
		});
	}
	return {
		...base,
		mmPerUnit: (type === 'button' ? 15 : 8) / Math.max(w, h),
		anchor: [x + w / 2, y + h / 2],
		direction: type === 'notch' ? -90 : 0,
		...(type === 'button' && { radius: Math.max(w, h) / 2 }),
	};
}

/**
 * A line graphic's starting dimensions: with more than one shape, those spanning less than half of
 * the axis (an arrow's heads, a bar at an end) keep their printed size; so do texts.
 */
export function dimensionShortParts(g: CustomSymbolGraphic): CustomSymbolGraphic {
	const axis = lineAxis(g);
	const printed = g.paths.filter(p => !p.construction);
	const spans = (p: CustomSymbolPath | CustomSymbolText) => {
		const along = partPoints(p).map(axis.along);
		return Math.max(...along) - Math.min(...along);
	};
	return {
		...g,
		paths: g.paths.map(p =>
			printed.length > 1 && !p.construction && spans(p) < axis.length / 2 ? { ...p, dimensioned: true } : p
		),
		...(g.texts && { texts: g.texts.map(t => ({ ...t, dimensioned: true })) }),
	};
}

/**
 * A graphic ready for the editor (SYM-14): every subpath its own shape, a button's reference circle,
 * and a stretch range from before dimensioned parts turned into two dimensioned guides along the
 * axis, from start to the range and from it to end, which keep the same parts at size.
 */
export function editableGraphic(source: CustomSymbolGraphic): CustomSymbolGraphic {
	const g = structuredClone(source);
	g.paths = g.paths.flatMap(p => {
		const segs = normalizePath(p.d);
		return subpaths(segs, p.fill).map(part => ({ ...p, d: segsToD(part) }));
	});
	if (isLineType(g.type)) {
		const axis = lineAxis(g);
		g.start = axis.start;
		g.end = [axis.start[0] + axis.dir[0] * axis.length, axis.start[1] + axis.dir[1] * axis.length];
		if (g.stretch) {
			const zone = stretchZones(g)[0];
			// A range of no length opened there: keep a sliver to stretch.
			const sliver = 1e-6 * axis.length;
			if (zone[1] - zone[0] < 2 * sliver) {
				const middle = (zone[0] + zone[1]) / 2;
				zone.splice(0, 2, Math.max(0, middle - sliver), Math.min(axis.length, middle + sliver));
			}
			const at = (t: number): Pt => [axis.start[0] + axis.dir[0] * t, axis.start[1] + axis.dir[1] * t];
			const guide = (a: number, b: number): CustomSymbolPath => ({
				d: segsToD([
					['M', ...at(a)],
					['L', ...at(b)],
				]),
				fill: false,
				stroke: true,
				dimensioned: true,
				construction: true,
			});
			if (zone[0] > 1e-9) g.paths.push(guide(0, zone[0]));
			if (axis.length - zone[1] > 1e-9) g.paths.push(guide(zone[1], axis.length));
			delete g.stretch;
		}
	} else {
		g.anchor ??= [g.box[0] + g.box[2] / 2, g.box[1] + g.box[3] / 2];
		g.direction ??= 0;
		// The size it printed at on the default 15 mm button.
		if (g.type === 'button' && !g.radius) g.radius = 7.5 / g.mmPerUnit;
	}
	return g;
}

/** Maps a graphic point to the symbol on the pattern: mm, y down. */
export type GraphicMap = (p: Pt) => Pt;

/**
 * A point symbol's map: the anchor to `at`, the graphic's direction along `dir` (both y down), each
 * graphic unit mmPerUnit × scale mm. mirror flips it across the line through the anchor square to
 * its direction first (a notch's edge), so it points the other way.
 */
export function pointGraphicMap(g: CustomSymbolGraphic, at: Pt, dir: Pt, scale = 1, mirror = false): GraphicMap {
	const [ax, ay] = g.anchor ?? [g.box[0] + g.box[2] / 2, g.box[1] + g.box[3] / 2];
	const d = ((g.direction ?? 0) * Math.PI) / 180;
	const rot = Math.atan2(dir[1], dir[0]) - d;
	const [c, s] = [Math.cos(rot), Math.sin(rot)];
	const [ux, uy] = [Math.cos(d), Math.sin(d)];
	const k = g.mmPerUnit * scale;
	return ([x, y]) => {
		let [lx, ly] = [(x - ax) * k, (y - ay) * k];
		if (mirror) {
			const along = lx * ux + ly * uy;
			[lx, ly] = [lx - 2 * along * ux, ly - 2 * along * uy];
		}
		return [at[0] + c * lx - s * ly, at[1] + s * lx + c * ly];
	};
}

/**
 * A line symbol's map from start–end onto p1–p2 (y down): across the axis it keeps its printed size;
 * along it, the dimensioned parts keep theirs and the zones between stretch (SYM-2, stretchZones).
 * mirror flips it across the line.
 */
export function lineGraphicMap(g: CustomSymbolGraphic, p1: Pt, p2: Pt, mirror = false): GraphicMap {
	const axis = lineAxis(g);
	const wl = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1e-9;
	const a: Pt = [(p2[0] - p1[0]) / wl, (p2[1] - p1[1]) / wl];
	const k = g.mmPerUnit;
	const S = alongMap(axis.length, k, wl, stretchZones(g));
	const sign = mirror ? -1 : 1;
	return p => {
		const along = S(axis.along(p));
		const across = axis.across(p) * k * sign;
		return [p1[0] + a[0] * along - a[1] * across, p1[1] + a[1] * along + a[0] * across];
	};
}

/** Path data mapped onto the pattern. */
export function mapPath(d: string, map: GraphicMap): string {
	return d.replace(/(-?[\d.]+(?:e[-+]?\d+)?) (-?[\d.]+(?:e[-+]?\d+)?)/gi, (_, x, y) =>
		map([Number(x), Number(y)])
			.map(fmt)
			.join(' ')
	);
}

const numberList = (text: string | undefined): number[] => (text ? text.trim().split(/\s+/).map(Number) : []);

/** Path data grown by `t` mm along its rates (SYM-14), then mapped onto the pattern; `onPoint` sees each mapped point. */
function mapGrownPath(
	d: string,
	rates: string | undefined,
	t: number,
	map: GraphicMap,
	onPoint: (p: Pt) => void
): string {
	const r = numberList(rates);
	let i = 0;
	return d.replace(/(-?[\d.]+(?:e[-+]?\d+)?) (-?[\d.]+(?:e[-+]?\d+)?)/gi, (_, x, y) => {
		const p = map([Number(x) + t * (r[i] ?? 0), Number(y) + t * (r[i + 1] ?? 0)]);
		i += 2;
		onPoint(p);
		return p.map(fmt).join(' ');
	});
}

const round3 = (v: number) => Number(v.toFixed(3));
const toDegrees = (r: number) => (r * 180) / Math.PI;

/** An angle (degrees, y down) turned so the text reads left to right or bottom to top, never upside down. */
function readable(angle: number): number {
	const r = (angle * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	const turned = c < -1e-9 || (Math.abs(c) <= 1e-9 && s > 0) ? angle + 180 : angle;
	return ((((turned + 180) % 360) + 360) % 360) - 180;
}

/** Where a symbol with a custom graphic sits: along p1–p2 for line symbols, at a point for point symbols (mm, y down). */
export type CustomPlacement =
	| { p1: Pt; p2: Pt; mirror?: boolean }
	| {
			at: Pt;
			dir: Pt;
			/** Buttons: the diameter in mm, which parts not dimensioned scale to. */
			diameter?: number;
			/** Flipped across the line square to its direction: a notch drawn on the piece side, pointing out. */
			mirror?: boolean;
	  };

const grow = (p: Pt, rate: Pt | undefined, t: number): Pt => (rate ? [p[0] + t * rate[0], p[1] + t * rate[1]] : p);
const dashIn = (dash: string | undefined, k: number) =>
	dash
		? numberList(dash)
				.map(v => fmt(v * k))
				.join(' ')
		: undefined;

/** Corners of the bounds of points, for a symbol's extent. */
function boxCorners(points: readonly Pt[]): Pt[] {
	const [minX, minY, maxX, maxY] = bounds(points);
	return Number.isFinite(minX)
		? [
				[minX, minY],
				[maxX, minY],
				[minX, maxY],
				[maxX, maxY],
			]
		: [];
}

/**
 * A graphic solved from its design (SYM-14): each coordinate moves along its rate by how much the
 * symbol is longer than drawn (line symbols) or how much bigger the button's radius is than the
 * reference circle's, as the solver worked it out from the dimensions and constraints; then it is
 * placed like any graphic. Texts keep their size, except a button's texts not dimensioned, which
 * scale with it.
 */
function drawSolvedGraphic(
	g: CustomSymbolGraphic,
	place: CustomPlacement,
	label?: { text: string; size: number }
): SymbolGraphic {
	const out: SymbolGraphic = { paths: [], texts: [], extent: [] };
	const k = g.mmPerUnit;
	let t = 0;
	let map: GraphicMap;
	let turn: (angle: number) => number;
	let textSize: (text: CustomSymbolText) => number;
	if ('p1' in place) {
		const axis = lineAxis(g);
		const length = Math.hypot(place.p2[0] - place.p1[0], place.p2[1] - place.p1[1]) || 1e-9;
		const a: Pt = [(place.p2[0] - place.p1[0]) / length, (place.p2[1] - place.p1[1]) / length];
		const sign = place.mirror ? -1 : 1;
		t = length - axis.length * k;
		map = p => {
			const along = axis.along(p) * k;
			const across = axis.across(p) * k * sign;
			return [place.p1[0] + a[0] * along - a[1] * across, place.p1[1] + a[1] * along + a[0] * across];
		};
		const fromAxis = toDegrees(Math.atan2(axis.dir[1], axis.dir[0]));
		const onPattern = toDegrees(Math.atan2(a[1], a[0]));
		turn = angle => onPattern + sign * (angle - fromAxis);
		textSize = text => text.size * k;
		if (label && g.label) {
			const [x, y] = map(grow(g.label.at, g.label.rate, t));
			out.texts.push({
				x: round3(x),
				y: round3(y),
				angle: round3(readable(onPattern + sign * g.label.angle)),
				text: label.text,
				size: label.size,
			});
			out.extent.push([x, y]);
		}
	} else {
		const radius = (g.radius ?? 0) * k;
		t = radius && place.diameter ? place.diameter / 2 - radius : 0;
		const scale = radius ? (radius + t) / radius : 1;
		map = pointGraphicMap(g, place.at, place.dir, 1, place.mirror);
		const rot = toDegrees(Math.atan2(place.dir[1], place.dir[0])) - (g.direction ?? 0);
		const edge = (g.direction ?? 0) + 90;
		turn = angle => (place.mirror ? 2 * edge - angle : angle) + rot;
		textSize = text => text.size * k * (text.dimensioned ? 1 : scale);
	}
	for (const p of g.paths) {
		if (p.construction) continue;
		const reached: Pt[] = [];
		const d = mapGrownPath(p.d, p.rates, t, map, q => reached.push(q));
		if (p.fill) out.paths.push({ d, fill: true });
		if (p.stroke) out.paths.push({ d, ...(p.dash && { dash: dashIn(p.dash, k) }) });
		out.extent.push(...boxCorners(reached));
	}
	for (const text of g.texts ?? []) {
		const at = grow(text.at, text.rate, t);
		const [x, y] = map(at);
		out.texts.push({
			x: round3(x),
			y: round3(y),
			angle: round3(readable(turn(text.angle))),
			text: text.text,
			size: round3(textSize(text)),
		});
		out.extent.push(...textCorners({ ...text, at }).map(map));
	}
	return out;
}

/**
 * A symbol drawn with a user graphic (SYM-13, SYM-14): its shapes and texts mapped onto the
 * pattern, guides left out. On a line symbol the dimensioned parts keep their printed size and the
 * rest stretches along the line; on a button with a reference circle, the parts not dimensioned
 * scale with the button's diameter and dimensioned parts keep their size where the scaling puts
 * their middle. Texts keep their size and always read upright.
 */
export function drawCustomGraphic(
	g: CustomSymbolGraphic,
	place: CustomPlacement,
	label?: { text: string; size: number }
): SymbolGraphic {
	if (g.solved) return drawSolvedGraphic(g, place, label);
	const out: SymbolGraphic = { paths: [], texts: [], extent: [] };
	const k = g.mmPerUnit;
	let mapFor: (points: Pt[], dimensioned: boolean) => GraphicMap;
	let turn: (angle: number) => number;
	let sizeOf: (dimensioned: boolean) => number;
	if ('p1' in place) {
		const map = lineGraphicMap(g, place.p1, place.p2, place.mirror);
		const axis = lineAxis(g);
		const fromAxis = toDegrees(Math.atan2(axis.dir[1], axis.dir[0]));
		const onPattern = toDegrees(Math.atan2(place.p2[1] - place.p1[1], place.p2[0] - place.p1[0]));
		const sign = place.mirror ? -1 : 1;
		mapFor = () => map;
		turn = angle => onPattern + sign * (angle - fromAxis);
		sizeOf = () => k;
		if (label && g.label) {
			// The label reads along the line, turned by its angle from the axis.
			const [x, y] = map(g.label.at);
			out.texts.push({
				x: round3(x),
				y: round3(y),
				angle: round3(readable(onPattern + sign * g.label.angle)),
				text: label.text,
				size: label.size,
			});
			out.extent.push([x, y]);
		}
	} else {
		const { at, dir, mirror } = place;
		const scale = g.radius && place.diameter ? place.diameter / 2 / (g.radius * k) : 1;
		const scaled = pointGraphicMap(g, at, dir, scale, mirror);
		const kept = scale === 1 ? scaled : pointGraphicMap(g, at, dir, 1, mirror);
		mapFor = (points, dimensioned) => {
			if (!dimensioned || scale === 1) return scaled;
			const [minX, minY, maxX, maxY] = bounds(points);
			const middle: Pt = [(minX + maxX) / 2, (minY + maxY) / 2];
			const [to, from] = [scaled(middle), kept(middle)];
			return p => {
				const [x, y] = kept(p);
				return [x + to[0] - from[0], y + to[1] - from[1]];
			};
		};
		const rot = toDegrees(Math.atan2(dir[1], dir[0])) - (g.direction ?? 0);
		const edge = (g.direction ?? 0) + 90;
		turn = angle => (mirror ? 2 * edge - angle : angle) + rot;
		sizeOf = dimensioned => k * (dimensioned ? 1 : scale);
	}
	for (const p of g.paths) {
		if (p.construction) continue;
		const points = pathCoordinates(p.d);
		const map = mapFor(points, !!p.dimensioned);
		const d = mapPath(p.d, map);
		if (p.fill) out.paths.push({ d, fill: true });
		if (p.stroke) out.paths.push({ d, ...(p.dash && { dash: dashIn(p.dash, k) }) });
		const [minX, minY, maxX, maxY] = bounds(points);
		if (Number.isFinite(minX)) {
			for (const corner of [
				[minX, minY],
				[maxX, minY],
				[minX, maxY],
				[maxX, maxY],
			] as Pt[]) {
				out.extent.push(map(corner));
			}
		}
	}
	for (const t of g.texts ?? []) {
		const corners = textCorners(t);
		const map = mapFor(corners, !!t.dimensioned);
		const [x, y] = map(t.at);
		out.texts.push({
			x: round3(x),
			y: round3(y),
			angle: round3(readable(turn(t.angle))),
			text: t.text,
			size: round3(t.size * sizeOf(!!t.dimensioned)),
		});
		out.extent.push(...corners.map(map));
	}
	return out;
}

// --- Storage: the project keeps the graphics it uses; the user's library is in localStorage (SYM-13). ---

const SAFE_PATH = /^[MLCZ\d\s.eE+-]*$/;
const SAFE_NUMBERS = /^[\d\s.eE+-]*$/;
const pt = (v: unknown): v is Pt =>
	Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n));

/** Validates an untrusted graphic (a file or storage); path data must be the normalized commands only. */
export function readCustomGraphic(raw: unknown): CustomSymbolGraphic | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	if (typeof r.id !== 'string' || !CUSTOMIZABLE_TYPES.includes(r.type as CustomizableSymbolType)) return null;
	if (!Array.isArray(r.paths) || !Array.isArray(r.box) || r.box.length !== 4 || !r.box.every(Number.isFinite))
		return null;
	const paths = r.paths.filter(
		(p): p is CustomSymbolGraphic['paths'][number] =>
			!!p &&
			typeof p.d === 'string' &&
			SAFE_PATH.test(p.d) &&
			typeof p.fill === 'boolean' &&
			typeof p.stroke === 'boolean'
	);
	// A path's rates are one number for each of its coordinates; a dash, a few positive lengths.
	const rates = (p: CustomSymbolPath) =>
		typeof p.rates === 'string' &&
		SAFE_NUMBERS.test(p.rates) &&
		numberList(p.rates).every(Number.isFinite) &&
		numberList(p.rates).length === pathCoordinates(p.d).length * 2;
	const dash = (v: unknown): v is string => {
		if (typeof v !== 'string' || !SAFE_NUMBERS.test(v)) return false;
		const parts = numberList(v);
		return (
			parts.length > 0 && parts.length <= 8 && parts.every(n => Number.isFinite(n) && n >= 0) && parts.some(n => n > 0)
		);
	};
	if (!paths.length || !(typeof r.mmPerUnit === 'number' && r.mmPerUnit > 0)) return null;
	const label = r.label as Record<string, unknown> | undefined;
	const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
	// The editable drawing is checked on its own: a bad one is dropped, and the graphic still draws.
	const design = r.design === undefined ? null : readSymbolDesign(r.design, r.type as CustomizableSymbolType);
	const texts = (Array.isArray(r.texts) ? r.texts : []).flatMap(
		(t: Record<string, unknown> | null): CustomSymbolText[] => {
			if (!t || typeof t.text !== 'string' || !pt(t.at) || !finite(t.size) || !(t.size > 0) || !finite(t.angle))
				return [];
			const text = cleanText(t.text);
			return text
				? [
						{
							text,
							at: t.at,
							size: t.size,
							angle: t.angle,
							...(t.dimensioned === true && { dimensioned: true }),
							...(pt(t.rate) && { rate: t.rate }),
						},
					]
				: [];
		}
	);
	return {
		id: r.id,
		name: typeof r.name === 'string' ? r.name : 'Custom',
		type: r.type as CustomizableSymbolType,
		paths: paths.map(p => ({
			d: p.d,
			fill: p.fill,
			stroke: p.stroke,
			...(p.dimensioned === true && { dimensioned: true }),
			...(p.construction === true && { construction: true }),
			...(dash(p.dash) && { dash: p.dash }),
			...(rates(p) && { rates: p.rates }),
		})),
		...(texts.length && { texts }),
		box: (r.box as number[]).map(Number) as CustomSymbolGraphic['box'],
		mmPerUnit: r.mmPerUnit,
		...(pt(r.anchor) && { anchor: r.anchor }),
		...(typeof r.direction === 'number' && { direction: r.direction }),
		...(finite(r.radius) && r.radius > 0 && { radius: r.radius }),
		...(pt(r.start) && { start: r.start }),
		...(pt(r.end) && { end: r.end }),
		...(pt(r.stretch) && { stretch: r.stretch }),
		...(label &&
			pt(label.at) &&
			finite(label.angle) && {
				label: {
					at: label.at,
					angle: label.angle,
					...(pt(label.rate) && { rate: label.rate }),
					...(typeof label.text === 'string' && cleanText(label.text) && { text: cleanText(label.text) }),
				},
			}),
		...(r.solved === true && { solved: true }),
		...(r.pieceSide === true && r.type === 'notch' && { pieceSide: true }),
		...(design && { design }),
	};
}

export function readCustomSymbols(raw: unknown): Partial<Record<CustomizableSymbolType, CustomSymbolGraphic>> {
	const out: Partial<Record<CustomizableSymbolType, CustomSymbolGraphic>> = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [type, value] of Object.entries(raw)) {
		const g = readCustomGraphic(value);
		if (g && g.type === type) out[g.type] = g;
	}
	return out;
}

const LIBRARY_KEY = 'sketcher.symbolLibrary';

export function loadSymbolLibrary(): CustomSymbolGraphic[] {
	try {
		const raw = JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? '[]');
		return Array.isArray(raw) ? raw.map(readCustomGraphic).filter((g): g is CustomSymbolGraphic => g !== null) : [];
	} catch {
		return [];
	}
}

export function saveSymbolLibrary(library: readonly CustomSymbolGraphic[]): boolean {
	try {
		localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
		return true;
	} catch {
		return false;
	}
}
