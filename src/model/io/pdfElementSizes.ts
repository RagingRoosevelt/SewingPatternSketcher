/**
 * Guesses which sizes a piece's markings and text are drawn for (PCE-13 step 3). A mark on a size
 * layer is that size's. One on a layer drawn on every size, or in a PDF that tells its sizes apart
 * by line style alone (whose plain-line size keeps its lines with the sheet's others), may still
 * be one size's or a few sizes':
 * - A mark that sits on some sizes' outlines and not the others' is theirs: a graded notch drawn
 *   once per size, each on its size's cutting line, or a dart whose legs open on its size's
 *   outline. Alone (no alike copy beside it on another size), only a short mark that runs across
 *   no other size's outline: one lengthen line drawn across all of them, out to the largest, is
 *   every size's.
 * - Graded copies of a mark (alike, side by side) take the sizes of the labels beside them
 *   ("30", "32"…), as many patterns write them by a row of placement dots or notches.
 * - Copies drawn on top of each other, one per size, go one to each size.
 * - Among copies as many per size as each other, a size the others have taken is not a copy's.
 * - Copies with no other sign, one per size in a row, that keep in step with the outlines, go to
 *   the sizes in the order the outlines nest.
 * - A small mark at the end of sized marks, off the outlines (a dart's point at its legs' tip),
 *   takes their sizes.
 * Text that names sizes ("30", "size 32") is on those sizes. Anything else, or anything unsure,
 * stays on every size.
 */
import {
	assembleLines,
	pathPoints,
	pathPolylines,
	type PdfPiece,
	pointInPolygon,
	type SheetElement,
} from './pdfPattern';
import type { VectorPath } from './pdfVectors';

interface Pt {
	x: number;
	y: number;
}

/**
 * Each marking's and text's sizes, by size layer, where a guess or the user says otherwise than
 * its layer: an empty list puts it on every size.
 */
export type ElementSizes = Map<SheetElement, string[]>;

/** An element's sizes as its layer gives them: a size layer's one size, or every size ([]). */
export const layerSizes = (e: SheetElement, sizeLayers: readonly string[]): string[] =>
	sizeLayers.includes(e.layer) ? [e.layer] : [];

/** How near (mm) a mark's point comes to an outline to sit on it. */
const ON = 1.5;
/** How much farther (mm) than its nearest outline another may be, with the mark on both. */
const MARGIN = 0.25;
/** The farthest apart (mm) graded copies of a mark are linked, whatever their spacing. */
const MAX_LINK = 60;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

