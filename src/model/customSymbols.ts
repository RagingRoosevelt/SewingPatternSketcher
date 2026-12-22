import type { LineSymbolType, PointSymbolType } from './symbols';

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

/**
 * A user graphic for a symbol type (SYM-13, SYM-14). Paths are normalized to absolute M, L, C and
 * Z commands in the graphic's own units, y down; nothing else of the supplied SVG is kept (SYM-15).
 */
export interface CustomSymbolGraphic {
	id: string;
	name: string;
	type: CustomizableSymbolType;
	paths: Array<{ d: string; fill: boolean; stroke: boolean }>;
	/** The graphic's bounds: x, y, width, height. */
	box: [number, number, number, number];
	/** Printed size in mm of one graphic unit. */
	mmPerUnit: number;
	/** Point symbols: where the symbol sits, and the way it points (degrees, y down). For notches, out of the piece. */
	anchor?: Pt;
	direction?: number;
	/** Line symbols: the two end anchors, and the stretching part as fractions from start to end (SYM-2). */
	start?: Pt;
	end?: Pt;
	stretch?: [number, number];
	/** Where the label goes, and the way it reads (degrees, y down). */
	label?: { at: Pt; angle: number };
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
const segsToD = (segs: Seg[]) =>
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
	// Inline style fill and stroke count like attributes; nothing else of a style is read.
	for (const m of (out.style ?? '').matchAll(/(fill|stroke)\s*:\s*([^;]+)/g)) out[m[1]] = m[2].trim();
	return out;
};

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

/**
 * Reads a user's symbol SVG as geometry (SYM-15): paths, lines, polylines, polygons, rects, circles
 * and ellipses with their transforms and whether they are filled or stroked. Everything else —
 * scripts, event handlers, links, images, fonts, styles, text — is not read, so cannot run or fetch.
 */
export function importSymbolSvg(
	text: string
): { paths: CustomSymbolGraphic['paths']; box: CustomSymbolGraphic['box'] } | { error: string } {
	const body = text
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
		.replace(
			/<(script|style|foreignObject|metadata|title|desc|defs|clipPath|mask|pattern|symbol|marker)\b[\s\S]*?<\/\1\s*>/gi,
			''
		);
	const groups: Array<{ m: Matrix; fill?: string; stroke?: string }> = [];
	const paths: CustomSymbolGraphic['paths'] = [];
	let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [, closing, name, attrText, selfClosing] of body.matchAll(
		/<(\/?)(g|svg|path|line|polyline|polygon|rect|circle|ellipse)\b([^>]*?)(\/?)>/gi
	)) {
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
		const a = attributes(attrText);
		const parent = groups.at(-1);
		const segs = transformSegs(shapeSegs(tag, a), multiply(parent?.m ?? IDENTITY, parseTransform(a.transform)));
		if (segs.length < 2) continue;
		const fill = a.fill ?? parent?.fill;
		const stroke = a.stroke ?? parent?.stroke;
		const filled = fill === undefined ? tag !== 'line' && tag !== 'polyline' : fill !== 'none';
		const stroked = stroke !== undefined && stroke !== 'none';
		if (!filled && !stroked) continue;
		for (const s of segs) {
			for (let k = 1; k + 1 < s.length; k += 2) {
				const [px, py] = [s[k] as number, s[k + 1] as number];
				minX = Math.min(minX, px);
				minY = Math.min(minY, py);
				maxX = Math.max(maxX, px);
				maxY = Math.max(maxY, py);
			}
		}
		paths.push({ d: segsToD(segs), fill: filled, stroke: stroked });
	}
	if (!paths.length || !Number.isFinite(minX)) return { error: 'The SVG has no shapes this app can use.' };
	return { paths, box: [minX, minY, Math.max(maxX - minX, 1e-6), Math.max(maxY - minY, 1e-6)] };
}

/** A new graphic with starting anchors the user then moves in the editor (SYM-14). */
export function newCustomGraphic(
	id: string,
	name: string,
	type: CustomizableSymbolType,
	imported: { paths: CustomSymbolGraphic['paths']; box: CustomSymbolGraphic['box'] }
): CustomSymbolGraphic {
	const [x, y, w, h] = imported.box;
	const base = { id, name, type, ...imported };
	if (isLineType(type)) {
		// The ends keep their size; the middle half stretches to the symbol's length.
		return { ...base, mmPerUnit: 20 / w, start: [x, y + h / 2], end: [x + w, y + h / 2], stretch: [0.25, 0.75] };
	}
	return {
		...base,
		mmPerUnit: (type === 'button' ? 15 : 8) / Math.max(w, h),
		anchor: [x + w / 2, y + h / 2],
		direction: type === 'notch' ? -90 : 0,
	};
}

