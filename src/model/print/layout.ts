import { DRAWING_LINE_TYPES, type DrawingLineType } from '../lineTypes';
import type { InfoBoxPlace } from './infoBox';

/** Print settings saved with the sketch (PRT-10). Lengths are millimeters. */
export interface PrintSettings {
	mode: 'full' | 'poster';
	paper: PaperId;
	orientation: 'auto' | 'portrait' | 'landscape';
	/** Unit of the margin and overlap fields and of the scale bar. */
	unit: 'in' | 'mm';
	margin: number;
	join: 'overlap' | 'trim';
	overlap: number;
	shadeOverlap: boolean;
	cutLines: boolean;
	marks: Array<'crosshair' | 'diamond' | 'circle'>;
	joinLabels: boolean;
	/** Tiled: a scale box on each page, where the layout puts it; full size: a scale bar (PRT-7). */
	scaleBar: boolean;
	/** Each page's scale box, keyed "row,column", null where removed; only for the print, never saved in printSettings. */
	scaleBoxes?: Record<string, ScaleBox | null>;
	/** Alignment keys moved, added or removed, by join; only for the print, like scaleBoxes. */
	keys?: Record<string, number[]>;
	/** Where the layout puts the pattern info box (PRJ-7); only for the print, like scaleBoxes. */
	infoBox?: InfoBoxPlace;
	/** Also print the closed-region fills, the dimensions and angles, and construction lines (PRT-1). */
	regions: boolean;
	dimensions: boolean;
	construction: boolean;
	/** The drawing line types printed, such as fold and stitch lines (PRT-1); others are left out. */
	lineTypes: DrawingLineType[];
	/** The sketch's top-left corner from the first page's printable corner; null to center it. */
	placement: { x: number; y: number } | null;
}

/**
 * The scale box sizes, each an inch size paired with a metric one; the box prints in the size for
 * the layout's unit (PRT-7). Side lengths in mm.
 */
export const SCALE_BOX_SIZES = {
	'1in': { in: [25.4, '1 in'], mm: [25, '2.5 cm'] },
	'1.5in': { in: [38.1, '1 1/2 in'], mm: [40, '4 cm'] },
	'2in': { in: [50.8, '2 in'], mm: [50, '5 cm'] },
	'4in': { in: [101.6, '4 in'], mm: [100, '10 cm'] },
} as const satisfies Record<string, Record<PrintSettings['unit'], readonly [number, string]>>;
export type ScaleBoxSize = keyof typeof SCALE_BOX_SIZES;

/** A scale box's side, mm, and its label, in the given unit. */
export function scaleBoxSide(size: ScaleBoxSize, unit: PrintSettings['unit']): { mm: number; label: string } {
	const [mm, label] = SCALE_BOX_SIZES[size][unit];
	return { mm, label };
}

/** A page's scale box: its top-left corner from the page's printable corner, mm. */
export interface ScaleBox {
	x: number;
	y: number;
	size: ScaleBoxSize;
}

export const scaleBoxKey = (row: number, col: number) => `${row},${col}`;

/**
 * The scale box on page (row, col), kept inside the printable area. Unplaced, it sits at the bottom
 * left, clear of the overlap strip, 2 in / 5 cm.
 */
export function scaleBoxAt(
	boxes: Record<string, ScaleBox | null> | undefined,
	row: number,
	col: number,
	L: PageLayout,
	unit: PrintSettings['unit']
): ScaleBox | null {
	const saved = boxes?.[scaleBoxKey(row, col)];
	if (saved === null) return null;
	const size = saved?.size ?? '2in';
	const s = scaleBoxSide(size, unit).mm;
	const [w, h] = [L.cw / POINTS_PER_MM, L.ch / POINTS_PER_MM];
	const x = saved?.x ?? 5;
	const y = saved?.y ?? h - L.ov / POINTS_PER_MM - s - 5;
	return { x: clamp(x, 0, Math.max(0, w - s)), y: clamp(y, 0, Math.max(0, h - s)), size };
}

/** Validates untrusted scale boxes (a file); invalid ones are dropped. */
export function readScaleBoxes(raw: unknown): Record<string, ScaleBox | null> {
	const out: Record<string, ScaleBox | null> = {};
	for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
		if (!/^\d+,\d+$/.test(key)) continue;
		// Removed from this page.
		if (value === null) {
			out[key] = null;
			continue;
		}
		const v = (value ?? {}) as Record<string, unknown>;
		if (!(typeof v.size === 'string' && v.size in SCALE_BOX_SIZES)) continue;
		if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
		out[key] = { x: v.x as number, y: v.y as number, size: v.size as ScaleBoxSize };
	}
	return out;
}

/** Paper sizes in points, portrait. */
export const PAPERS = {
	letter: { label: 'Letter', size: [612, 792] },
	legal: { label: 'Legal', size: [612, 1008] },
	tabloid: { label: 'Tabloid', size: [792, 1224] },
	a4: { label: 'A4', size: [595.28, 841.89] },
	a3: { label: 'A3', size: [841.89, 1190.55] },
	a0: { label: 'A0 (plotter)', size: [2383.94, 3370.39] },
} as const;
export type PaperId = keyof typeof PAPERS;