const segDist = (p: Pt, a: Pt, b: Pt) => {
	const [dx, dy] = [b.x - a.x, b.y - a.y];
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/** Whether segments a-b and c-d cross, each through the other. */
const crossing = (a: Pt, b: Pt, c: Pt, d: Pt) => {
	const side = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
	const [d1, d2, d3, d4] = [side(c, d, a), side(c, d, b), side(a, b, c), side(a, b, d)];
	return d1 * d2 < 0 && d3 * d4 < 0;
};

/** A polygon's edges on a grid, to find quickly which pass near a point or cross a line. */
class EdgeGrid {
	private readonly cells = new Map<string, number[]>();
	private readonly cell = 5;
	private readonly poly: Pt[];

	constructor(poly: Pt[]) {
		this.poly = poly;
		for (let i = 0; i < poly.length; i++)
			for (const key of this.along(poly[i], poly[(i + 1) % poly.length])) {
				const list = this.cells.get(key);
				if (!list) this.cells.set(key, [i]);
				else if (list[list.length - 1] !== i) list.push(i);
			}
	}

	/** The cells a line passes through, sampled at half a cell. */
	private *along(a: Pt, b: Pt): Generator<string> {
		const steps = Math.max(1, Math.ceil((2 * dist(a, b)) / this.cell));
		for (let s = 0; s <= steps; s++) {
			const t = s / steps;
			yield `${Math.floor((a.x + t * (b.x - a.x)) / this.cell)},${Math.floor((a.y + t * (b.y - a.y)) / this.cell)}`;
		}
	}

	/** The edges in the cells round a box, a cell beyond it each way. */
	private edgesNear(x0: number, y0: number, x1: number, y1: number): Set<number> {
		const found = new Set<number>();
		for (let i = Math.floor(x0 / this.cell) - 1; i <= Math.floor(x1 / this.cell) + 1; i++)
			for (let j = Math.floor(y0 / this.cell) - 1; j <= Math.floor(y1 / this.cell) + 1; j++)
				for (const e of this.cells.get(`${i},${j}`) ?? []) found.add(e);
		return found;
	}

	private edge(i: number): [Pt, Pt] {
		return [this.poly[i], this.poly[(i + 1) % this.poly.length]];
	}

	/** How far p is from the polygon, or Infinity when farther than `max`. */
	near(p: Pt, max: number): number {
		const q = this.nearest(p, max);
		return q ? dist(p, q) : Number.POSITIVE_INFINITY;
	}

	/** The polygon's point nearest p, or null when farther than `max`. */
	nearest(p: Pt, max: number): Pt | null {
		let best: Pt | null = null;
		let d = max;
		for (const i of this.edgesNear(p.x - max, p.y - max, p.x + max, p.y + max)) {
			const [a, b] = this.edge(i);
			const [dx, dy] = [b.x - a.x, b.y - a.y];
			const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
			const q = { x: a.x + t * dx, y: a.y + t * dy };
			if (dist(p, q) <= d) [best, d] = [q, dist(p, q)];
		}
		return best;
	}

	/** Whether the line from a to b crosses the polygon. */
	crosses(a: Pt, b: Pt): boolean {
		const seen = new Set<number>();
		for (const key of this.along(a, b)) {
			const [i, j] = key.split(',').map(Number);
			for (const e of this.edgesNear(i * this.cell, j * this.cell, i * this.cell, j * this.cell)) {
				if (seen.has(e)) continue;
				seen.add(e);
				if (crossing(a, b, ...this.edge(e))) return true;
			}
		}
		return false;
	}
}

interface Outline {
	size: string;
	polygon: Pt[];
	grid: EdgeGrid;
	area: number;
}

interface Mark {
	path: VectorPath;
	/** Its points, curve controls left out. */
	pts: Pt[];
	/** Where it may meet a cutting line: an open line's ends (a notch's or a dart's mouth), or a closed one's points. */
	ends: Pt[];
	/** An open line that turns, as a V or a slot does: not straight from end to end. */
	turns: boolean;
	/** How long it is drawn. */
	length: number;
	centre: Pt;
	w: number;
	h: number;
	closed: boolean;
	/** Its layer's size, on a size layer. */
	layerSize?: string;
	/** The sizes whose outlines it sits on, when it sits on any. */
	on?: string[];
	/** Its sizes as guessed so far. */
	sizes?: string[];
}

const markOf = (path: VectorPath, sizeLayers: readonly string[]): Mark => {
	const pts = pathPoints(path);
	const xs = pts.map(p => p.x);
	const ys = pts.map(p => p.y);
	const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
	const ends = pathPolylines(path).flatMap(line =>
		line.length > 2 && dist(line[0], line[line.length - 1]) < 0.1 ? line : [line[0], line[line.length - 1]]
	);
	const [a, b] = [pts[0], pts[pts.length - 1]];
	const chord = dist(a, b);
	const off = (p: Pt) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / chord;
	return {
		path,
		pts,
		ends,
		turns: ends.length === 2 && chord > 0 && pts.some(p => off(p) > Math.max(0.3, 0.03 * chord)),
		length: pathPolylines(path).reduce(
			(sum, line) => sum + line.reduce((l, p, i) => (i ? l + dist(line[i - 1], p) : 0), 0),
			0
		),
		centre: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
		w: x1 - x0,
		h: y1 - y0,
		closed: pts.length > 2 && (dist(pts[0], pts[pts.length - 1]) < 0.1 || path.segments.some(s => s.kind === 'Z')),
		layerSize: sizeLayers.includes(path.layer) ? path.layer : undefined,
	};
};

/**
 * Whether two marks are drawn alike, as each size draws its copy of a mark: as wide and as high
 * (within a millimetre, or a fifth), both closed or both open, with about as many points. Line
 * styles are left out (each size may draw its copy in its own), and so are the kinds of segment:
 * one PDF may draw the same dot with lines in one place and a curve in another.
 */
const alike = (a: Mark, b: Mark) => {
	const close = (x: number, y: number) => Math.abs(x - y) <= Math.max(1, 0.2 * Math.max(x, y));
	return (
		a.closed === b.closed &&
		close(a.w, b.w) &&
		close(a.h, b.h) &&
		close(a.length, b.length) &&
		Math.abs(a.pts.length - b.pts.length) <= Math.max(1, 0.5 * Math.max(a.pts.length, b.pts.length))
	);
};

/** A size's name as patterns write it: lowercase, without "size". */
const sizeWord = (name: string) =>
	name
		.trim()
		.toLowerCase()
		.replace(/^size\s*/, '');

/** The sizes a text names, line by line, when every line is a size's name. */
export function namedSizes(text: string, sizeLayers: readonly string[]): string[] | null {
	const lines = text
		.split('\n')
		.map(l => l.trim())
		.filter(Boolean);
	const sizes = lines.map(l => sizeLayers.find(s => sizeWord(s) === sizeWord(l)));
	if (!lines.length || sizes.some(s => !s)) return null;
	return sizeLayers.filter(s => sizes.includes(s));
}

interface Label {
	size: string;
	/** The middle of its letters. */
	at: Pt;
	height: number;
}

/** The piece's size labels: lines of text that are a size's name ("30", "Size M"). */
function sizeLabels(piece: PdfPiece, sizeLayers: readonly string[]): Label[] {
	return assembleLines(piece.texts.flatMap(t => t.runs ?? [t])).flatMap(line => {
		const named = namedSizes(line.text, sizeLayers);
		const size = named?.length === 1 ? named[0] : undefined;
		// A label on a size layer names that size, or is no size label.
		if (!size || (sizeLayers.includes(line.layer) && line.layer !== size)) return [];
		const [c, s] = [Math.cos(line.angle), Math.sin(line.angle)];
		// Halfway along its baseline, and a third of its height above it (the sheet's y is down).
		const [u, v] = [line.width / 2, -line.size * 0.35];
		return [{ size, at: { x: line.x + u * c - v * s, y: line.y + u * s + v * c }, height: line.size }];
	});
}

/**
 * The column each row takes for the least cost in all, each column taken once (rows no more than
 * columns): the Hungarian method.
 */
export function cheapestAssignment(cost: number[][]): number[] {
	const n = cost.length;
	const m = cost[0]?.length ?? 0;
	const u = new Array<number>(n + 1).fill(0);
	const v = new Array<number>(m + 1).fill(0);
	const owner = new Array<number>(m + 1).fill(0);
	const way = new Array<number>(m + 1).fill(0);
	for (let i = 1; i <= n; i++) {
		owner[0] = i;
		let j0 = 0;
		const minv = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
		const used = new Array<boolean>(m + 1).fill(false);
		do {
			used[j0] = true;
			const i0 = owner[j0];
			let delta = Number.POSITIVE_INFINITY;
			let j1 = 0;
			for (let j = 1; j <= m; j++) {
				if (used[j]) continue;
				const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
				if (cur < minv[j]) {
					minv[j] = cur;
					way[j] = j0;
				}
				if (minv[j] < delta) {
					delta = minv[j];
					j1 = j;
				}
			}
			for (let j = 0; j <= m; j++)
				if (used[j]) {
					u[owner[j]] += delta;
					v[j] -= delta;
				} else minv[j] -= delta;
			j0 = j1;
		} while (owner[j0] !== 0);
		do {
			const j1 = way[j0];
			owner[j0] = owner[j1];
			j0 = j1;
		} while (j0);
	}
	const taken = new Array<number>(n).fill(-1);
	for (let j = 1; j <= m; j++) if (owner[j]) taken[owner[j] - 1] = j - 1;
	return taken;
}

/** Points on a grid, to find what lies near a point quickly. */
class PointGrid<T> {
	private readonly cells = new Map<string, { at: Pt; item: T }[]>();
	private readonly cell: number;

	constructor(cell: number) {
		this.cell = cell;
	}

	add(at: Pt, item: T): void {
		const key = `${Math.floor(at.x / this.cell)},${Math.floor(at.y / this.cell)}`;
		const list = this.cells.get(key);
		if (list) list.push({ at, item });
		else this.cells.set(key, [{ at, item }]);
	}

	/** What lies in the box, and maybe a little beyond it. */
	*within(x0: number, y0: number, x1: number, y1: number): Generator<{ at: Pt; item: T }> {
		for (let i = Math.floor(x0 / this.cell); i <= Math.floor(x1 / this.cell); i++)
			for (let j = Math.floor(y0 / this.cell); j <= Math.floor(y1 / this.cell); j++)
				yield* this.cells.get(`${i},${j}`) ?? [];
	}
}

/**
 * The piece's markings that meet its outlines as notches and darts do: an open line with an end on
 * an outline (both ends, for one that turns, as a V or a slot does), or a closed one with two of
 * its points on an outline.
 */
export function marksOnOutlines(piece: PdfPiece): Set<VectorPath> {
	const grids = piece.outlines.map(o => new EdgeGrid(o.polygon));
	const on = (p: Pt, max: number) => grids.some(g => g.near(p, max) < Number.POSITIVE_INFINITY);
	const found = new Set<VectorPath>();
	for (const path of piece.markings) {
		const m = markOf(path, []);
		const meets = m.closed
			? m.pts.filter(p => on(p, 0.3)).length >= 2
			: m.turns
				? m.ends.every(p => on(p, ON))
				: m.ends.some(p => on(p, ON));
		if (meets) found.add(path);
	}
	return found;
}

/** Each piece's markings and text whose sizes are guessed to be some of the piece's, not all. */
export function guessElementSizes(pieces: readonly PdfPiece[], sizeLayers: readonly string[]): ElementSizes {
	const out: ElementSizes = new Map();
	for (const piece of pieces) guessPiece(piece, sizeLayers, out);
	return out;
}

function guessPiece(piece: PdfPiece, sizeLayers: readonly string[], out: ElementSizes): void {
	for (const t of piece.texts) {
		const named = !sizeLayers.includes(t.layer) && namedSizes(t.text, sizeLayers);
		if (named && named.length < sizeLayers.length) out.set(t, named);
	}
	const outlines: Outline[] = piece.outlines
		.filter(o => sizeLayers.includes(o.layer))
		.map(o => ({ size: o.layer, polygon: o.polygon, grid: new EdgeGrid(o.polygon), area: o.area }));
	const sizes = sizeLayers.filter(l => outlines.some(o => o.size === l));
	if (sizes.length < 2) return;
	/** Some of the piece's sizes, not none or all. */
	const some = (s: readonly string[] | undefined): s is string[] => !!s && s.length > 0 && s.length < sizes.length;
	const marks = piece.markings.map(p => markOf(p, sizeLayers));
	const free = marks.filter(m => !m.layerSize);

	// The outlines some points sit on: the nearest, and those next nearest by steps of no more than
	// MARGIN, so where outlines run within a hair of each other the points are on them all.
	const onAt = (points: Pt[]) => {
		const near = new Map<string, number>();
		for (const o of outlines) {
			let d = Number.POSITIVE_INFINITY;
			for (const p of points) d = Math.min(d, o.grid.near(p, ON));
			near.set(o.size, Math.min(near.get(o.size) ?? Number.POSITIVE_INFINITY, d));
		}
		const byDistance = [...near].filter(([, d]) => d <= ON).sort((a, b) => a[1] - b[1]);
		let n = 1;
		while (n < byDistance.length && byDistance[n][1] - byDistance[n - 1][1] <= MARGIN) n++;
		return byDistance.length ? sizes.filter(s => byDistance.slice(0, n).some(([l]) => l === s)) : undefined;
	};
	for (const m of free) {
		if (m.closed) {
			// A closed mark (a triangle notch) lies along its outline: two of its points on it.
			const touching = m.pts.filter(p => outlines.some(o => o.grid.near(p, 0.3) < Number.POSITIVE_INFINITY));
			m.on = touching.length >= 2 ? onAt(touching) : undefined;
		}
		// A straight line (a slit, a dart's leg) meets its outline with either end, one that turns
		// (a V or a slot) opens with both ends on it.
		else if (!m.turns) m.on = onAt(m.ends);
		else {
			const [a, b] = m.ends.map(p => onAt([p]));
			const both = a?.filter(s => b?.includes(s));
			// Ends on two outlines: a notch reaching from one to the next (see below).
			if (a && b) m.on = both?.length ? both : sizes.filter(s => a.includes(s) || b.includes(s));
		}
		// A mark that runs well across an outline (by half a millimetre each way), as a square of a
		// grid laid over the sheet may, does not sit on it.
		if (m.on) {
			const across = (s: string) =>
				outlines.some(o => {
					if (o.size !== s) return false;
					const sides = m.pts.map(p =>
						o.grid.near(p, 0.5) < Number.POSITIVE_INFINITY ? 0 : pointInPolygon(p, o.polygon) ? 1 : -1
					);
					return sides.includes(1) && sides.includes(-1);
				});
			const on = m.on.filter(s => !across(s));
			m.on = on.length ? on : undefined;
		}
	}
	const outlineOf = (s: string) => outlines.filter(o => o.size === s).sort((a, b) => b.area - a.area)[0];
	const small = (m: Mark) => !m.closed && Math.max(m.w, m.h) <= 15;
	// Which way the piece's notches point, into the piece or out of it, as its clear ones show: a
	// small open mark on one size's outline, its middle off the line.
	let inward = 0;
	let outward = 0;
	for (const m of free) {
		if (m.on?.length !== 1 || !small(m)) continue;
		const { polygon, grid } = outlineOf(m.on[0]);
		if (grid.near(m.centre, 0.3) < Number.POSITIVE_INFINITY) continue;
		if (pointInPolygon(m.centre, polygon)) inward++;
		else outward++;
	}
	const direction = inward >= 3 && inward >= 4 * outward ? 1 : outward >= 3 && outward >= 4 * inward ? -1 : 0;
	/** A mark's sizes as its layer or the outlines it sits on say, when they are some, not all. */
	const evidence = (m: Mark) => (m.layerSize ? [m.layerSize] : some(m.on) ? m.on : undefined);
	/** Whether the mark crosses the outline of a size it does not sit on. */
	const crossesOthers = (m: Mark) =>
		outlines.some(
			o =>
				!m.on?.includes(o.size) &&
				pathPolylines(m.path).some(line => line.some((p, i) => i > 0 && o.grid.crosses(line[i - 1], p)))
		);
	// A graded mark comes a few times per size at most: bigger groups (a grid of squares) are not one.
	const clusters = gradedCopies(free).filter(c => c.length <= 4 * sizes.length);
	const clusterOf = new Map(clusters.flatMap(c => c.map(m => [m, c] as const)));
	const sized = marks.filter(m => m.layerSize);
	for (const m of free) {
		if (!some(m.on)) continue;
		// One of a graded set, whose copies beside it sit on other sizes' outlines or are on their
		// size layers.
		const on = m.on;
		const copies = [
			...(clusterOf.get(m) ?? []),
			...sized.filter(o => dist(o.centre, m.centre) <= MAX_LINK && alike(m, o)),
		];
		const graded = copies.some(o => o !== m && evidence(o)?.every(s => !on.includes(s)));
		// Alone, only a short mark that runs across no other size's outline: a long line drawn
		// once is every size's, though it ends on one size's outline only.
		if (!graded && (Math.max(m.w, m.h) > 15 || crossesOthers(m))) continue;
		m.sizes = on;
		// A notch reaching from its outline to the next (graded outlines as far apart as it is long)
		// is on the outline it points away from: the smallest one round its middle, for notches
		// pointing in, or the largest one not round it, for notches pointing out.
		if (on.length > 1 && small(m) && direction) {
			const round = on.filter(s => pointInPolygon(m.centre, outlineOf(s).polygon) === direction > 0);
			const area = (s: string) => outlineOf(s).area;
			if (round.length) m.sizes = [round.reduce((a, b) => (area(b) < area(a) === direction > 0 ? b : a))];
		}
	}

	const labels = sizeLabels(piece, sizeLayers).filter(l => sizes.includes(l.size));
	for (const c of clusters) labelCopies(c, labels, sizes.length, some);
	for (const c of clusters) stacked(c, sizes);
	for (const c of clusters) eliminate(c, sizes, some);
	for (const c of clusters) inStep(c, outlines, sizes, some);
	attachToSized(marks, some);

	for (const m of free) if (some(m.sizes)) out.set(m.path, m.sizes);
}

/**
 * Marks alike and side by side: groups of copies a graded mark may be, one or a few per size.
 * Copies link up to two and a half times the spacing of the nearest alike marks (exact
 * duplicates aside), so a row of dots a few millimetres apart and notches a few centimetres apart
 * along a waistband each make one group.
 */
function gradedCopies(marks: Mark[]): Mark[][] {
	const grid = new PointGrid<number>(8);
	for (const [i, m] of marks.entries()) grid.add(m.centre, i);
	const around = (m: Mark, r: number) =>
		[...grid.within(m.centre.x - r, m.centre.y - r, m.centre.x + r, m.centre.y + r)].filter(
			({ at, item }) => marks[item] !== m && dist(at, m.centre) <= r && alike(m, marks[item])
		);
	const spacing = marks.map(m => {
		for (let r = 8; ; r = Math.min(MAX_LINK, 2 * r)) {
			const ds = around(m, r)
				.map(({ at }) => dist(at, m.centre))
				.filter(d => d >= 0.5);
			if (ds.length || r === MAX_LINK) return ds.length ? Math.min(...ds) : MAX_LINK;
		}
	});
	const link = (i: number) => Math.min(MAX_LINK, Math.max(8, 2.5 * spacing[i]));
	const group = marks.map((_, i) => i);
	const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
	for (const [i, m] of marks.entries())
		for (const { at, item: j } of around(m, link(i)))
			if (dist(at, m.centre) <= Math.min(link(i), link(j))) group[root(i)] = root(j);
	const groups = new Map<number, Mark[]>();
	for (const [i, m] of marks.entries()) {
		const g = groups.get(root(i));
		if (g) g.push(m);
		else groups.set(root(i), [m]);
	}
	return [...groups.values()].filter(g => g.length > 1);
}

/**
 * Copies by their sizes' labels: each copy takes the label it is matched with, the labels beside
 * the copies shared out for the least distance in all, so a column of labels beside a row of dots
 * goes one to a dot. A copy's label must be within four letter heights, and not much farther than
 * its nearest label; it must be one of the sizes it sits on, if it sits on some; and the copies'
 * labels must name two sizes or more, no size more often than a fair share.
 */
function labelCopies(copies: Mark[], labels: Label[], sizeCount: number, some: (s?: string[]) => s is string[]): void {
	const reach = (l: Label) => 4 * l.height;
	const near = labels.filter(l => copies.some(m => dist(m.centre, l.at) <= reach(l)));
	if (near.length < 2) return;
	const far = Math.max(...near.map(reach)) ** 2;
	const cost = copies.map(m => [
		...near.map(l => (dist(m.centre, l.at) <= reach(l) ? dist(m.centre, l.at) ** 2 : 4 * far)),
		...copies.map(() => far),
	]);
	const taken = cheapestAssignment(cost);
	const claims = new Map<Mark, string>();
	for (const [i, m] of copies.entries()) {
		const label = near[taken[i]];
		if (!label) continue;
		const d = dist(m.centre, label.at);
		const nearest = Math.min(...near.map(l => dist(m.centre, l.at)));
		if (d > reach(label) || d > 1.5 * nearest + 1) continue;
		if (some(m.on) && !m.on.includes(label.size)) continue;
		claims.set(m, label.size);
	}
	const share = Math.ceil(copies.length / sizeCount);
	const counts = new Map<string, number>();
	for (const s of claims.values()) counts.set(s, (counts.get(s) ?? 0) + 1);
	if (counts.size < 2) return;
	for (const [m, s] of claims)
		if ((counts.get(s) ?? 0) <= share && (!m.sizes || (m.sizes.length > 1 && m.sizes.includes(s)))) m.sizes = [s];
}

/**
 * Copies drawn on top of each other, one per size: where the outlines run together, each size may
 * draw its copy of a notch in the same place. One goes to each size, so each comes in once.
 */
function stacked(copies: Mark[], sizes: string[]): void {
	const stacks = new Map<string, Mark[]>();
	for (const m of copies) {
		const key = `${Math.round(m.centre.x * 20)},${Math.round(m.centre.y * 20)}`;
		const stack = stacks.get(key);
		if (stack) stack.push(m);
		else stacks.set(key, [m]);
	}
	for (const stack of stacks.values())
		if (stack.length === sizes.length && stack.every(m => !m.sizes && (!m.on || m.on.length === sizes.length)))
			for (const [i, m] of stack.entries()) m.sizes = [sizes[i]];
}

/**
 * Copies as many per size as each other (a notch drawn once per size, or a double notch twice): a
 * copy that could be several sizes takes the one left when the other copies have the rest.
 */
function eliminate(copies: Mark[], sizes: string[], some: (s?: string[]) => s is string[]): void {
	if (copies.length % sizes.length) return;
	const share = copies.length / sizes.length;
	const counts = new Map<string, number>();
	for (const m of copies) if (m.sizes?.length === 1) counts.set(m.sizes[0], (counts.get(m.sizes[0]) ?? 0) + 1);
	if ([...counts.values()].some(n => n > share)) return;
	for (let changed = true; changed; ) {
		changed = false;
		for (const m of copies) {
			if (m.sizes?.length === 1) continue;
			const open = (m.sizes ?? (some(m.on) ? m.on : sizes)).filter(s => (counts.get(s) ?? 0) < share);
			if (open.length === 1) {
				m.sizes = open;
				counts.set(open[0], (counts.get(open[0]) ?? 0) + 1);
				changed = true;
			}
		}
	}
}

/** A point's distance to a polygon: positive inside it, negative outside. */
const depth = (p: Pt, poly: Pt[]) => {
	let d = Number.POSITIVE_INFINITY;
	for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % poly.length]));
	return pointInPolygon(p, poly) ? d : -d;
};

