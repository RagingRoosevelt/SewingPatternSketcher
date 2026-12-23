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
}

export interface PdfPatternOptions {
	/** Layers that each draw one size. Others are drawn on every size. */
	sizeLayers: string[];
	/** Endpoints closer than this (mm) join when chaining paths into loops. */
	joinTolerance?: number;
	/** Loops smaller than this (mm²) are markings, not pieces. */
	minPieceArea?: number;
}

/** Layer names that look like sizes: XS, S, M, L, XL, 2XL, XXL, or 1-3 digit numbers, maybe after "size". */
export function guessSizeLayers(layers: string[]): string[] {
	return layers.filter(l => /^(size\s*)?(\d?X{0,3}[SML]|\d{1,3})$/i.test(l.trim()));
}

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

const area = (poly: Pt[]) => {
	let a = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
	return Math.abs(a / 2);
};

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

/**
 * Rebuilds text blocks from runs: runs on one baseline join into a line, ordered along it; lines
 * a line-height apart with the same size and direction join into a block.
 * Layers are ignored: authoring slips put stray letters of a label on a size layer.
 */
export function assembleText(runs: VectorText[]): VectorText[] {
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
	const lines: { run: VectorText; u: number; v: number; text: string; end: number; runs: VectorText[] }[] = [];
	for (const b of baselines) {
		let line: (typeof lines)[number] | null = null;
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
	// A line's layer is the one most of its letters are on, so a stray letter does not move it.
	const layerOf = (l: (typeof lines)[number]) => {
		const chars = new Map<string, number>();
		for (const r of l.runs) chars.set(r.layer, (chars.get(r.layer) ?? 0) + r.text.length);
		return [...chars].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
	};
	const blocks: { first: (typeof lines)[number]; layer: string; lastV: number; text: string; runs: VectorText[] }[] =
		[];
	for (const l of lines.sort((a, b) => a.v - b.v)) {
		const layer = layerOf(l);
		// Lines join into a block only on one layer: size labels stacked by a mark are separate.
		const block = blocks.find(
			b =>
				b.layer === layer &&
				Math.abs(b.first.run.angle - l.run.angle) < 0.01 &&
				// A label may set the piece name larger than the title around it.
				Math.max(b.first.run.size, l.run.size) / Math.min(b.first.run.size, l.run.size) < 1.5 &&
				l.v - b.lastV > 0 &&
				l.v - b.lastV < Math.max(b.first.run.size, l.run.size) * 1.8 &&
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

/** Chains one layer's stroked paths into closed loops; returns loops and the paths left over. */
function chainLoops(
	paths: VectorPath[],
	tol: number,
	/** Open paths of shared layers, which a loop may borrow (a fold line drawn once for all sizes). */
	shared: VectorPath[] = []
): { loops: { paths: VectorPath[]; polygon: Pt[] }[]; rest: VectorPath[] } {
	interface Piece {
		path: VectorPath;
		pts: Pt[];
		borrowed?: boolean;
	}
	const loops: { paths: VectorPath[]; polygon: Pt[] }[] = [];
	const open: Piece[] = [];
	for (const path of paths) {
		const subs = flatten(path.segments);
		// shortcut: a path with several subpaths is treated by its first; Illustrator outlines have one.
		const pts = subs[0];
		if (!pts || pts.length < 2) continue;
		if (dist(pts[0], pts[pts.length - 1]) <= tol) loops.push({ paths: [path], polygon: pts });
		else open.push({ path, pts });
	}
	const borrowable: Piece[] = shared.flatMap(path => {
		const pts = flatten(path.segments)[0];
		return pts && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) > tol ? [{ path, pts, borrowed: true }] : [];
	});
	// Greedy chaining: grow a chain from each unused open path until it closes or gets stuck.
	const used = new Set<Piece>();
	const rest: VectorPath[] = [];
	for (const start of open) {
		if (used.has(start)) continue;
		used.add(start);
		const chain: Piece[] = [start];
		let pts = [...start.pts];
		for (;;) {
			const end = pts[pts.length - 1];
			if (chain.length > 1 && dist(end, pts[0]) <= tol) break;
			// Where several sizes' lines meet at one corner, continue with the same line style.
			const style = (p: VectorPath) => `${p.width.toFixed(2)}|${p.dash.join(',')}`;
			// Prefer the style of the chain's longest path: a thin fold line between two outline
			// paths must not hand the chain to another size's fold line.
			const want = style(chain.reduce((a, b) => (b.pts.length > a.pts.length ? b : a)).path);
			const atStart = (o: Piece) => dist(o.pts[0], pts[0]) <= tol || dist(o.pts[o.pts.length - 1], pts[0]) <= tol;
			let next: Piece | undefined;
			let reversed = false;
			let best = -1;
			for (const o of [...open, ...borrowable]) {
				if (used.has(o) || chain.includes(o)) continue;
				const fwd = dist(o.pts[0], end) <= tol;
				if (!fwd && dist(o.pts[o.pts.length - 1], end) > tol) continue;
				// Closing the loop beats everything; then the same style; then the loop's own layer.
				const score =
					(chain.length > 1 && atStart(o) ? 4 : 0) + (style(o.path) === want ? 2 : 0) + (o.borrowed ? 0 : 1);
				if (score > best) {
					best = score;
					next = o;
					reversed = !fwd;
				}
			}
			if (!next) break;
			if (!next.borrowed) used.add(next);
			chain.push(next);
			pts = pts.concat(reversed ? [...next.pts].reverse() : next.pts);
		}
		if (chain.length > 1 && dist(pts[pts.length - 1], pts[0]) <= tol)
			loops.push({ paths: chain.map(c => c.path), polygon: pts });
		else rest.push(...chain.filter(c => !c.borrowed).map(c => c.path));
	}
	return { loops, rest };
}

/** A loop's line style: that of its longest path. */
const loopStyle = (paths: VectorPath[]) => {
	const p = paths.reduce((a, b) => (b.segments.length > a.segments.length ? b : a));
	return `${p.width.toFixed(2)}|${p.dash.map(d => d.toFixed(1)).join(',')}`;
};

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

	// The page frame and print-shop borders are loops too: drop loops that hold most of the page.
	const pageArea = page.widthMm * page.heightMm;
	const candidates = outlines.filter(o => o.area < pageArea * 0.6);
	for (const o of outlines) if (!candidates.includes(o)) leftovers.push(...o.paths);

	// Each size draws its outlines in its own line style (the size legend): the style of the
	// layer's largest outline.
	const styleOf = (o: PdfPieceOutline) => loopStyle(o.paths);
	const sizeStyle = new Map<string, string>();
	for (const o of [...candidates].sort((a, b) => b.area - a.area))
		if (isSize.has(o.layer) && !sizeStyle.has(o.layer)) sizeStyle.set(o.layer, styleOf(o));

	// Group outlines: largest first; an outline joins the group whose largest outline contains its centre.
	const pieces: PdfPiece[] = [];
	for (const o of [...candidates].sort((a, b) => b.area - a.area)) {
		const c = centroid(o.polygon);
		const host = pieces.find(p => pointInPolygon(c, p.outlines[0].polygon));
		if (!host) {
			pieces.push({ name: '', outlines: [o], markings: [], texts: [] });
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
	for (const p of pieces)
		p.outlines.sort((a, b) => Number(isSize.has(b.layer)) - Number(isSize.has(a.layer)) || b.area - a.area);

	const owner = (pt: Pt) => pieces.find(p => p.outlines.some(o => pointInPolygon(pt, o.polygon)));
	for (const m of leftovers) owner(firstPoint(m))?.markings.push(m);
	for (const t of assembleText(page.texts)) owner(t)?.texts.push(t);

	// A piece's label holds a cutting line ("Cut 2 Self"). Its leading lines that other labels
	// share are the pattern's title; the lines after them, up to the cutting line, name the piece.
	const isCut = (l: string) => /^cut\s+\d/i.test(l);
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
