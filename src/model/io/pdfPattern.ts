/**
 * Prototype: finds pattern pieces on a PDF page read by pdfVectors.
 * A piece is a large closed outline. Each size layer draws its own outline of the piece; the
 * outlines of one piece nest, so they are matched by containment. Markings and text are given to
 * the piece whose outline contains them.
 */
import type { PathSegment, VectorPage, VectorPath, VectorText } from './pdfVectors';

interface Pt {
	x: number;
	y: number;
}

export interface PdfPieceOutline {
	/** The size layer the outline is drawn on; another layer draws it on every size. */
	layer: string;
	/** Set when the size was taken from the line style, not the layer it sat on. */
	fromLayer?: string;
	/** Stroked paths chained into one loop, in drawing order. */
	paths: VectorPath[];
	polygon: Pt[];
	area: number;
}

export interface PdfPiece {
	name: string;
	/** The text block that names the piece, if found. */
	label?: string;
	/** One outline per layer that draws one; size layers first, largest first. */
	outlines: PdfPieceOutline[];
	/** Other stroked paths inside the piece (notches, buttons, darts, grainlines), by layer. */
	markings: VectorPath[];
	texts: VectorText[];
	/** Quarter turns clockwise, as seen, to give the piece as it comes in: a PDF may draw it on its side. */
	turns?: number;
}

/** A sheet point (y down) turned clockwise, as seen, by quarter turns about a centre. */
export function turnPoint(p: Pt, center: Pt, turns: number): Pt {
	let [dx, dy] = [p.x - center.x, p.y - center.y];
	for (let i = 0; i < ((turns % 4) + 4) % 4; i++) [dx, dy] = [-dy, dx];
	return { x: center.x + dx, y: center.y + dy };
}

export interface PdfPatternOptions {
	/** Layers that each draw one size. Others are drawn on every size. */
	sizeLayers: string[];
	/** Endpoints closer than this (mm) join when chaining paths into loops. */
	joinTolerance?: number;
	/** Loops smaller than this (mm²) are markings, not pieces. */
	minPieceArea?: number;
	/**
	 * Each size's line style (see lineStyle) as the sheet's size legend gives it (pdfSizeLegend), by
	 * size layer: a size whose style the sheet's other lines share keeps its outlines on their own
	 * layer, so in a piece the other sizes draw, the outline in that style is that size's.
	 */
	sizeStyles?: ReadonlyMap<string, string>;
}

/** A size's name: XS, S, M, L, XL, 2XL, XXL, or 1-3 digit numbers, maybe after "size". */
export const SIZE_NAME = /^(size\s*)?(\d?X{0,3}[SML]|\d{1,3})$/i;

/** Layer names that look like sizes (see SIZE_NAME). */
export function guessSizeLayers(layers: string[]): string[] {
	return layers.filter(l => SIZE_NAME.test(l.trim()));
}

/** A line's style as a size legend tells sizes apart: its width and dash pattern. */
export const lineStyle = (p: VectorPath): string => `${p.width.toFixed(2)}|${p.dash.map(d => d.toFixed(1)).join(',')}`;

const flatten = (segments: PathSegment[], steps = 8): Pt[][] => {
	const subs: Pt[][] = [];
	let cur: Pt[] = [];
	for (const s of segments) {
		if (s.kind === 'M') {
			if (cur.length > 1) subs.push(cur);
			cur = [{ x: s.x, y: s.y }];
		} else if (s.kind === 'L') cur.push({ x: s.x, y: s.y });
		else if (s.kind === 'C') {
			const p0 = cur[cur.length - 1] ?? { x: s.x1, y: s.y1 };
			for (let i = 1; i <= steps; i++) {
				const t = i / steps;
				const u = 1 - t;
				cur.push({
					x: u * u * u * p0.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
					y: u * u * u * p0.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y,
				});
			}
		} else if (cur.length) cur.push({ ...cur[0] });
	}
	if (cur.length > 1) subs.push(cur);
	return subs;
};

/** Positive when the polygon turns the way from +x to +y, negative the other way. */
const signedArea = (poly: Pt[]) => {
	let a = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
	return a / 2;
};
const area = (poly: Pt[]) => Math.abs(signedArea(poly));

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i];
		const b = poly[j];
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const polylineLength = (pts: Pt[]) => pts.reduce((sum, p, i) => (i ? sum + dist(pts[i - 1], p) : 0), 0);

/** A path as polylines, one per subpath, its curves as short chords. */
export const pathPolylines = (p: VectorPath): Pt[][] => flatten(p.segments);

/** How long a path is drawn, in mm. */
export const pathLength = (p: VectorPath): number =>
	flatten(p.segments).reduce((sum, sub) => sum + polylineLength(sub), 0);

/** The longest of some paths: the one that shows a line's style (not a short corner piece). */
export const longestPath = (paths: VectorPath[]): VectorPath =>
	paths.map(p => ({ p, len: pathLength(p) })).reduce((a, b) => (b.len > a.len ? b : a)).p;

interface TextLine {
	run: VectorText;
	/** Along the baseline and across it (down the page for upright text), at the line's start. */
	u: number;
	v: number;
	text: string;
	/** Where the line ends along the baseline. */
	end: number;
	runs: VectorText[];
}