export const POINTS_PER_MM = 72 / 25.4;
const MARKS = ['crosshair', 'diamond', 'circle'] as const;

export const DEFAULT_PRINT_SETTINGS: Readonly<PrintSettings> = Object.freeze<PrintSettings>({
	mode: 'poster',
	paper: 'letter',
	orientation: 'auto',
	unit: 'in',
	margin: 6.35,
	join: 'overlap',
	overlap: 12.7,
	shadeOverlap: true,
	cutLines: true,
	marks: ['crosshair'],
	joinLabels: true,
	scaleBar: true,
	regions: false,
	dimensions: false,
	construction: false,
	lineTypes: ['fold', 'stitch'],
	placement: null,
});

/** Validates untrusted settings (a file); invalid fields take their defaults. */
export function readPrintSettings(raw: unknown): PrintSettings {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const d = DEFAULT_PRINT_SETTINGS;
	const oneOf = <T>(value: unknown, options: readonly T[], fallback: T): T =>
		options.includes(value as T) ? (value as T) : fallback;
	const length = (value: unknown, fallback: number) =>
		typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
	const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
	const p = r.placement as Record<string, unknown> | null | undefined;
	return {
		mode: oneOf(r.mode, ['full', 'poster'] as const, d.mode),
		paper: oneOf(r.paper, Object.keys(PAPERS) as PaperId[], d.paper),
		orientation: oneOf(r.orientation, ['auto', 'portrait', 'landscape'] as const, d.orientation),
		unit: oneOf(r.unit, ['in', 'mm'] as const, d.unit),
		margin: length(r.margin, d.margin),
		join: oneOf(r.join, ['overlap', 'trim'] as const, d.join),
		overlap: length(r.overlap, d.overlap),
		shadeOverlap: flag(r.shadeOverlap, d.shadeOverlap),
		cutLines: flag(r.cutLines, d.cutLines),
		marks: Array.isArray(r.marks) ? MARKS.filter(mark => (r.marks as unknown[]).includes(mark)) : [...d.marks],
		joinLabels: flag(r.joinLabels, d.joinLabels),
		scaleBar: flag(r.scaleBar, d.scaleBar),
		regions: flag(r.regions, d.regions),
		dimensions: flag(r.dimensions, d.dimensions),
		construction: flag(r.construction, d.construction),
		lineTypes: Array.isArray(r.lineTypes)
			? DRAWING_LINE_TYPES.filter(type => (r.lineTypes as unknown[]).includes(type))
			: [...d.lineTypes],
		placement:
			p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)
				? { x: p.x as number, y: p.y as number }
				: null,
	};
}

