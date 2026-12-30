/**
 * Puts together the pages of a pattern PDF whose pieces run from page to page (PCE-13): a
 * copy-shop file that splits a long sheet over a few pages ("tape page 1 to page 2 here"), or a
 * print-at-home file of many small pages taped into a grid. Each page draws whole every path
 * that crosses it, so a piece's outline is complete on no one page; pages that draw the same paths
 * shifted by about a page's width or height are tiles of one sheet. Where the pages give too
 * little to line them up, the user says how they fit (a grid of pages, how many across, how much
 * they overlap) and each page is then snapped to what it shares with the pages beside it.
 */
import type { PathSegment, VectorPage, VectorPath, VectorText } from './pdfVectors';

interface Pt {
	x: number;
	y: number;
}

/** Pages put together into one sheet: each page and where its top left corner sits. */
export interface PageSheet {
	pages: number[];
	at: Pt[];
}

/**
 * How the user says pages fit together, as a pattern's assembly map shows them: rows of pages,
 * left to right, an empty spot where the map has no page; and roughly how much each page overlaps
 * the one before it in its row, and the one above it, in mm.
 */
export interface PageLayout {
	/** Pages from 0; null for an empty spot. */
	rows: (number | null)[][];
	overlapX: number;
	overlapY: number;
}

const segmentPoints = (s: PathSegment): Pt[] =>
	s.kind === 'Z'
		? []
		: s.kind === 'C'
			? [
					{ x: s.x1, y: s.y1 },
					{ x: s.x2, y: s.y2 },
					{ x: s.x, y: s.y },
				]
			: [{ x: s.x, y: s.y }];
const points = (p: VectorPath): Pt[] => p.segments.flatMap(segmentPoints);

/** A path's shape wherever it is drawn: its layer, style and points from its first. */
function shape(p: VectorPath): string {
	const pts = points(p);
	const o = pts[0];
	const rel = pts.map(q => `${(q.x - o.x).toFixed(1)},${(q.y - o.y).toFixed(1)}`).join(' ');
	return `${p.layer}|${p.width.toFixed(2)}|${p.dash.map(d => d.toFixed(1)).join(',')}|${p.segments.map(s => s.kind).join('')}|${rel}`;
}

/** Paths a page draws past its edges, by more than this (mm), carry on onto another page. */
const OFF = 1;

const runsOffPage = (pts: Pt[], page: VectorPage, by = OFF) =>
	pts.some(q => q.x < -by || q.y < -by || q.x > page.widthMm + by || q.y > page.heightMm + by);

/**
 * Paths to line pages up by: those that run off the page, which a page it tiles with draws too.
 * Only paths at least 10 mm across and drawn once on the page (a path drawn twice in one place
 * counts once): a pattern may repeat a piece on several pages, and those copies, inside their
 * pages, say nothing about how pages tile.
 */
function landmarks(page: VectorPage): Map<string, Pt> {
	const seen = new Map<string, Pt | null>();
	for (const p of page.paths) {
		if (p.segments.length < 2) continue;
		const pts = points(p);
		const xs = pts.map(q => q.x);
		const ys = pts.map(q => q.y);
		if (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) < 10) continue;
		if (!runsOffPage(pts, page)) continue;
		const key = shape(p);
		const was = seen.get(key);
		if (was && Math.abs(was.x - pts[0].x) < 0.05 && Math.abs(was.y - pts[0].y) < 0.05) continue;
		seen.set(key, seen.has(key) ? null : pts[0]);
	}
	return new Map([...seen].filter((e): e is [string, Pt] => e[1] !== null));
}

/**
 * The shifts from page a's drawing to page b's that their shared paths agree on, most agreed
 * first, each with how many paths agree; only shifts within `window` of `near` when given.
 */