/** Text runs on one baseline joined into lines, ordered along it (see assembleText). */
function joinRuns(runs: VectorText[]): TextLine[] {
	interface Run {
		run: VectorText;
		u: number;
		v: number;
	}
	const placed: Run[] = runs.map(run => {
		const c = Math.cos(run.angle);
		const s = Math.sin(run.angle);
		// u along the baseline, v across it (down the page for upright text).
		return { run, u: run.x * c + run.y * s, v: -run.x * s + run.y * c };
	});
	// Cluster runs onto baselines first, then read each baseline left to right.
	const baselines: Run[][] = [];
	for (const r of [...placed].sort((a, b) => a.v - b.v)) {
		const b = baselines.find(
			l =>
				Math.abs(l[0].run.angle - r.run.angle) < 0.01 &&
				Math.abs(l[0].run.size - r.run.size) < 0.05 * r.run.size &&
				Math.abs(l[l.length - 1].v - r.v) < r.run.size * 0.3
		);
		if (b) b.push(r);
		else baselines.push([r]);
	}
	const lines: TextLine[] = [];
	for (const b of baselines) {
		let line: TextLine | null = null;
		for (const r of b.sort((x, y) => x.u - y.u)) {
			const gap = line ? r.u - line.end : Number.POSITIVE_INFINITY;
			if (line && gap < r.run.size * 1.5) {
				line.text += (gap > r.run.size * 0.2 && !line.text.endsWith(' ') ? ' ' : '') + r.run.text;
				line.end = Math.max(line.end, r.u + r.run.width);
				line.runs.push(r.run);
			} else {
				line = { ...r, text: r.run.text, end: r.u + r.run.width, runs: [r.run] };
				lines.push(line);
			}
		}
	}
	return lines;
}

/** A line's layer: the one most of its letters are on, so a stray letter does not move it. */
const lineLayer = (l: TextLine) => {
	const chars = new Map<string, number>();
	for (const r of l.runs) chars.set(r.layer, (chars.get(r.layer) ?? 0) + r.text.length);
	return [...chars].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
};

/** Text runs joined into lines (see assembleText), each as wide as it runs along its baseline. */
export const assembleLines = (runs: VectorText[]): VectorText[] =>
	joinRuns(runs).map(l => ({ ...l.run, layer: lineLayer(l), text: l.text.trim(), width: l.end - l.u, runs: l.runs }));

/**
 * Rebuilds text blocks from runs: runs on one baseline join into a line, ordered along it; lines
 * a line-height apart with the same size and direction join into a block.
 * Layers are ignored: authoring slips put stray letters of a label on a size layer.
 */
export function assembleText(runs: VectorText[]): VectorText[] {
	const blocks: { first: TextLine; layer: string; lastV: number; text: string; runs: VectorText[] }[] = [];
	for (const l of joinRuns(runs).sort((a, b) => a.v - b.v)) {
		const layer = lineLayer(l);
		// Lines join into a block only on one layer: size labels stacked by a mark are separate.
		const block = blocks.find(
			b =>
				b.layer === layer &&
				Math.abs(b.first.run.angle - l.run.angle) < 0.01 &&
				// A label may set the piece name larger than the title around it.
				Math.max(b.first.run.size, l.run.size) / Math.min(b.first.run.size, l.run.size) < 1.5 &&
				l.v - b.lastV > 0 &&
				// Leading up to twice the font size: some labels are set at 1.9.
				l.v - b.lastV < Math.max(b.first.run.size, l.run.size) * 2.1 &&
				Math.abs(l.u - b.first.u) < l.run.size * 12
		);
		if (block) {
			block.text += `\n${l.text.trim()}`;
			block.lastV = l.v;
			block.runs.push(...l.runs);
		} else blocks.push({ first: l, layer, lastV: l.v, text: l.text.trim(), runs: [...l.runs] });
	}
	return blocks.map(b => ({ ...b.first.run, layer: b.layer, text: b.text, runs: b.runs }));
}

/** The unit direction from a to b, or null where they coincide. */
const direction = (a: Pt, b: Pt): Pt | null => {
	const d = dist(a, b);
	return d > 1e-9 ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d } : null;
};
/** The direction a run of points arrives at its last point. */
const arriving = (pts: Pt[]): Pt | null => {
	for (let i = pts.length - 2; i >= 0; i--) {
		const d = direction(pts[i], pts[pts.length - 1]);
		if (d) return d;
	}
	return null;
};
/** The direction a run of points leaves its first point. */
const leaving = (pts: Pt[]): Pt | null => {
	for (let i = 1; i < pts.length; i++) {
		const d = direction(pts[0], pts[i]);
		if (d) return d;
	}
	return null;
};

/** How one path's end reaches the next path (see meets). */
type Meeting = 'joined' | 'near' | 'bridged';

/**
 * How a line arriving at `end` continues into one leaving `start`, for lines as wide as each other
 * beyond 'joined': 'joined' when they meet; 'near' when they all but meet, within twice the
 * tolerance (a dart's cap ending just short of the side seam); 'bridged' across a gap no longer
 * than the dash pattern's longest dash, or four times the tolerance, that carries straight on from
 * one line and does not turn back from the other (a gap may fall where a dart's cap meets the side
 * seam). Some pattern makers export a dashed outline as separate paths broken at its gaps (a
 * dash-dot size line split into dashes, dots and corners), and a solid line may be broken too.
 */
function meets(
	end: Pt,
	arrive: Pt | null,
	from: VectorPath,
	start: Pt,
	leave: Pt | null,
	to: VectorPath,
	tol: number
): Meeting | null {
	const gap = dist(end, start);
	if (gap <= tol) return 'joined';
	if (Math.abs(from.width - to.width) > 0.01) return null;
	if (gap <= 2 * tol) return 'near';
	if (gap > Math.max(bridgeable(from, tol), bridgeable(to, tol)) || !arrive || !leave) return null;
	const across = direction(end, start)!;
	const [a, b] = [across.x * arrive.x + across.y * arrive.y, across.x * leave.x + across.y * leave.y];
	return Math.max(a, b) > 0.95 && Math.min(a, b) > 0.5 ? 'bridged' : null;
}