/** How long a polygon's sides are in all. */
const perimeter = (poly: Pt[]) => poly.reduce((sum, p, i) => sum + dist(p, poly[(i + 1) % poly.length]), 0);

/**
 * One copy per size in a row, some or all with no other sign of their sizes: matched to the sizes in the
 * order the outlines nest (by area), from one end of the row or the other, whichever keeps in
 * step with the outlines. In step, each copy is as far inside its own outline as the others are
 * inside theirs, and as far across and down its outline's bounds: the two spreads together must
 * be under two thirds of the other way's. The copies must also be no farther apart than the
 * outlines grow from size to size (half the growth of their length round, give or take half), so
 * a row of marks the same for every size, such as buttons down a front, is left alone. Copies
 * whose sizes are known otherwise (by their labels, or the outlines they sit on) must agree.
 */
function inStep(copies: Mark[], outlines: Outline[], sizes: string[], some: (s?: string[]) => s is string[]): void {
	if (copies.length !== sizes.length || copies.every(m => m.sizes?.length === 1)) return;
	// The row's direction: the line through the copies that they spread along most.
	const c = copies.map(m => m.centre);
	const mean = { x: c.reduce((s, p) => s + p.x, 0) / c.length, y: c.reduce((s, p) => s + p.y, 0) / c.length };
	let [sxx, sxy, syy] = [0, 0, 0];
	for (const p of c) {
		sxx += (p.x - mean.x) ** 2;
		sxy += (p.x - mean.x) * (p.y - mean.y);
		syy += (p.y - mean.y) ** 2;
	}
	const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
	const along = (p: Pt) => (p.x - mean.x) * Math.cos(angle) + (p.y - mean.y) * Math.sin(angle);
	const row = [...copies].sort((a, b) => along(a.centre) - along(b.centre));
	// The sizes in the order their outlines nest, smallest first.
	const outline = (s: string) => outlines.filter(o => o.size === s).sort((a, b) => b.area - a.area)[0];
	const nested = [...sizes].sort((a, b) => outline(a).area - outline(b).area);
	const growth =
		(perimeter(outline(nested[nested.length - 1]).polygon) - perimeter(outline(nested[0]).polygon)) /
		(sizes.length - 1);
	const gaps = row
		.slice(1)
		.map((m, i) => dist(m.centre, row[i].centre))
		.sort((a, b) => a - b);
	if (gaps[Math.floor(gaps.length / 2)] > 0.75 * growth) return;
	const bounds = new Map(
		sizes.map(s => {
			const xs = outline(s).polygon.map(p => p.x);
			const ys = outline(s).polygon.map(p => p.y);
			const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
			return [s, { x0, y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 }];
		})
	);
	const range = (v: number[]) => Math.max(...v) - Math.min(...v);
	const meanW = [...bounds.values()].reduce((s, b) => s + b.w, 0) / sizes.length;
	const meanH = [...bounds.values()].reduce((s, b) => s + b.h, 0) / sizes.length;
	const spread = (order: string[]) => {
		const depths = row.map((m, i) => depth(m.centre, outline(order[i]).polygon));
		const box = order.map(s => bounds.get(s)!);
		const across = row.map((m, i) => (m.centre.x - box[i].x0) / box[i].w);
		const down = row.map((m, i) => (m.centre.y - box[i].y0) / box[i].h);
		return range(depths) + Math.max(range(across) * meanW, range(down) * meanH);
	};
	const forward = spread(nested);
	const backward = spread([...nested].reverse());
	const [best, other, order] =
		forward <= backward ? [forward, backward, nested] : [backward, forward, [...nested].reverse()];
	if (best > (2 / 3) * other) return;
	// Copies whose sizes are known already must agree.
	if (row.some((m, i) => !(m.sizes ?? (some(m.on) ? m.on : sizes)).includes(order[i]))) return;
	for (const [i, m] of row.entries()) m.sizes = [order[i]];
}