function shifts(la: Map<string, Pt>, lb: Map<string, Pt>, near?: Pt, window?: Pt): { shift: Pt; votes: number }[] {
	const bins = new Map<string, Pt[]>();
	for (const [key, p] of la) {
		const q = lb.get(key);
		if (!q) continue;
		const d = { x: q.x - p.x, y: q.y - p.y };
		if (near && window && (Math.abs(d.x - near.x) > window.x || Math.abs(d.y - near.y) > window.y)) continue;
		const bin = `${Math.round(d.x)},${Math.round(d.y)}`;
		bins.set(bin, [...(bins.get(bin) ?? []), d]);
	}
	// A shift falling on a bin's edge splits between neighbours: count each bin with its neighbours.
	const found = [...bins.keys()].map(bin => {
		const [x, y] = bin.split(',').map(Number);
		const all: Pt[] = [];
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++) all.push(...(bins.get(`${x + dx},${y + dy}`) ?? []));
		return {
			shift: { x: all.reduce((s, d) => s + d.x, 0) / all.length, y: all.reduce((s, d) => s + d.y, 0) / all.length },
			votes: all.length,
		};
	});
	return found.sort((a, b) => b.votes - a.votes);
}

/**
 * How far page b's drawing is shifted from page a's, when they tile: at least three of the paths
 * both draw agree on one shift, and that shift puts b beside a (touching, or overlapping a little).
 */
function tileShift(
	a: VectorPage,
	b: VectorPage,
	la: Map<string, Pt>,
	lb: Map<string, Pt>
): { shift: Pt; votes: number } | null {
	const [best] = shifts(la, lb);
	if (!best || best.votes < 3) return null;
	// b's top left corner in a's space, then how much the two pages overlap.
	const [x, y] = [-best.shift.x, -best.shift.y];
	const overlapX = Math.min(a.widthMm, x + b.widthMm) - Math.max(0, x);
	const overlapY = Math.min(a.heightMm, y + b.heightMm) - Math.max(0, y);
	const slack = 0.05;
	// Side by side (one overlap a sliver, the other the pages' common side) or one above the other.
	const beside =
		overlapX >= -slack * a.widthMm &&
		overlapX <= 0.3 * Math.min(a.widthMm, b.widthMm) &&
		overlapY >= 0.5 * Math.min(a.heightMm, b.heightMm);
	const below =
		overlapY >= -slack * a.heightMm &&
		overlapY <= 0.3 * Math.min(a.heightMm, b.heightMm) &&
		overlapX >= 0.5 * Math.min(a.widthMm, b.widthMm);
	return beside || below ? best : null;
}

/** The pages (all, or those given) grouped into sheets by what they share, in page order. */
export function arrangePages(pages: VectorPage[], among: number[] = pages.map((_, i) => i)): PageSheet[] {
	const marks = new Map(among.map(i => [i, landmarks(pages[i])]));
	const links: { a: number; b: number; shift: Pt; votes: number }[] = [];
	for (const [k, a] of among.entries())
		for (const b of among.slice(k + 1)) {
			const found = tileShift(pages[a], pages[b], marks.get(a)!, marks.get(b)!);
			if (found) links.push({ a, b, ...found });
		}
	// The best supported links first; a link between pages already in one sheet is not needed, nor
	// one that would lay a page over another (tiles overlap only along their edges).
	links.sort((x, y) => y.votes - x.votes);
	const sheetOf = new Map(among.map(i => [i, i]));
	const at = new Map(among.map(i => [i, { x: 0, y: 0 }]));
	const stacked = (i: number, p: Pt, j: number) => {
		const [q, a, b] = [at.get(j)!, pages[i], pages[j]];
		const ox = Math.min(p.x + a.widthMm, q.x + b.widthMm) - Math.max(p.x, q.x);
		const oy = Math.min(p.y + a.heightMm, q.y + b.heightMm) - Math.max(p.y, q.y);
		return ox > 0.3 * Math.min(a.widthMm, b.widthMm) && oy > 0.3 * Math.min(a.heightMm, b.heightMm);
	};
	for (const { a, b, shift } of links) {
		const [sa, sb] = [sheetOf.get(a)!, sheetOf.get(b)!];
		if (sa === sb) continue;
		// Move b's sheet into a's: b's corner is a's corner less the shift.
		const move = { x: at.get(a)!.x - shift.x - at.get(b)!.x, y: at.get(a)!.y - shift.y - at.get(b)!.y };
		const moving = among.filter(i => sheetOf.get(i) === sb);
		const staying = among.filter(i => sheetOf.get(i) === sa);
		if (moving.some(i => staying.some(j => stacked(i, { x: at.get(i)!.x + move.x, y: at.get(i)!.y + move.y }, j))))
			continue;
		for (const i of among)
			if (sheetOf.get(i) === sb) {
				at.set(i, { x: at.get(i)!.x + move.x, y: at.get(i)!.y + move.y });
				sheetOf.set(i, sa);
			}
	}
	const sheets = new Map<number, PageSheet>();
	for (const i of among) {
		const s = sheets.get(sheetOf.get(i)!) ?? { pages: [], at: [] };
		s.pages.push(i);
		s.at.push(at.get(i)!);
		sheets.set(sheetOf.get(i)!, s);
	}
	return [...sheets.values()].sort((a, b) => a.pages[0] - b.pages[0]);
}