/** The longest gap a path's line can be bridged across (see meets). */
const bridgeable = (p: VectorPath, tol: number) => Math.max(Math.max(0, ...p.dash) * 1.25 + tol, 4 * tol);

/** The farthest apart two path ends can be and still meet (see meets). */
const reach = (paths: VectorPath[], tol: number) => paths.reduce((r, p) => Math.max(r, bridgeable(p, tol)), 4 * tol);

/** A straight line across a gap, so a near or bridged outline is drawn closed. */
const bridgePath = (like: VectorPath, a: Pt, b: Pt): VectorPath => ({
	layer: like.layer,
	stroke: like.stroke,
	width: like.width,
	dash: [],
	segments: [
		{ kind: 'M', x: a.x, y: a.y },
		{ kind: 'L', x: b.x, y: b.y },
	],
});

/**
 * Splits a path where it passes within `tol` of `at`, away from its ends: a straight segment
 * exactly, a curve where it comes closest, or a point between two segments it passes by. A split
 * that falls all but on a point between two segments is made there (an outline overshooting the
 * corner a path starts at). Null when it does not pass there. Paths with several subpaths are not
 * split.
 */
export function splitPathAt(path: VectorPath, at: Pt, tol: number): [VectorPath, VectorPath] | null {
	const segs = path.segments;
	if (segs[0]?.kind !== 'M' || segs.slice(1).some(s => s.kind === 'M' || s.kind === 'Z')) return null;
	const first = { x: segs[0].x, y: segs[0].y };
	const lastSeg = segs[segs.length - 1] as Pt;
	if (dist(first, at) <= tol || dist(lastSeg, at) <= tol) return null;
	/** The path cut at the point after segment k. */
	const atCorner = (k: number): [VectorPath, VectorPath] => {
		const corner = segs[k] as Pt;
		return [
			{ ...path, segments: segs.slice(0, k + 1) },
			{ ...path, segments: [{ kind: 'M', x: corner.x, y: corner.y }, ...segs.slice(k + 1)] },
		];
	};
	const SNAP = 0.01;
	let cur: Pt = first;
	for (let k = 1; k < segs.length; k++) {
		const s = segs[k];
		if (s.kind === 'L') {
			const [dx, dy] = [s.x - cur.x, s.y - cur.y];
			const t = ((at.x - cur.x) * dx + (at.y - cur.y) * dy) / (dx * dx + dy * dy || 1);
			const p = { x: cur.x + t * dx, y: cur.y + t * dy };
			if (t > 0 && t < 1 && dist(p, at) <= tol) {
				if (k > 1 && dist(p, cur) < SNAP) return atCorner(k - 1);
				if (k < segs.length - 1 && dist(p, s) < SNAP) return atCorner(k);
				return [
					{ ...path, segments: [...segs.slice(0, k), { kind: 'L', ...p }] },
					{ ...path, segments: [{ kind: 'M', ...p }, s, ...segs.slice(k + 1)] },
				];
			}
		} else if (s.kind === 'C') {
			const p0 = cur;
			const bez = (t: number): Pt => {
				const u = 1 - t;
				return {
					x: u * u * u * p0.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
					y: u * u * u * p0.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y,
				};
			};
			// The closest of 32 samples, then narrowed down around it.
			let t = 0;
			for (let i = 1; i < 32; i++) if (dist(bez(i / 32), at) < dist(bez(t), at)) t = i / 32;
			for (let step = 1 / 64; step > 1e-6; step /= 2)
				for (const c of [t - step, t + step]) if (c > 0 && c < 1 && dist(bez(c), at) < dist(bez(t), at)) t = c;
			if (t > 0 && t < 1 && dist(bez(t), at) <= tol) {
				const p = bez(t);
				if (k > 1 && dist(p, p0) < SNAP) return atCorner(k - 1);
				if (k < segs.length - 1 && dist(p, s) < SNAP) return atCorner(k);
				// de Casteljau: the curve's two halves at t.
				const mix = (a: Pt, b: Pt) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
				const [c1, c2, p3] = [
					{ x: s.x1, y: s.y1 },
					{ x: s.x2, y: s.y2 },
					{ x: s.x, y: s.y },
				];
				const [a, b, c] = [mix(p0, c1), mix(c1, c2), mix(c2, p3)];
				const [d, e] = [mix(a, b), mix(b, c)];
				const q = mix(d, e);
				return [
					{ ...path, segments: [...segs.slice(0, k), { kind: 'C', x1: a.x, y1: a.y, x2: d.x, y2: d.y, ...q }] },
					{
						...path,
						segments: [
							{ kind: 'M', ...q },
							{ kind: 'C', x1: e.x, y1: e.y, x2: c.x, y2: c.y, ...p3 },
							...segs.slice(k + 1),
						],
					},
				];
			}
		}
		if (s.kind !== 'Z') cur = { x: s.x, y: s.y };
		// Passing by at the point after this segment, between it and the next.
		if (k < segs.length - 1 && dist(cur, at) <= tol) return atCorner(k);
	}
	return null;
}

/**
 * The loop a path draws when it passes back through its start and runs a little past it, or starts
 * a little before its end: an outline drawn closed by hand, overshooting where it began. Null
 * when it does not.
 */