/** Maps a graphic point to the symbol on the pattern: mm, y down. */
export type GraphicMap = (p: Pt) => Pt;

/** A point symbol's map: the anchor to `at`, the graphic's direction along `dir` (both y down). */
export function pointGraphicMap(g: CustomSymbolGraphic, at: Pt, dir: Pt): GraphicMap {
	const [ax, ay] = g.anchor ?? [g.box[0] + g.box[2] / 2, g.box[1] + g.box[3] / 2];
	const rot = Math.atan2(dir[1], dir[0]) - ((g.direction ?? 0) * Math.PI) / 180;
	const [c, s] = [Math.cos(rot), Math.sin(rot)];
	const k = g.mmPerUnit;
	return ([x, y]) => {
		const [lx, ly] = [(x - ax) * k, (y - ay) * k];
		return [at[0] + c * lx - s * ly, at[1] + s * lx + c * ly];
	};
}

/**
 * A line symbol's map from start–end onto p1–p2 (y down): the parts before and after the stretch
 * keep their printed size, the part between them stretches (SYM-2). mirror flips it across the line.
 */
export function lineGraphicMap(g: CustomSymbolGraphic, p1: Pt, p2: Pt, mirror = false): GraphicMap {
	const [s0, s1] = [g.start ?? [g.box[0], g.box[1]], g.end ?? [g.box[0] + g.box[2], g.box[1]]];
	const gl = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) || 1;
	const ga: Pt = [(s1[0] - s0[0]) / gl, (s1[1] - s0[1]) / gl];
	const wl = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1e-9;
	const a: Pt = [(p2[0] - p1[0]) / wl, (p2[1] - p1[1]) / wl];
	const k = g.mmPerUnit;
	const [f0, f1] = g.stretch ?? [0.25, 0.75];
	const [e0, e1] = [f0 * gl, f1 * gl];
	const middle = Math.max(0, wl - (e0 + gl - e1) * k);
	const sign = mirror ? -1 : 1;
	return ([x, y]) => {
		const [dx, dy] = [x - s0[0], y - s0[1]];
		const along = dx * ga[0] + dy * ga[1];
		const across = (-dx * ga[1] + dy * ga[0]) * k * sign;
		const S =
			along <= e0
				? along * k
				: along >= e1
					? e0 * k + middle + (along - e1) * k
					: e0 * k + ((along - e0) / Math.max(e1 - e0, 1e-9)) * middle;
		return [p1[0] + a[0] * S - a[1] * across, p1[1] + a[1] * S + a[0] * across];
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

// --- Storage: the project keeps the graphics it uses; the user's library is in localStorage (SYM-13). ---

const SAFE_PATH = /^[MLCZ\d\s.eE+-]*$/;
const pt = (v: unknown): v is Pt =>
	Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n));

/** Validates an untrusted graphic (a file or storage); path data must be the normalized commands only. */
export function readCustomGraphic(raw: unknown): CustomSymbolGraphic | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	if (typeof r.id !== 'string' || !CUSTOMIZABLE_TYPES.includes(r.type as CustomizableSymbolType)) return null;
	if (!Array.isArray(r.paths) || !Array.isArray(r.box) || r.box.length !== 4) return null;
	const paths = r.paths.filter(
		(p): p is CustomSymbolGraphic['paths'][number] =>
			!!p &&
			typeof p.d === 'string' &&
			SAFE_PATH.test(p.d) &&
			typeof p.fill === 'boolean' &&
			typeof p.stroke === 'boolean'
	);
	if (!paths.length || !(typeof r.mmPerUnit === 'number' && r.mmPerUnit > 0)) return null;
	const label = r.label as Record<string, unknown> | undefined;
	return {
		id: r.id,
		name: typeof r.name === 'string' ? r.name : 'Custom',
		type: r.type as CustomizableSymbolType,
		paths: paths.map(({ d, fill, stroke }) => ({ d, fill, stroke })),
		box: (r.box as number[]).map(Number) as CustomSymbolGraphic['box'],
		mmPerUnit: r.mmPerUnit,
		...(pt(r.anchor) && { anchor: r.anchor }),
		...(typeof r.direction === 'number' && { direction: r.direction }),
		...(pt(r.start) && { start: r.start }),
		...(pt(r.end) && { end: r.end }),
		...(pt(r.stretch) && { stretch: r.stretch }),
		...(label && pt(label.at) && typeof label.angle === 'number' && { label: { at: label.at, angle: label.angle } }),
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