/**
 * The pages arranged into a sheet for each of the user's layouts, and as they fit by themselves
 * outside them. Each page of a layout goes where the layout puts it beside the pages already
 * placed (after the one before it in its row, or below the one above it), then moves to where the
 * paths it shares with them line up, if any do near there: the layout's overlap need only be rough.
 */
export function arrangeLayouts(pages: VectorPage[], layouts: PageLayout[]): PageSheet[] {
	const sheets: PageSheet[] = [];
	const taken = new Set<number>();
	for (const layout of layouts) {
		const cells: { page: number; row: number; col: number }[] = [];
		for (const [row, line] of layout.rows.entries())
			for (const [col, page] of line.entries())
				if (page !== null && page >= 0 && page < pages.length && !taken.has(page)) {
					taken.add(page);
					cells.push({ page, row, col });
				}
		if (cells.length) sheets.push({ pages: cells.map(c => c.page), at: placeLayout(pages, cells, layout) });
	}
	const rest = pages.map((_, i) => i).filter(i => !taken.has(i));
	return [...sheets, ...(rest.length ? arrangePages(pages, rest) : [])].sort(
		(a, b) => Math.min(...a.pages) - Math.min(...b.pages)
	);
}

/** Where each page of a layout goes (see arrangeLayouts), in the cells' order. */
function placeLayout(
	pages: VectorPage[],
	cells: { page: number; row: number; col: number }[],
	layout: PageLayout
): Pt[] {
	const at: Pt[] = [];
	const marks = cells.map(c => landmarks(pages[c.page]));
	// The step from one page to the next in a row, and to the row below, as placed so far: once
	// known, a page is looked for close to where it puts it, not as far as an overlap could be.
	const pitch: { x?: number; y?: number } = {};
	for (const [k, cell] of cells.entries()) {
		const page = pages[cell.page];
		const step = (n: number) => ({
			x: pitch.x ?? pages[cells[n].page].widthMm - layout.overlapX,
			y: pitch.y ?? pages[cells[n].page].heightMm - layout.overlapY,
		});
		// From the nearest page placed in this row, else the nearest in the rows above.
		let from = -1;
		for (let n = 0; n < k; n++) {
			const d = (c: (typeof cells)[number]) => Math.abs(c.row - cell.row) * 1000 + Math.abs(c.col - cell.col);
			if (from < 0 || d(cells[n]) < d(cells[from])) from = n;
		}
		const guess =
			from < 0
				? { x: 0, y: 0 }
				: {
						x: at[from].x + (cell.col - cells[from].col) * step(from).x,
						y: at[from].y + (cell.row - cells[from].row) * step(from).y,
					};
		const sameRow = from >= 0 && cells[from].row === cell.row;
		const known = sameRow ? pitch.x !== undefined : pitch.y !== undefined;
		const reach = known ? 0.08 : 0.35;
		const window = { x: page.widthMm * reach, y: page.heightMm * reach };
		// Where each placed page's shared paths put this one, near the guess; agreeing places add up.
		const places: { at: Pt; votes: number }[] = [];
		for (let j = 0; j < k; j++) {
			const expected = { x: at[j].x - guess.x, y: at[j].y - guess.y };
			const [best] = shifts(marks[j], marks[k], expected, window);
			if (!best) continue;
			const p = { x: at[j].x - best.shift.x, y: at[j].y - best.shift.y };
			const same = places.find(q => Math.abs(q.at.x - p.x) < 2 && Math.abs(q.at.y - p.y) < 2);
			if (same) same.votes += best.votes;
			else places.push({ at: p, votes: best.votes });
		}
		const placed = places.length ? places.reduce((a, b) => (b.votes > a.votes ? b : a)).at : guess;
		at.push(placed);
		// A page lined up beside the one before it in its row gives the step along a row; one lined
		// up below a page above it, the step down.
		if (places.length && from >= 0) {
			const [dc, dr] = [cell.col - cells[from].col, cell.row - cells[from].row];
			if (sameRow && dc) pitch.x = (placed.x - at[from].x) / dc;
			else if (dr && !dc) pitch.y = (placed.y - at[from].y) / dr;
		}
	}
	return at;
}

