/**
 * Reads a pattern PDF's size legend (PCE-13). Most pattern PDFs draw each size on its own layer;
 * some draw every size on one layer, or have no layers at all, and tell the sizes apart only by
 * line style, as the sheet's size legend shows: each size's name beside a short line drawn in its
 * style ("size 30 – - – -"). The legend's sizes then become layers of their own, so a piece's
 * outlines and markings are found for each size as in a PDF with a layer per size.
 */
import { assembleLines, lineStyle, SIZE_NAME } from './pdfPattern';
import type { VectorPage, VectorPath } from './pdfVectors';

interface Pt {
	x: number;
	y: number;
}

export interface SizeLegendEntry {
	/** The size's name as the legend writes it ("size 30", "M"). */
	name: string;
	/** Its line style (see lineStyle). */
	style: string;
}

/** A legend entry where it is, along its text's baseline (u) and across it (v), and its sample line. */
interface Placed extends SizeLegendEntry {
	u: number;
	v: number;
	angle: number;
	size: number;
	sample: VectorPath;
}

/** A stroked path's ends, when it is one straight line (a run of segments along one line). */
function straight(p: VectorPath): [Pt, Pt] | null {
	if (!p.stroke || p.segments[0]?.kind !== 'M' || p.segments.length < 2) return null;
	if (p.segments.slice(1).some(s => s.kind !== 'L')) return null;
	const pts = p.segments.map(s => s as Pt);
	const [a, b] = [pts[0], pts[pts.length - 1]];
	const len = Math.hypot(b.x - a.x, b.y - a.y);
	if (len < 1) return null;
	const off = (q: Pt) => Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) / len;
	return pts.every(q => off(q) < 0.3) ? [a, b] : null;
}

/** "size39", "Size  M": a size's name with its words one space apart. */
const tidy = (text: string) =>
	text
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/^(size)\s*/i, '$1 ');

/**
 * The size names on a page that have a sample line beside them, each with that line's style: a
 * straight line along the name's baseline, about the height of its letters' middle, at least two
 * letters long, starting or ending within four letters of the name.
 */
function entriesOn(page: VectorPage): Placed[] {
	const samples = page.paths.flatMap(p => {
		const ends = straight(p);
		return ends ? [{ path: p, ends }] : [];
	});
	const found: Placed[] = [];
	for (const line of assembleLines(page.texts)) {
		if (!SIZE_NAME.test(line.text)) continue;
		const [c, s, h] = [Math.cos(line.angle), Math.sin(line.angle), line.size];
		const u = (q: Pt) => q.x * c + q.y * s;
		const v = (q: Pt) => -q.x * s + q.y * c;
		const [u0, v0] = [u(line), v(line)];
		const u1 = u0 + line.width;
		let best: { path: VectorPath; gap: number } | null = null;
		for (const { path, ends } of samples) {
			const [va, vb] = ends.map(v);
			const mid = (va + vb) / 2 - v0;
			if (Math.abs(va - vb) > 0.3 || mid < -1.2 * h || mid > 0.5 * h) continue;
			const [lo, hi] = [Math.min(...ends.map(u)), Math.max(...ends.map(u))];
			if (hi - lo < 2 * h) continue;
			const gap = lo >= u1 - 0.2 * h ? lo - u1 : hi <= u0 + 0.2 * h ? u0 - hi : Number.POSITIVE_INFINITY;
			if (gap <= 4 * h && (!best || gap < best.gap)) best = { path, gap };
		}
		if (best)
			found.push({
				name: tidy(line.text),
				style: lineStyle(best.path),
				u: u0,
				v: v0,
				angle: line.angle,
				size: h,
				sample: best.path,
			});
	}
	return found;
}

/**
 * The legends on a page: entries set out in a column or a row, at one text size, each size named
 * once with a style of its own. Size names beside lines of one style (a measurements table) are
 * no legend.
 */