/** Pages in points: printable size per page, the step between pages, and the grid. */
export interface PageLayout {
	page: [number, number];
	/** Printable width and height of a page. */
	cw: number;
	ch: number;
	/** Overlap between neighbouring pages (0 when trimmed and butted). */
	ov: number;
	step: [number, number];
	cols: number;
	rows: number;
	/** The sketch's top-left corner from the first page's printable corner. */
	off: [number, number];
	margin: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function grid(width: number, height: number, margin: number, overlap: number, page: [number, number]) {
	const cw = page[0] - 2 * margin;
	const ch = page[1] - 2 * margin;
	if (cw <= 1 || ch <= 1 || width <= 0 || height <= 0) return null;
	const ov = Math.min(overlap, cw / 2, ch / 2);
	const step: [number, number] = [cw - ov, ch - ov];
	const count = (size: number, s: number) => Math.max(1, Math.ceil((size - ov) / s - 1e-9));
	return { page, cw, ch, ov, step, cols0: count(width, step[0]), rows0: count(height, step[1]) };
}

/**
 * Lays a sketch of the given size (points) on pages. Full size is one page that fits it; poster mode
 * uses the fewest pages that hold it at its place. Returns null when the margins leave no room.
 */
export function layoutPages(
	width: number,
	height: number,
	s: PrintSettings,
	pageSize: readonly [number, number] = PAPERS[s.paper].size
): PageLayout | null {
	const margin = s.margin * POINTS_PER_MM;
	if (s.mode === 'full') {
		const page: [number, number] = [width + 2 * margin, height + 2 * margin];
		return { page, cw: width, ch: height, ov: 0, step: [width, height], cols: 1, rows: 1, off: [0, 0], margin };
	}
	const overlap = s.join === 'overlap' ? s.overlap * POINTS_PER_MM : 0;
	const [a, b] = pageSize;
	const portrait: [number, number] = [a, b];
	const landscape: [number, number] = [b, a];
	let g: ReturnType<typeof grid>;
	if (s.orientation === 'auto') {
		const p = grid(width, height, margin, overlap, portrait);
		const l = grid(width, height, margin, overlap, landscape);
		g = !l || (p && p.cols0 * p.rows0 <= l.cols0 * l.rows0) ? p : l;
	} else {
		g = grid(width, height, margin, overlap, s.orientation === 'landscape' ? landscape : portrait);
	}
	if (!g) return null;
	// Centered on the fewest pages; a placed sketch stays within one step of the first page.
	const centered: [number, number] = [
		(g.cols0 * g.step[0] + g.ov - width) / 2,
		(g.rows0 * g.step[1] + g.ov - height) / 2,
	];
	const placed = s.placement && [s.placement.x * POINTS_PER_MM, s.placement.y * POINTS_PER_MM];
	const off: [number, number] = placed
		? [clamp(placed[0], 0, g.step[0] * 0.999), clamp(placed[1], 0, g.step[1] * 0.999)]
		: centered;
	const cols = Math.max(1, Math.ceil((off[0] + width - g.ov) / g.step[0] - 1e-9));
	const rows = Math.max(1, Math.ceil((off[1] + height - g.ov) / g.step[1] - 1e-9));
	return { page: g.page, cw: g.cw, ch: g.ch, ov: g.ov, step: g.step, cols, rows, off, margin };
}

/** Alignment keys in grid points: a quarter and three quarters along each join, mid-overlap. */
/** Radius of a printed alignment key, points. */
export const KEY_RADIUS = 13;

/** A join between two pages: right of, or below, page (row, col). */
export type JoinSide = 'right' | 'down';
export const joinKey = (row: number, col: number, side: JoinSide) => `${row},${col},${side}`;

/** An alignment key: its join, its place in that join's list, and its grid point. */
export interface JoinMark {
	join: string;
	index: number;
	x: number;
	y: number;
}

/**
 * Alignment keys on the joins `joined` keeps, in grid points (PRT-7). Each join has its saved keys
 * (mm along it from its top or left end, kept on it), else two at a quarter and three quarters.
 */
export function joinMarks(
	L: PageLayout,
	joined: (row: number, col: number, side: JoinSide) => boolean = () => true,
	saved?: Record<string, number[]>
): JoinMark[] {
	const marks: JoinMark[] = [];
	for (let r = 0; r < L.rows; r++) {
		for (let c = 0; c < L.cols; c++) {
			for (const side of ['right', 'down'] as const) {
				if (side === 'right' ? c + 1 >= L.cols : r + 1 >= L.rows) continue;
				if (!joined(r, c, side)) continue;
				const join = joinKey(r, c, side);
				const length = side === 'right' ? L.ch : L.cw;
				const along = saved?.[join]?.map(mm => clamp(mm * POINTS_PER_MM, 0, length)) ?? [length * 0.25, length * 0.75];
				along.forEach((t, index) =>
					marks.push(
						side === 'right'
							? { join, index, x: (c + 1) * L.step[0] + L.ov / 2, y: r * L.step[1] + t }
							: { join, index, x: c * L.step[0] + t, y: (r + 1) * L.step[1] + L.ov / 2 }
					)
				);
			}
		}
	}
	return marks;
}

/** The alignment keys' grid points (see joinMarks). */
export function keyPoints(
	L: PageLayout,
	joined?: (row: number, col: number, side: JoinSide) => boolean,
	saved?: Record<string, number[]>
): Array<[number, number]> {
	return joinMarks(L, joined, saved).map(m => [m.x, m.y]);
}

/** Validates untrusted key positions (a file): lists of finite mm per join key. */
export function readJoinMarks(raw: unknown): Record<string, number[]> {
	const out: Record<string, number[]> = {};
	for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
		if (!/^\d+,\d+,(right|down)$/.test(key) || !Array.isArray(value)) continue;
		out[key] = value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
	}
	return out;
}

/** SVG path (y down) of an alignment key of radius r at (x, y). */
export function keyPath(kind: PrintSettings['marks'][number], x: number, y: number, r: number): string {
	const ring = (k: number) =>
		`M${x + r * k} ${y}A${r * k} ${r * k} 0 1 0 ${x - r * k} ${y}A${r * k} ${r * k} 0 1 0 ${x + r * k} ${y}`;
	if (kind === 'crosshair') return `M${x - r} ${y}H${x + r}M${x} ${y - r}V${y + r}${ring(0.45)}`;
	if (kind === 'diamond') return `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`;
	return `${ring(0.7)}${ring(0.12)}`;
}

export const ASSEMBLY_HELP = {
	full: 'Print at 100% (actual size), not "fit to page", on paper or a plotter that takes the whole page.',
	overlap:
		'Print at 100% (actual size), not "fit to page". Cut each page along its dashed lines, lay it over the shaded strips of the pages to its left and above, line up the keys and tape or glue.',
	trim: 'Print at 100% (actual size), not "fit to page". Cut each page along its dashed lines and butt the edges together, lining up the keys.',
} as const;

export function assemblyHelp(s: PrintSettings): string {
	return s.mode === 'full' ? ASSEMBLY_HELP.full : ASSEMBLY_HELP[s.join];
}