/**
 * The layout a sheet's pages make, as rows of pages (see PageLayout), from where they sit: pages
 * whose tops are within a third of a page of each other are one row.
 */
export function layoutOf(pages: VectorPage[], sheet: PageSheet): (number | null)[][] {
	const placed = sheet.pages.map((page, k) => ({ page, ...sheet.at[k] }));
	const rows: (typeof placed)[] = [];
	for (const p of [...placed].sort((a, b) => a.y - b.y)) {
		const row = rows.find(r => Math.abs(r[0].y - p.y) < pages[p.page].heightMm / 3);
		if (row) row.push(p);
		else rows.push([p]);
	}
	// Columns by how far along the row a page sits, in steps of the narrowest step seen.
	const x0 = Math.min(...placed.map(p => p.x));
	const steps = rows.flatMap(r => {
		const xs = r.map(p => p.x).sort((a, b) => a - b);
		return xs.slice(1).map((x, i) => x - xs[i]);
	});
	const step = Math.min(...steps.filter(d => d > 1), ...placed.map(p => pages[p.page].widthMm));
	return rows.map(r => {
		const line: (number | null)[] = [];
		for (const p of r) line[Math.round((p.x - x0) / step)] = p.page;
		return Array.from(line, page => page ?? null);
	});
}

/**
 * Layouts written as an assembly map: a row of page numbers (from 1) per line, "-" for an empty
 * spot, a blank line between sheets. Anything else on a line is ignored.
 */
export function parseLayouts(text: string, overlapX = 0, overlapY = 0): PageLayout[] {
	const layouts: PageLayout[] = [];
	let rows: (number | null)[][] = [];
	const flush = () => {
		if (rows.some(r => r.some(p => p !== null))) layouts.push({ rows, overlapX, overlapY });
		rows = [];
	};
	for (const line of text.split('\n')) {
		const cells = line.match(/\d+|-/g) ?? [];
		if (!cells.length) flush();
		else rows.push(cells.map(c => (c === '-' ? null : Number(c) - 1)));
	}
	flush();
	return layouts;
}

/** Layouts' rows as an assembly map (see parseLayouts). */
export function formatLayouts(layouts: (number | null)[][][]): string {
	return layouts
		.map(rows => rows.map(r => r.map(p => (p === null ? '-' : String(p + 1))).join(' ')).join('\n'))
		.join('\n\n');
}