function legendsOn(page: VectorPage): Placed[][] {
	const entries = entriesOn(page);
	const group = entries.map((_, i) => i);
	const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
	for (const [i, a] of entries.entries())
		for (const [j, b] of entries.entries()) {
			if (j <= i || Math.abs(a.angle - b.angle) > 0.01 || Math.abs(a.size - b.size) > 0.05 * a.size) continue;
			const [du, dv] = [Math.abs(a.u - b.u), Math.abs(a.v - b.v)];
			if ((du < 1.5 * a.size && dv < 3 * a.size) || (dv < 0.3 * a.size && du < 25 * a.size)) group[root(i)] = root(j);
		}
	const groups = new Map<number, Placed[]>();
	for (const [i, e] of entries.entries()) groups.set(root(i), [...(groups.get(root(i)) ?? []), e]);
	const distinct = (keys: string[]) => new Set(keys).size === keys.length;
	return [...groups.values()]
		.filter(g => g.length >= 2 && distinct(g.map(e => e.name.toLowerCase())) && distinct(g.map(e => e.style)))
		.map(g => g.sort((a, b) => a.v - b.v || a.u - b.u));
}

/**
 * The size legend the pages show, sizes in the legend's order. A legend may be split over pages
 * (a print-at-home file's legend crossing a page edge) or repeated: its parts join, and a size or
 * a style the legend has already given another way is left out. Empty when there is no legend of
 * two sizes or more.
 */
export function readSizeLegend(pages: VectorPage[]): SizeLegendEntry[] {
	const legend: SizeLegendEntry[] = [];
	for (const page of pages)
		for (const part of legendsOn(page))
			for (const { name, style } of part)
				if (!legend.some(e => e.name.toLowerCase() === name.toLowerCase() || e.style === style))
					legend.push({ name, style });
	return legend.length >= 2 ? legend : [];
}

/**
 * The pages with each size's lines on a layer named for the size, where a layer draws several of
 * the legend's sizes (two or more of its styles, besides the legend's own sample lines); a PDF
 * with a layer per size is left as it is. A size whose style is the sheet's plain line too, drawn
 * far more than the others' styles (more than three times as often as most), can't be told from
 * the sheet's other lines: its lines stay where they are, and its outlines are found in the pieces
 * the other sizes draw (see PdfPatternOptions.sizeStyles). Each page lists every size as a layer,
 * in the legend's order. Null when no layer draws several sizes, or the other sizes' styles are
 * not drawn about as often as each other (within a factor of two of the middle one), each at least
 * twice: each size draws its own outline of every graded piece, but some PDFs fit each line's
 * dashes to its length, so a legend's samples and the sizes' outlines differ, and only some match.
 */
export function legendLayers(pages: VectorPage[], legend: SizeLegendEntry[]): VectorPage[] | null {
	const sizeOf = new Map(legend.map(e => [e.style, e.name]));
	// What the pages draw in the legend's styles, but for the legend's own sample lines.
	const samples = new Set(pages.flatMap(page => legendsOn(page).flatMap(part => part.map(e => e.sample))));
	const drawn = new Map<string, Map<string, number>>();
	for (const page of pages)
		for (const p of page.paths) {
			const style = p.stroke && !samples.has(p) ? lineStyle(p) : '';
			if (!sizeOf.has(style)) continue;
			const counts = drawn.get(p.layer) ?? new Map<string, number>();
			counts.set(style, (counts.get(style) ?? 0) + 1);
			drawn.set(p.layer, counts);
		}
	const mixed = new Set([...drawn].filter(([, counts]) => counts.size >= 2).map(([l]) => l));
	if (!mixed.size) return null;
	const total = (style: string) => [...mixed].reduce((n, l) => n + (drawn.get(l)?.get(style) ?? 0), 0);
	const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
	const own = new Set(
		legend
			.filter(e => total(e.style) <= 3 * median(legend.filter(o => o !== e).map(o => total(o.style))))
			.map(e => e.style)
	);
	const typical = median([...own].map(total));
	if ([...own].some(style => total(style) < Math.max(2, typical / 2) || total(style) > 2 * typical)) return null;
	const names = legend.map(e => e.name);
	return pages.map(page => ({
		...page,
		paths: page.paths.map(p => {
			const style = p.stroke && mixed.has(p.layer) ? lineStyle(p) : '';
			return own.has(style) ? { ...p, layer: sizeOf.get(style)! } : p;
		}),
		layers: [...page.layers, ...names.filter(n => !page.layers.includes(n))],
	}));
}