function overshotLoop(pts: Pt[], tol: number): Pt[] | null {
	const n = pts.length;
	const short = (run: Pt[]) => polylineLength(run) < 4 * tol;
	// Only a long path: a short corner piece of a dotted outline has all its points close together.
	if (polylineLength(pts) < 50 * tol) return null;
	for (let i = n - 2; i > 1 && short(pts.slice(i)); i--) if (dist(pts[i], pts[0]) <= tol) return pts.slice(0, i + 1);
	for (let i = 1; i < n - 2 && short(pts.slice(0, i + 1)); i++)
		if (dist(pts[i], pts[n - 1]) <= tol) return pts.slice(i);
	return null;
}

/**
 * Chains one layer's stroked paths into closed loops; returns loops and the paths left over.
 * Each loop grows from its longest path, taking the best scored path that meets its end; when it
 * gets stuck it backs up to the last choice that scored nearly as well and tries that instead.
 * A loop found is traced again keeping to its outside, so it goes round a dart's cap rather than
 * across the dart's mouth: an outline is the piece's cutting line.
 */
function chainLoops(
	paths: VectorPath[],
	tol: number,
	/** Open paths of shared layers, which a loop may borrow (a fold line drawn once for all sizes). */
	shared: VectorPath[] = []
): { loops: { paths: VectorPath[]; polygon: Pt[] }[]; rest: VectorPath[] } {
	interface Piece {
		path: VectorPath;
		pts: Pt[];
		length: number;
		borrowed?: boolean;
	}
	interface Link {
		piece: Piece;
		/** The piece's points in the chain's direction. */
		pts: Pt[];
		/** How it meets the link before it. */
		how: Meeting;
	}
	const loops: { paths: VectorPath[]; polygon: Pt[] }[] = [];
	const open: Piece[] = [];
	const rest: VectorPath[] = [];
	for (const path of paths) {
		const subs = flatten(path.segments);
		// shortcut: a path with several subpaths is treated by its first; Illustrator outlines have one.
		const pts = subs[0];
		if (!pts || pts.length < 2) continue;
		const length = polylineLength(pts);
		// A path whose ends meet is a loop, unless it is hardly longer than the gap between its
		// ends: a corner of a dotted outline drawn as its own path may be shorter than the tolerance.
		const gap = dist(pts[0], pts[pts.length - 1]);
		const loop = gap <= tol && gap <= length / 4 ? pts : overshotLoop(pts, tol);
		if (loop) loops.push({ paths: [path], polygon: loop });
		else open.push({ path, pts, length });
	}
	// A path may end on the middle of another as wide, where no other path ends (an outline path
	// that draws a notch before carrying on along the seam): split that one there, so the two meet.
	const box = (pts: Pt[]) => {
		const xs = pts.map(p => p.x);
		const ys = pts.map(p => p.y);
		return {
			x0: Math.min(...xs) - tol,
			y0: Math.min(...ys) - tol,
			x1: Math.max(...xs) + tol,
			y1: Math.max(...ys) + tol,
		};
	};
	const boxes = new Map(open.map(o => [o, box(o.pts)]));
	for (let i = 0; i < open.length; i++)
		for (const end of [open[i].pts[0], open[i].pts[open[i].pts.length - 1]]) {
			const ends = (o: Piece) => [o.pts[0], o.pts[o.pts.length - 1]];
			if (open.some((o, j) => j !== i && ends(o).some(e => dist(e, end) <= tol))) continue;
			for (let j = 0; j < open.length; j++) {
				const o = open[j];
				const b = boxes.get(o)!;
				if (j === i || end.x < b.x0 || end.x > b.x1 || end.y < b.y0 || end.y > b.y1) continue;
				if (Math.abs(o.path.width - open[i].path.width) > 0.01) continue;
				const parts = splitPathAt(o.path, end, tol);
				if (!parts) continue;
				const at = parts[1].segments[0] as Pt;
				const atCorner = o.path.segments.some(s => s.kind !== 'Z' && s.x === at.x && s.y === at.y);
				const split = parts.map(path => {
					const pts = flatten(path.segments)[0];
					return { path, pts, length: polylineLength(pts) };
				});
				// Split at a corner, a short straight end beyond it overshoots the corner (a side drawn
				// past where the next side starts): left out, the line turns there.
				const [shorter, longer] = [...split].sort((a, b) => a.length - b.length);
				const overshoot =
					atCorner &&
					shorter.path.segments.length === 2 &&
					shorter.path.segments[1].kind === 'L' &&
					shorter.length < 4 * tol &&
					longer.length > 2 * shorter.length;
				if (overshoot) rest.push(shorter.path);
				const pieces = overshoot ? [longer] : split;
				for (const piece of pieces) boxes.set(piece, box(piece.pts));
				open.splice(j, 1, ...pieces);
				if (j < i) i += pieces.length - 1;
				break;
			}
		}
	const borrowable: Piece[] = shared.flatMap(path => {
		const pts = flatten(path.segments)[0];
		return pts && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) > tol
			? [{ path, pts, length: polylineLength(pts), borrowed: true }]
			: [];
	});

	// Path ends on a grid as coarse as the farthest two ends can meet, to find a chain's next path.
	const cell = reach(
		[...open, ...borrowable].map(p => p.path),
		tol
	);
	const grid = new Map<string, Piece[]>();
	const key = (p: Pt, dx = 0, dy = 0) => `${Math.floor(p.x / cell) + dx},${Math.floor(p.y / cell) + dy}`;
	for (const piece of [...open, ...borrowable])
		for (const end of new Set([key(piece.pts[0]), key(piece.pts[piece.pts.length - 1])]))
			grid.set(end, [...(grid.get(end) ?? []), piece]);
	const near = (p: Pt) => {
		const found = new Set<Piece>();
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++) for (const piece of grid.get(key(p, dx, dy)) ?? []) found.add(piece);
		return found;
	};

	const back = (d: Pt | null) => d && { x: -d.x, y: -d.y };
	const dashKey = (p: VectorPath) => p.dash.map(d => d.toFixed(1)).join(',');
	const used = new Set<Piece>();
	// Only paths of the loop's own layer meet other than 'joined'.
	const meet = (end: Pt, arrive: Pt | null, from: Piece, at: Pt, leave: Pt | null, to: Piece) => {
		const how = meets(end, arrive, from.path, at, leave, to.path, tol);
		return how !== 'joined' && (from.borrowed || to.borrowed) ? null : how;
	};

	/**
	 * The links of a closed loop from `start`, or null when none closes. `turning` is which way a
	 * loop already found from `start` turns (the sign of its signed area): given, the loop keeps to
	 * that loop's outside where it can choose.
	 */
	const trace = (start: Piece, turning?: number): Link[] | null => {
		const chain: Link[] = [{ piece: start, pts: start.pts, how: 'joined' }];
		const inChain = new Set<Piece>([start]);
		const first = start.pts[0];
		const firstLeave = leaving(start.pts);
		let budget = 400;
		const closing = () => {
			const last = chain[chain.length - 1];
			return chain.length > 1
				? meet(last.pts[last.pts.length - 1], arriving(last.pts), last.piece, first, firstLeave, start)
				: null;
		};
		/** The paths that may come next, best first; those well behind the best are not tried. */
		const options = () => {
			const last = chain[chain.length - 1];
			const end = last.pts[last.pts.length - 1];
			const arrive = arriving(last.pts);
			// Where the chain's paths meet, besides its start: a path back to one of them doubles back
			// (a dart's cap and legs join the same two points: after one, the other leads back up).
			const visited = chain.flatMap((l, i) => (i ? [l.pts[0], l.pts[l.pts.length - 1]] : [l.pts[l.pts.length - 1]]));
			// Where several sizes' lines meet at one corner, continue with the same line style: the
			// same width above all, as a dashed line's dashes may be fitted to each path's length.
			// Prefer the style of the chain's longest path: a thin fold line between two outline
			// paths must not hand the chain to another size's fold line.
			const want = chain.reduce((a, b) => (b.piece.length > a.piece.length ? b : a)).piece.path;
			const scored: (Link & { score: number })[] = [];
			for (const o of near(end)) {
				if (used.has(o) || inChain.has(o)) continue;
				const fwd = meet(end, arrive, last.piece, o.pts[0], leaving(o.pts), o);
				const how = fwd ?? meet(end, arrive, last.piece, o.pts[o.pts.length - 1], back(arriving(o.pts)), o);
				if (!how) continue;
				const pts = fwd ? o.pts : [...o.pts].reverse();
				const far = pts[pts.length - 1];
				const closes = chain.length > 1 && meet(far, arriving(pts), o, first, firstLeave, start);
				// Junctions right here do not count: a path shorter than the tolerance ends by them.
				if (!closes && visited.some(v => dist(v, far) <= tol && dist(v, end) > tol)) continue;
				const leave = leaving(pts);
				const straightOn = arrive && leave ? arrive.x * leave.x + arrive.y * leave.y : 0;
				const turn = arrive && leave ? Math.atan2(arrive.x * leave.y - arrive.y * leave.x, straightOn) : 0;
				// First time round, carry straight on (not turning into a notch); then, turn least the
				// loop's own way, to keep to its outside.
				const steer = turning === undefined ? 0.75 * straightOn : (-turning * turn) / Math.PI;
				// Closing the loop beats everything; then the same width, the same dash, the loop's own
				// layer; then steering, and meeting over nearly meeting or bridging.
				const score =
					(closes ? 16 : 0) +
					(o.path.width.toFixed(2) === want.width.toFixed(2) ? 8 : 0) +
					(dashKey(o.path) === dashKey(want) ? 4 : 0) +
					(o.borrowed ? 0 : 2) +
					steer +
					(how === 'joined' ? 0.5 : 0);
				scored.push({ piece: o, pts, how, score });
			}
			scored.sort((a, b) => b.score - a.score);
			return scored.filter(o => o.score >= scored[0].score - 2);
		};
		const extend = (): boolean => {
			if (closing()) return true;
			if (--budget < 0) return false;
			for (const link of options()) {
				chain.push(link);
				inChain.add(link.piece);
				if (extend()) return true;
				chain.pop();
				inChain.delete(link.piece);
				if (budget < 0) return false;
			}
			return false;
		};
		return extend() ? chain : null;
	};

	// Longest first, so an outline claims its own paths before a notch drawn in the outline's line
	// can close a small loop with the outline's short pieces at the notch.
	for (const start of [...open].sort((a, b) => b.length - a.length)) {
		if (used.has(start)) continue;
		used.add(start);
		const found = trace(start);
		if (!found) {
			rest.push(start.path);
			continue;
		}
		const polygon = (links: Link[]) => links.flatMap(l => l.pts);
		const outer = trace(start, Math.sign(signedArea(polygon(found))));
		const chain = outer && area(polygon(outer)) >= area(polygon(found)) - 1e-6 ? outer : found;
		// The loop's paths in drawing order, with a straight line across each gap that is not 'joined'.
		const loopPaths: VectorPath[] = [];
		for (const [i, link] of chain.entries()) {
			if (!link.piece.borrowed) used.add(link.piece);
			const before = chain[i - 1];
			if (before && link.how !== 'joined')
				loopPaths.push(bridgePath(before.piece.path, before.pts[before.pts.length - 1], link.pts[0]));
			loopPaths.push(link.piece.path);
		}
		const last = chain[chain.length - 1];
		const end = last.pts[last.pts.length - 1];
		if (meet(end, arriving(last.pts), last.piece, start.pts[0], leaving(start.pts), start) !== 'joined')
			loopPaths.push(bridgePath(last.piece.path, end, start.pts[0]));
		loops.push({ paths: loopPaths, polygon: polygon(chain) });
	}
	return { loops, rest };
}