/** Whether a path bends or slopes somewhere: not only lines along the page's sides (a page frame or tiling guide). */
const bends = (p: VectorPath): boolean => {
	let cur: Pt | null = null;
	for (const s of p.segments) {
		if (s.kind === 'C') return true;
		if (s.kind === 'Z') continue;
		if (s.kind === 'L' && cur && Math.abs(s.x - cur.x) > 0.5 && Math.abs(s.y - cur.y) > 0.5) return true;
		cur = { x: s.x, y: s.y };
	}
	return false;
};

/** A path's points with its curves followed in short steps, for testing where it runs. */
const traced = (p: VectorPath): Pt[] => {
	const out: Pt[] = [];
	let cur: Pt | null = null;
	for (const s of p.segments) {
		if (s.kind === 'Z') continue;
		if (s.kind === 'C' && cur) {
			const p0: Pt = cur;
			for (let i = 1; i <= 8; i++) {
				const [t, u] = [i / 8, 1 - i / 8];
				out.push({
					x: u * u * u * p0.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
					y: u * u * u * p0.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y,
				});
			}
		} else out.push({ x: s.x, y: s.y });
		cur = { x: s.x, y: s.y };
	}
	return out;
};

interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/** Whether the line from a to b passes through a box (clipped to it, Liang–Barsky). */
function crosses(a: Pt, b: Pt, box: Box): boolean {
	let [t0, t1] = [0, 1];
	const [dx, dy] = [b.x - a.x, b.y - a.y];
	for (const [p, q] of [
		[-dx, a.x - box.x0],
		[dx, box.x1 - a.x],
		[-dy, a.y - box.y0],
		[dy, box.y1 - a.y],
	]) {
		if (p === 0) {
			if (q < 0) return false;
		} else {
			const r = q / p;
			if (p < 0) t0 = Math.max(t0, r);
			else t1 = Math.min(t1, r);
			if (t0 > t1) return false;
		}
	}
	return true;
}

/**
 * The pages whose drawing carries on over an edge where no page of their sheet lies beside them:
 * the page there is missing, so a piece there is cut off. Each page's sides are looked at just
 * beyond them, a strip 20 mm deep from 2 mm out, in ten stretches; at least three paths must run
 * into a stretch no page covers (marks that only touch the edge do not). Not counted: hairlines (trim and registration marks), lines along the pages'
 * sides (page frames and tiling guides, often drawn across the whole sheet), and drawing far off
 * the pages (artwork the file never prints).
 */
export function loosePages(pages: VectorPage[], sheets: PageSheet[]): number[] {
	const loose: number[] = [];
	const [gap, depth] = [2, 22];
	for (const sheet of sheets) {
		const rects = sheet.pages.map((i, k) => ({
			x0: sheet.at[k].x,
			y0: sheet.at[k].y,
			x1: sheet.at[k].x + pages[i].widthMm,
			y1: sheet.at[k].y + pages[i].heightMm,
		}));
		const covered = (q: Pt) => rects.some(r => q.x > r.x0 && q.y > r.y0 && q.x < r.x1 && q.y < r.y1);
		for (const [k, i] of sheet.pages.entries()) {
			const r = rects[k];
			// The stretches beyond each side that no page covers, in the page's own space.
			const open: Box[] = [];
			for (let n = 0; n < 10; n++) {
				const [w, h] = [(r.x1 - r.x0) / 10, (r.y1 - r.y0) / 10];
				for (const b of [
					{ x0: r.x0 + n * w, x1: r.x0 + (n + 1) * w, y0: r.y0 - depth, y1: r.y0 - gap },
					{ x0: r.x0 + n * w, x1: r.x0 + (n + 1) * w, y0: r.y1 + gap, y1: r.y1 + depth },
					{ x0: r.x0 - depth, x1: r.x0 - gap, y0: r.y0 + n * h, y1: r.y0 + (n + 1) * h },
					{ x0: r.x1 + gap, x1: r.x1 + depth, y0: r.y0 + n * h, y1: r.y0 + (n + 1) * h },
				])
					if (!covered({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }))
						open.push({ x0: b.x0 - r.x0, x1: b.x1 - r.x0, y0: b.y0 - r.y0, y1: b.y1 - r.y0 });
			}
			if (!open.length) continue;
			let off = 0;
			for (const p of pages[i].paths) {
				if (!p.stroke || p.width < 0.2 || !bends(p)) continue;
				const pts = traced(p);
				if (pts.some((q, n) => n && open.some(b => crosses(pts[n - 1], q, b)))) off++;
				if (off >= 3) break;
			}
			if (off >= 3) loose.push(i);
		}
	}
	return loose.sort((a, b) => a - b);
}