/**
 * Marks off the outlines whose ends meet sized marks only (a dart's point where its legs meet, or
 * a dot at the end of a size's placement line): on those marks' sizes together.
 */
function attachToSized(marks: Mark[], some: (s?: string[]) => s is string[]): void {
	const grid = new PointGrid<Mark>(2);
	for (const m of marks) for (const p of m.pts) grid.add(p, m);
	const known = (m: Mark) => (m.layerSize ? [m.layerSize] : m.sizes);
	for (let pass = 0; pass < 3; pass++) {
		let changed = false;
		for (const m of marks) {
			// Small marks only: a dot or a cross, not a box round a label that lines run into.
			if (m.layerSize || m.sizes || m.on || Math.max(m.w, m.h) > 10) continue;
			const touching = new Set<Mark>();
			for (const p of m.pts)
				for (const { at, item } of grid.within(p.x - 0.5, p.y - 0.5, p.x + 0.5, p.y + 0.5))
					if (item !== m && dist(at, p) <= 0.5) touching.add(item);
			// A small mark (a dot or a cross) drawn round another's end.
			if (Math.max(m.w, m.h) <= 8) {
				const [x0, y0] = [m.centre.x - m.w / 2 - 0.5, m.centre.y - m.h / 2 - 0.5];
				const [x1, y1] = [m.centre.x + m.w / 2 + 0.5, m.centre.y + m.h / 2 + 0.5];
				for (const { at, item } of grid.within(x0, y0, x1, y1))
					if (item !== m && at.x >= x0 && at.x <= x1 && at.y >= y0 && at.y <= y1) touching.add(item);
			}
			const each = [...touching].map(known);
			if (!each.length || each.some(s => !some(s))) continue;
			const union = [...new Set(each.flat())];
			if (!some(union)) continue;
			m.sizes = union;
			changed = true;
		}
		if (!changed) break;
	}
}