/** A loop's line style: that of its longest path. */
const loopStyle = (paths: VectorPath[]) => lineStyle(longestPath(paths));

const centroid = (poly: Pt[]): Pt => {
	let x = 0;
	let y = 0;
	for (const p of poly) {
		x += p.x;
		y += p.y;
	}
	return { x: x / poly.length, y: y / poly.length };
};

const firstPoint = (p: VectorPath): Pt => {
	const s = p.segments.find(s => s.kind !== 'Z') as Pt | undefined;
	return s ?? { x: Number.NaN, y: Number.NaN };
};

/** The point halfway along a path, and its last point. */
const middleAndEnd = (p: VectorPath): Pt[] => {
	const subs = flatten(p.segments);
	const pts = subs.flat();
	if (!pts.length) return [];
	let half = subs.reduce((sum, sub) => sum + polylineLength(sub), 0) / 2;
	for (const sub of subs)
		for (let i = 1; i < sub.length; i++) {
			const [a, b] = [sub[i - 1], sub[i]];
			const d = dist(a, b);
			if (half <= d && d > 0) {
				const t = half / d;
				return [{ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, pts[pts.length - 1]];
			}
			half -= d;
		}
	return [pts[pts.length - 1]];
};

export function findPdfPieces(page: VectorPage, options: PdfPatternOptions): PdfPiece[] {
	const tol = options.joinTolerance ?? 0.5;
	const minArea = options.minPieceArea ?? 1500;
	const outlines: PdfPieceOutline[] = [];
	const leftovers: VectorPath[] = [];

	const isSize = new Set(options.sizeLayers);
	const sharedPaths = page.paths.filter(p => p.stroke && !isSize.has(p.layer));
	for (const layer of page.layers) {
		const stroked = page.paths.filter(p => p.layer === layer && p.stroke);
		const { loops, rest } = chainLoops(stroked, tol, isSize.has(layer) ? sharedPaths : []);
		leftovers.push(...rest);
		const big = loops.map(l => ({ ...l, area: area(l.polygon) })).filter(l => l.area >= minArea);
		// A big loop inside a bigger loop of the same layer and style is a marking (a pocket
		// placement); in another style it is another size drawn on this layer.
		for (const l of big) {
			const inner = big.some(
				o =>
					o !== l &&
					o.area > l.area &&
					loopStyle(o.paths) === loopStyle(l.paths) &&
					pointInPolygon(centroid(l.polygon), o.polygon)
			);
			if (inner) leftovers.push(...l.paths);
			else outlines.push({ layer, paths: l.paths, polygon: l.polygon, area: l.area });
		}
		for (const l of loops) if (area(l.polygon) < minArea) leftovers.push(...l.paths);
	}

	// The page frame and print-shop borders are loops too: drop loops that hold most of the page,
	// or of one of the pages a sheet is joined from (pdfTiles): inside that page; a rectangle round
	// it, a little past it; or a rectangle as big as that page wherever it is. A piece crossing
	// pages is not a frame, though it may be about as big as a page and nearly a rectangle (a
	// waistband, a pocket with its corners cut off).
	const pageArea = page.widthMm * page.heightMm;
	const isFrame = (o: PdfPieceOutline) => {
		if (o.area >= pageArea * 0.6) return true;
		const xs = o.polygon.map(p => p.x);
		const ys = o.polygon.map(p => p.y);
		const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
		const rectangle = o.area >= (x1 - x0) * (y1 - y0) * 0.99;
		return (page.tiles ?? []).some(t => {
			if (o.area < t.widthMm * t.heightMm * 0.6) return false;
			const within = (slack: number) => {
				const [sx, sy] = [t.widthMm * slack, t.heightMm * slack];
				return x0 > t.x - sx && x1 < t.x + t.widthMm + sx && y0 > t.y - sy && y1 < t.y + t.heightMm + sy;
			};
			const pageSized =
				Math.abs(x1 - x0 - t.widthMm) < 0.02 * t.widthMm && Math.abs(y1 - y0 - t.heightMm) < 0.02 * t.heightMm;
			return within(0.05) || (rectangle && (within(0.15) || pageSized));
		});
	};
	const candidates = outlines.filter(o => !isFrame(o));
	for (const o of outlines) if (!candidates.includes(o)) leftovers.push(...o.paths);

	// Each size draws its outlines in its own line style (the size legend): the style of the
	// layer's largest outline.
	const styleOf = (o: PdfPieceOutline) => loopStyle(o.paths);
	const sizeStyle = new Map<string, string>();
	for (const o of [...candidates].sort((a, b) => b.area - a.area))
		if (isSize.has(o.layer) && !sizeStyle.has(o.layer)) sizeStyle.set(o.layer, styleOf(o));
	// Or the size legend's, for a size that has no outlines of its own here.
	for (const [layer, style] of options.sizeStyles ?? [])
		if (isSize.has(layer) && !sizeStyle.has(layer)) sizeStyle.set(layer, style);

	// A size whose legend style the sheet's other lines share draws its outlines on a shared layer
	// (see sizeStyles): in a piece the other sizes draw, the outline in that style is that size's.
	const legendSize = (o: PdfPieceOutline, piece: PdfPiece) =>
		!isSize.has(o.layer) && piece.outlines.some(q => isSize.has(q.layer))
			? [...(options.sizeStyles ?? [])].find(
					([l, st]) => isSize.has(l) && st === styleOf(o) && !piece.outlines.some(q => q.layer === l)
				)?.[0]
			: undefined;

	// Group outlines: largest first; an outline joins the group whose largest outline contains its centre.
	const pieces: PdfPiece[] = [];
	for (const o of [...candidates].sort((a, b) => b.area - a.area)) {
		const c = centroid(o.polygon);
		const host = pieces.find(p => pointInPolygon(c, p.outlines[0].polygon));
		if (!host) {
			pieces.push({ name: '', outlines: [o], markings: [], texts: [] });
			continue;
		}
		const byLegend = legendSize(o, host);
		if (byLegend) {
			o.layer = byLegend;
			host.outlines.push(o);
			continue;
		}
		// A small loop of a shared layer inside a piece the size layers draw is a marking on it (a
		// circled piece number), not an outline: a piece drawn on every size has one outline.
		const sizeAreas = host.outlines.filter(q => isSize.has(q.layer)).map(q => q.area);
		if (!isSize.has(o.layer) && sizeAreas.length && o.area < 0.5 * Math.min(...sizeAreas)) {
			leftovers.push(...o.paths);
			continue;
		}
		if (host.outlines.some(q => q.layer === o.layer)) {
			// Its layer already has an outline here: a size drawn on the wrong layer, known by its style.
			const style = styleOf(o);
			const size = [...sizeStyle].find(([l, st]) => st === style && !host.outlines.some(q => q.layer === l))?.[0];
			if (size) {
				o.fromLayer = o.layer;
				o.layer = size;
			} else {
				leftovers.push(...o.paths);
				continue;
			}
		}
		host.outlines.push(o);
	}
	for (const p of pieces) {
		// The largest outline too, which no piece was there to judge when it came.
		const byLegend = legendSize(p.outlines[0], p);
		if (byLegend) p.outlines[0].layer = byLegend;
		p.outlines.sort((a, b) => Number(isSize.has(b.layer)) - Number(isSize.has(a.layer)) || b.area - a.area);
	}

	const boxes = new Map(
		pieces
			.flatMap(p => p.outlines)
			.map(o => {
				const xs = o.polygon.map(q => q.x);
				const ys = o.polygon.map(q => q.y);
				return [o, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] as const;
			})
	);
	const holds = (o: PdfPieceOutline, pt: Pt) => {
		const [x0, y0, x1, y1] = boxes.get(o)!;
		return pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1 && pointInPolygon(pt, o.polygon);
	};
	const owner = (pt: Pt) => pieces.find(p => p.outlines.some(o => holds(o, pt)));
	// Whether a point is within `tol` of one of a piece's outlines.
	const nearOutline = (piece: PdfPiece, pt: Pt, tol: number) =>
		piece.outlines.some(o => {
			const [x0, y0, x1, y1] = boxes.get(o)!;
			if (pt.x < x0 - tol || pt.x > x1 + tol || pt.y < y0 - tol || pt.y > y1 + tol) return false;
			const poly = o.polygon;
			return poly.some((a, i) => {
				const b = poly[(i + 1) % poly.length];
				const [dx, dy] = [b.x - a.x, b.y - a.y];
				const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
				return Math.hypot(pt.x - a.x - t * dx, pt.y - a.y - t * dy) < tol;
			});
		});
	// A marking is on the piece holding its first point. One that starts just outside a piece, by
	// up to 2 mm, is on it if its middle or last point is: a line drawn from a piece's cutting line
	// to the far side, such as a lengthen line, may start a hair outside it.
	const markingOwner = (m: VectorPath) => {
		const start = firstPoint(m);
		const first = owner(start);
		if (first) return first;
		for (const pt of middleAndEnd(m)) {
			const piece = owner(pt);
			if (piece && nearOutline(piece, start, 2)) return piece;
		}
		return undefined;
	};
	for (const m of leftovers) markingOwner(m)?.markings.push(m);
	for (const t of assembleText(page.texts)) owner(t)?.texts.push(t);

	// A piece's label holds a cutting line ("Cut 2 Self"). Its leading lines that other labels
	// share are the pattern's title; the lines after them, up to the cutting line, name the piece.
	const isCut = (l: string) => /^cut\s+(\d|(one|two|three|four|five|six|seven|eight|nine|ten)\b)/i.test(l);
	const labelLines = (t: VectorText) =>
		t.text
			.split('\n')
			.map(l => l.trim())
			.filter(Boolean);
	for (const p of pieces) p.label = p.texts.find(t => labelLines(t).some(isCut))?.text;
	const counts = new Map<string, number>();
	for (const p of pieces)
		for (const l of new Set(p.label?.split('\n').map(l => l.trim()))) counts.set(l, (counts.get(l) ?? 0) + 1);
	for (const [i, p] of pieces.entries()) {
		const lines = p.label
			? p.label
					.split('\n')
					.map(l => l.trim())
					.filter(Boolean)
			: [];
		const cut = lines.findIndex(isCut);
		let start = 0;
		// Drop the shared title and a piece number such as "2.".
		while (start < cut - 1 && ((counts.get(lines[start]) ?? 0) > 1 || /^\d+\.$/.test(lines[start]))) start++;
		p.name = cut > 0 ? lines.slice(start, cut).join(' ') : `Piece ${i + 1}`;
	}
	// A shared-layer loop with no label is a test square or a frame, not a piece.
	return pieces.filter(p => p.label || p.outlines.some(o => isSize.has(o.layer)));
}

/** Why a piece's outlines need the user's check (PCE-13 step 2), or null when they look right. */
export function pieceSizeIssue(piece: PdfPiece, sizeLayers: string[]): string | null {
	const sizes = piece.outlines.map(o => o.layer).filter(l => sizeLayers.includes(l));
	// One outline on no size layer: the piece is the same for every size.
	if (!sizes.length) return null;
	const twice = sizes.find((l, i) => sizes.indexOf(l) !== i);
	if (twice) return `Two outlines are on size ${twice}.`;
	const missing = sizeLayers.filter(l => !sizes.includes(l));
	if (missing.length) return `No outline for ${missing.join(', ')}.`;
	const guessed = piece.outlines.filter(o => o.fromLayer).map(o => o.layer);
	if (guessed.length) return `Size ${guessed.join(', ')} was matched by line style, not layer.`;
	return null;
}

/** Moves one piece's outlines, markings and text into another, largest outline first. */
export function mergePdfPieces(into: PdfPiece, from: PdfPiece): void {
	into.outlines.push(...from.outlines);
	into.outlines.sort((a, b) => b.area - a.area);
	into.markings.push(...from.markings);
	into.texts.push(...from.texts);
}

/**
 * What a marking or text on the sheet means (PCE-13 step 3), and which it takes: text, lines, or
 * both (a grainline's or fold bracket's wording becomes the symbol's label).
 */
export const NOTATION_TYPES = {
	piece_label: { label: 'Piece label', takes: 'text' },
	size_label: { label: 'Size labels', takes: 'text' },
	notes: { label: 'Notes text', takes: 'text' },
	grainline: { label: 'Grainline', takes: 'both' },
	place_on_fold: { label: 'Place on fold', takes: 'both' },
	notch: { label: 'Notches', takes: 'path' },
	button: { label: 'Buttons', takes: 'path' },
	buttonhole: { label: 'Buttonholes', takes: 'path' },
	lengthen: { label: 'Lengthen/shorten lines', takes: 'both' },
	// Sewing lines have no label of their own, so their wording comes in as text beside them.
	fold: { label: 'Fold lines', takes: 'both' },
	stitch: { label: 'Stitch lines', takes: 'both' },
	// shortcut: hardware and placement have no pattern symbols yet, so they come in as drawn
	// (lines, and their text as text); give them symbols when SYM has them.
	hardware: { label: 'Hardware callouts', takes: 'both' },
	placement: { label: 'Placement marks', takes: 'both' },
	// The app prints its own scale boxes on layout pages (PRJ-5), so the sheet's are left out.
	scale_box: { label: 'Scale test squares', takes: 'both' },
	omit: { label: 'Leave out', takes: 'both' },
} as const;

/** Whether a notation type can hold the element. */
export const notationTakes = (type: NotationType, e: SheetElement): boolean =>
	NOTATION_TYPES[type].takes === 'both' || (NOTATION_TYPES[type].takes === 'text') === isText(e);
export type NotationType = keyof typeof NOTATION_TYPES;
export type SheetElement = VectorPath | VectorText;

const isText = (e: SheetElement): e is VectorText => 'text' in e;

/** A path's points, curve controls left out. */
export const pathPoints = (p: VectorPath): Pt[] =>
	p.segments.flatMap(s => (s.kind === 'Z' ? [] : [{ x: s.x, y: s.y }]));

/**
 * What makes elements alike: the same layer, line style and shape, or for text the same layer and
 * size. All size layers count as one, and their line style is left out, since each size draws its
 * copy of a mark in its own style. Small marks also match by size; long lines match at any length.
 */
export function notationKey(e: SheetElement, sizeLayers: string[], byWording = false): string {
	const layer = sizeLayers.includes(e.layer) ? '#size' : e.layer;
	// By wording, text must also say the same, numbers aside ("V1" is like "V2").
	const wording = byWording && isText(e) ? `|${e.text.toLowerCase().replace(/\s+/g, ' ').replace(/\d+/g, '#')}` : '';
	if (isText(e)) return `text|${layer}|${e.size.toFixed(1)}${wording}`;
	const style = layer === '#size' ? '' : `${e.stroke}|${e.fill}|${e.width.toFixed(2)}|${e.dash.map(d => d.toFixed(1))}`;
	const pts = pathPoints(e);
	const xs = pts.map(p => p.x);
	const ys = pts.map(p => p.y);
	const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
	const bucket = size < 25 ? Math.round(Math.log2(Math.max(size, 0.1)) * 3) : 'long';
	return `path|${layer}|${style}|${e.segments.map(s => s.kind).join('')}|${bucket}`;
}

/**
 * Every element of every piece that is like the example. A type that takes both lines and text
 * (a symbol and its wording) matches text by wording too: one layer and text size often hold
 * every small label on the sheet, while notes and labels are alike by style alone.
 */
export function likeElements(
	pieces: PdfPiece[],
	example: SheetElement,
	sizeLayers: string[],
	type?: NotationType
): SheetElement[] {
	const byWording = type !== undefined && NOTATION_TYPES[type].takes === 'both';
	const key = notationKey(example, sizeLayers, byWording);
	return pieces.flatMap(p => [...p.markings, ...p.texts]).filter(e => notationKey(e, sizeLayers, byWording) === key);
}