const moved = (p: VectorPath, d: Pt): VectorPath => ({
	...p,
	segments: p.segments.map(s =>
		s.kind === 'Z'
			? s
			: s.kind === 'C'
				? { ...s, x1: s.x1 + d.x, y1: s.y1 + d.y, x2: s.x2 + d.x, y2: s.y2 + d.y, x: s.x + d.x, y: s.y + d.y }
				: { ...s, x: s.x + d.x, y: s.y + d.y }
	),
});

const movedText = (t: VectorText, d: Pt): VectorText => ({
	...t,
	x: t.x + d.x,
	y: t.y + d.y,
	runs: t.runs?.map(r => movedText(r, d)),
});

/**
 * A stroked path of several parts as a path for each: pages may group the same lines into paths
 * differently (one draws an outline's two halves as one path, the page beside it as two).
 */
const parts = (p: VectorPath): VectorPath[] => {
	if (p.fill || p.segments.filter(s => s.kind === 'M').length < 2) return [p];
	const out: VectorPath[] = [];
	for (const s of p.segments)
		if (s.kind === 'M') out.push({ ...p, segments: [s] });
		else out[out.length - 1]?.segments.push(s);
	return out.filter(q => q.segments.length > 1);
};

/**
 * What a sheet's pages each draw in one place on themselves, for taping them together: their
 * frames, the halves of the marks that pair one page's side with the next, scissors, page numbers
 * and the labels naming each join. A path or text is one when at least two of the sheet's pages,
 * and a quarter of them, draw it at that place on their page: the pattern is drawn across the
 * sheet, so it sits at a different place on each page. A text matches by its size, direction and
 * place (where it starts, its middle or its end), whatever it says, as each page numbers itself.
 */
function pageMarks(pages: VectorPage[], sheet: PageSheet): Set<VectorPath | VectorText> {
	const need = Math.max(2, Math.ceil(sheet.pages.length / 4));
	const marks = new Set<VectorPath | VectorText>();
	// Paths by their shape and the millimetre they start in; a copy starts within half of one.
	const paths = new Map<string, { page: number; path: VectorPath; at: Pt }[]>();
	const pathCell = (kind: string, p: Pt, dx = 0, dy = 0) => `${kind}|${Math.round(p.x) + dx},${Math.round(p.y) + dy}`;
	for (const page of sheet.pages)
		for (const path of pages[page].paths) {
			const [at] = points(path);
			if (!at) continue;
			const key = pathCell(`${path.stroke}|${path.fill}|${shape(path)}`, at);
			paths.set(key, [...(paths.get(key) ?? []), { page, path, at }]);
		}
	for (const [key, list] of paths) {
		const kind = key.slice(0, key.lastIndexOf('|'));
		const near: typeof list = [];
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++) near.push(...(paths.get(pathCell(kind, list[0].at, dx, dy)) ?? []));
		for (const a of list) {
			const on = new Set(
				near.filter(b => Math.abs(b.at.x - a.at.x) < 0.5 && Math.abs(b.at.y - a.at.y) < 0.5).map(b => b.page)
			);
			if (on.size >= need) marks.add(a.path);
		}
	}
	// Texts by layer, size, direction and the millimetre of their baseline.
	interface Placed {
		page: number;
		text: VectorText;
		u: number[];
		v: number;
	}
	const texts = new Map<string, Placed[]>();
	const textLine = (t: VectorText, v: number, dv = 0) =>
		`${t.layer}|${t.size.toFixed(1)}|${t.angle.toFixed(2)}|${Math.round(v) + dv}`;
	const placed: Placed[] = [];
	for (const page of sheet.pages)
		for (const text of pages[page].texts) {
			const [c, sn] = [Math.cos(text.angle), Math.sin(text.angle)];
			const u0 = text.x * c + text.y * sn;
			const t: Placed = { page, text, u: [u0, u0 + text.width / 2, u0 + text.width], v: -text.x * sn + text.y * c };
			placed.push(t);
			const key = textLine(text, t.v);
			texts.set(key, [...(texts.get(key) ?? []), t]);
		}
	for (const a of placed) {
		const on = new Set<number>();
		for (let dv = -1; dv <= 1; dv++)
			for (const b of texts.get(textLine(a.text, a.v, dv)) ?? [])
				if (Math.abs(b.v - a.v) < 0.5 && a.u.some((u, i) => Math.abs(u - b.u[i]) < 1)) on.add(b.page);
		if (on.size >= need) marks.add(a.text);
	}
	return marks;
}

/** One page of a sheet's pages, each path or text that several of them draw kept once. */
function joinSheet(pages: VectorPage[], sheet: PageSheet): VectorPage {
	const tiles = sheet.pages.map((page, k) => ({ page, at: sheet.at[k] }));
	const x0 = Math.min(...tiles.map(t => t.at.x));
	const y0 = Math.min(...tiles.map(t => t.at.y));
	const x1 = Math.max(...tiles.map(t => t.at.x + pages[t.page].widthMm));
	const y1 = Math.max(...tiles.map(t => t.at.y + pages[t.page].heightMm));
	const paths: VectorPath[] = [];
	const texts: VectorText[] = [];
	const layers: string[] = [];
	// What each page draws to be taped to the others is kept apart, where that page puts it.
	const marks = pageMarks(pages, sheet);
	const guides: { paths: VectorPath[]; texts: VectorText[] } = { paths: [], texts: [] };
	// Paths already drawn, by shape and where they start, rounded to the 2 mm cell they start in.
	// Pages placed by hand may be a little out, so a copy matches to within half a millimetre.
	const drawn = new Map<string, { from: number; pts: Pt[] }[]>();
	const cellKey = (kind: string, p: Pt, dx = 0, dy = 0) =>
		`${kind}|${Math.floor(p.x / 2) + dx},${Math.floor(p.y / 2) + dy}`;
	const isDrawn = (kind: string, pts: Pt[], from: number) => {
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (const d of drawn.get(cellKey(kind, pts[0], dx, dy)) ?? [])
					if (
						d.from !== from &&
						d.pts.length === pts.length &&
						d.pts.every((q, i) => Math.abs(q.x - pts[i].x) < 0.5 && Math.abs(q.y - pts[i].y) < 0.5)
					)
						return true;
		return false;
	};
	// Each page may split a text it shares with another into runs its own way ("Pock" "et" on one,
	// "Pocket" on the other): a run is a copy where another page's runs lie along its baseline over
	// all of it and say what it says; and another page's runs lying within it and saying part of it
	// are copies of it (that page drew less of the text). Runs by layer, direction and baseline.
	interface Run {
		from: number;
		text: VectorText;
		u0: number;
		u1: number;
		v: number;
	}
	const lines = new Map<string, Run[]>();
	const lineKey = (t: VectorText, v: number) => `${t.layer}|${t.angle.toFixed(2)}|${Math.round(v)}`;
	const letters = (s: string) => s.replace(/\s+/g, '');
	/** Other pages' runs on a run's baseline, at its size, overlapping it, in order along it. */
	const beside = (run: Run): Run[] => {
		const out: Run[] = [];
		const size = run.text.size;
		for (const dv of [-1, 0, 1])
			for (const r of lines.get(lineKey(run.text, run.v + dv)) ?? [])
				if (
					r.from !== run.from &&
					Math.abs(r.v - run.v) < Math.max(0.3, 0.05 * size) &&
					Math.abs(r.text.size - size) < 0.02 * size &&
					r.u1 > run.u0 - 0.5 &&
					r.u0 < run.u1 + 0.5
				)
					out.push(r);
		return out.sort((a, b) => a.u0 - b.u0);
	};
	for (const { page, at } of tiles) {
		const d = { x: at.x - x0, y: at.y - y0 };
		const src = pages[page];
		for (const l of src.layers) if (!layers.includes(l)) layers.push(l);
		for (const path of src.paths) if (marks.has(path)) guides.paths.push(moved(path, d));
		for (const path of src.paths.filter(p => !marks.has(p)).flatMap(parts)) {
			const p = moved(path, d);
			const pts = points(p);
			if (!pts.length) continue;
			const kind = `${p.layer}|${p.stroke}|${p.fill}|${p.width.toFixed(2)}|${p.dash.join(',')}|${p.segments.map(s => s.kind).join('')}`;
			if (isDrawn(kind, pts, page)) continue;
			const key = cellKey(kind, pts[0]);
			drawn.set(key, [...(drawn.get(key) ?? []), { from: page, pts }]);
			paths.push(p);
		}
		for (const text of src.texts) {
			const t = movedText(text, d);
			if (marks.has(text)) {
				guides.texts.push(t);
				continue;
			}
			const [c, sn] = [Math.cos(t.angle), Math.sin(t.angle)];
			const u0 = t.x * c + t.y * sn;
			const run: Run = { from: page, text: t, u0, u1: u0 + t.width, v: -t.x * sn + t.y * c };
			const near = beside(run);
			let reach = run.u0 + 0.5;
			for (const r of near) if (r.u0 <= reach) reach = Math.max(reach, r.u1);
			const said = letters(near.map(r => r.text.text).join(''));
			if (near.length && reach >= run.u1 - 0.5 && said.includes(letters(t.text))) continue;
			for (const r of near)
				if (r.u0 > run.u0 - 0.5 && r.u1 < run.u1 + 0.5 && letters(t.text).includes(letters(r.text.text))) {
					texts.splice(texts.indexOf(r.text), 1);
					const line = lines.get(lineKey(r.text, r.v))!;
					line.splice(line.indexOf(r), 1);
				}
			const key = lineKey(t, run.v);
			lines.set(key, [...(lines.get(key) ?? []), run]);
			texts.push(t);
		}
	}
	return {
		widthMm: x1 - x0,
		heightMm: y1 - y0,
		paths,
		texts,
		layers,
		...(guides.paths.length || guides.texts.length ? { guides } : {}),
		tiles: tiles.map(({ page, at }) => ({
			x: at.x - x0,
			y: at.y - y0,
			widthMm: pages[page].widthMm,
			heightMm: pages[page].heightMm,
			page,
		})),
	};
}

/** Each sheet drawn as one page; a sheet of one page is that page. */
export function buildSheets(pages: VectorPage[], sheets: PageSheet[]): VectorPage[] {
	return sheets.map(sheet => (sheet.pages.length === 1 ? pages[sheet.pages[0]] : joinSheet(pages, sheet)));
}

/** The pages with each set of tiles joined into one page, in the order of their first page. */
export function joinTiledPages(pages: VectorPage[]): VectorPage[] {
	return pages.length < 2 ? pages : buildSheets(pages, arrangePages(pages));
}
