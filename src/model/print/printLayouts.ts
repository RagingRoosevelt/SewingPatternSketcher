import {
	DEFAULT_PRINT_SETTINGS,
	PAPERS,
	POINTS_PER_MM,
	readPrintSettings,
	readJoinMarks,
	readScaleBoxes,
	type PaperId,
	type ScaleBox,
	type PrintSettings,
} from './layout';
import { multiply, PRINT_FONTS, type Matrix, type PrintArtwork, type PrintFont } from './pdf';

/** A page size the user defines by width and height, mm, portrait (PRJ-4). */
export interface CustomPageSize {
	id: string;
	label: string;
	width: number;
	height: number;
}

/** A piece's place in a print layout: its frame's origin from the grid's corner, mm, y down. */
export interface LayoutPlacement {
	x: number;
	y: number;
	/** Degrees clockwise on the page. */
	rotation: number;
	/** Where the piece's name prints, in the piece's own frame (mm); absent for its box's center. */
	label?: { x: number; y: number };
	/** How the name prints; absent fields take PIECE_NAME_STYLE. */
	nameStyle?: { font?: PrintFont; size?: number };
}

/** How the pieces print on one page size (PRJ-5). */
export interface PrintLayout {
	pageId: string;
	settings: Pick<
		PrintSettings,
		| 'orientation'
		| 'unit'
		| 'margin'
		| 'join'
		| 'overlap'
		| 'shadeOverlap'
		| 'cutLines'
		| 'marks'
		| 'joinLabels'
		| 'scaleBar'
	>;
	pieces: Record<string, LayoutPlacement>;
	/** Scale boxes moved, resized or removed (null) from their default, keyed "row,column" (PRT-7). */
	scaleBoxes?: Record<string, ScaleBox | null>;
	/** Alignment keys moved, added or removed, keyed "row,column,right|down" of the join: mm along it (PRT-7). */
	keys?: Record<string, number[]>;
}

export interface PrintLayouts {
	customPageSizes: CustomPageSize[];
	/** One layout per supported page size, in the order the user added them. */
	layouts: PrintLayout[];
	/** Page size the print dialog last used. */
	activePage: string;
}

export const STANDARD_PAGE_IDS = Object.keys(PAPERS) as PaperId[];

export function defaultPrintLayouts(): PrintLayouts {
	// No page sizes until the user adds one: prints full size until then.
	return { customPageSizes: [], layouts: [], activePage: '' };
}

export function newLayout(pageId: string): PrintLayout {
	const { orientation, unit, margin, join, overlap, shadeOverlap, cutLines, marks, joinLabels, scaleBar } =
		DEFAULT_PRINT_SETTINGS;
	return {
		pageId,
		settings: {
			orientation,
			unit,
			margin,
			join,
			overlap,
			shadeOverlap,
			cutLines,
			marks: [...marks],
			joinLabels,
			scaleBar,
		},
		pieces: {},
	};
}

/** Page size in points, portrait, or undefined for an unknown id. */
export function pageSize(layouts: PrintLayouts, pageId: string): [number, number] | undefined {
	if (pageId in PAPERS) return [...PAPERS[pageId as PaperId].size];
	const custom = layouts.customPageSizes.find(p => p.id === pageId);
	return custom && [custom.width * POINTS_PER_MM, custom.height * POINTS_PER_MM];
}

export function pageLabel(layouts: PrintLayouts, pageId: string): string {
	if (pageId in PAPERS) return PAPERS[pageId as PaperId].label;
	const custom = layouts.customPageSizes.find(p => p.id === pageId);
	return custom ? custom.label : pageId;
}

const finite = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Validates untrusted layouts (a file); invalid parts are dropped. */
export function readPrintLayouts(raw: unknown): PrintLayouts {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
	if (!r) return defaultPrintLayouts();
	const customPageSizes: CustomPageSize[] = [];
	for (const c of Array.isArray(r.customPageSizes) ? r.customPageSizes : []) {
		const { id, label, width, height } = (c ?? {}) as Record<string, unknown>;
		if (typeof id !== 'string' || !id || id in PAPERS || customPageSizes.some(p => p.id === id)) continue;
		if (!(finite(width) > 0 && finite(height) > 0)) continue;
		customPageSizes.push({
			id,
			label: typeof label === 'string' && label ? label : id,
			width: width as number,
			height: height as number,
		});
	}
	const known = (id: string) => id in PAPERS || customPageSizes.some(p => p.id === id);
	const layouts: PrintLayout[] = [];
	for (const l of Array.isArray(r.layouts) ? r.layouts : []) {
		const { pageId, settings, pieces, scaleBoxes, keys } = (l ?? {}) as Record<string, unknown>;
		if (typeof pageId !== 'string' || !known(pageId) || layouts.some(x => x.pageId === pageId)) continue;
		const s = readPrintSettings(settings);
		const placements: Record<string, LayoutPlacement> = {};
		for (const [id, p] of Object.entries(pieces && typeof pieces === 'object' ? pieces : {})) {
			const q = (p ?? {}) as Record<string, unknown>;
			const label = (q.label ?? {}) as Record<string, unknown>;
			placements[id] = {
				x: finite(q.x),
				y: finite(q.y),
				rotation: finite(q.rotation),
				...(Number.isFinite(label.x) && Number.isFinite(label.y)
					? { label: { x: label.x as number, y: label.y as number } }
					: {}),
			};
			const style = (q.nameStyle ?? {}) as Record<string, unknown>;
			const font = typeof style.font === 'string' && style.font in PRINT_FONTS ? (style.font as PrintFont) : undefined;
			const size = finite(style.size) > 0 ? (style.size as number) : undefined;
			if (font || size) {
				placements[id].nameStyle = { ...(font ? { font } : {}), ...(size ? { size } : {}) };
			}
		}
		layouts.push({
			pageId,
			settings: {
				orientation: s.orientation,
				unit: s.unit,
				margin: s.margin,
				join: s.join,
				overlap: s.overlap,
				shadeOverlap: s.shadeOverlap,
				cutLines: s.cutLines,
				marks: s.marks,
				joinLabels: s.joinLabels,
				scaleBar: s.scaleBar,
			},
			pieces: placements,
			...(scaleBoxes ? { scaleBoxes: readScaleBoxes(scaleBoxes) } : {}),
			...(keys ? { keys: readJoinMarks(keys) } : {}),
		});
	}
	const activePage = layouts.some(l => l.pageId === r.activePage)
		? (r.activePage as string)
		: (layouts[0]?.pageId ?? '');
	return { customPageSizes, layouts, activePage };
}

export function activeLayout(layouts: PrintLayouts): PrintLayout | undefined {
	return layouts.layouts.find(l => l.pageId === layouts.activePage) ?? layouts.layouts[0];
}

export function newCustomPageId(layouts: PrintLayouts): string {
	let n = layouts.customPageSizes.length + 1;
	while (layouts.customPageSizes.some(p => p.id === `custom_${n}`)) n++;
	return `custom_${n}`;
}

/** The placement as an SVG matrix (y down, mm). */
export function layoutMatrix(p: LayoutPlacement): Matrix {
	const r = (p.rotation * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	return [c, s, -s, c, p.x, p.y];
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** Where a piece's name sits in its own frame: its saved spot kept inside the box, else the center. */
export function labelPoint(viewBox: PrintArtwork['viewBox'], p: LayoutPlacement): { x: number; y: number } {
	const [x, y, w, h] = viewBox;
	if (!p.label) return { x: x + w / 2, y: y + h / 2 };
	return { x: Math.min(x + w, Math.max(x, p.label.x)), y: Math.min(y + h, Math.max(y, p.label.y)) };
}

/** The point in a piece's frame under a layout point (mm), undoing its placement. */
export function toPieceFrame(p: LayoutPlacement, x: number, y: number): { x: number; y: number } {
	const r = (p.rotation * Math.PI) / 180;
	const [dx, dy] = [x - p.x, y - p.y];
	return { x: Math.cos(r) * dx + Math.sin(r) * dy, y: -Math.sin(r) * dx + Math.cos(r) * dy };
}

/** A piece's box on the layout, from its artwork's viewBox (its own frame, y down). */
export function placedBox(viewBox: PrintArtwork['viewBox'], p: LayoutPlacement): Box {
	const [x, y, w, h] = viewBox;
	const m = layoutMatrix(p);
	const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (const [u, v] of [
		[x, y],
		[x + w, y],
		[x, y + h],
		[x + w, y + h],
	]) {
		const px = m[0] * u + m[2] * v + m[4];
		const py = m[1] * u + m[3] * v + m[5];
		box.minX = Math.min(box.minX, px);
		box.minY = Math.min(box.minY, py);
		box.maxX = Math.max(box.maxX, px);
		box.maxY = Math.max(box.maxY, py);
	}
	return box;
}

/**
 * Places pieces the layout does not place yet in a row to the right of those it does, 10 mm apart,
 * each with its box's corner at the grid's top. Returns the completed placements.
 */
export function completePlacements(
	layout: PrintLayout,
	pieces: ReadonlyArray<{ id: string; viewBox: PrintArtwork['viewBox'] }>
): Record<string, LayoutPlacement> {
	const placements = { ...layout.pieces };
	let right = 0;
	for (const piece of pieces) {
		const p = placements[piece.id];
		if (p) right = Math.max(right, placedBox(piece.viewBox, p).maxX + 10);
	}
	for (const piece of pieces) {
		if (placements[piece.id]) continue;
		const [x, y, w] = piece.viewBox;
		placements[piece.id] = { x: right - x, y: -y, rotation: 0 };
		right += w + 10;
	}
	return placements;
}

/**
 * The pieces' artwork placed on one layout, as one artwork whose viewBox starts at the grid's
 * corner (PRJ-5). Pieces cannot sit left of or above the corner, so negative places are moved in.
 */
export function composeLayoutArtwork(
	layout: PrintLayout,
	pieces: ReadonlyArray<{ id: string; name?: string; artwork: PrintArtwork }>
): PrintArtwork {
	const placements = completePlacements(
		layout,
		pieces.map(p => ({ id: p.id, viewBox: p.artwork.viewBox }))
	);
	let maxX = 0;
	let maxY = 0;
	let minX = Infinity;
	let minY = Infinity;
	for (const p of pieces) {
		const box = placedBox(p.artwork.viewBox, placements[p.id]);
		minX = Math.min(minX, box.minX);
		minY = Math.min(minY, box.minY);
	}
	const shift: Matrix = [1, 0, 0, 1, Math.min(0, minX) * -1, Math.min(0, minY) * -1];
	const drawables: PrintArtwork['drawables'] = [];
	const labels: NonNullable<PrintArtwork['labels']> = [];
	for (const p of pieces) {
		const m = multiply(shift, layoutMatrix(placements[p.id]));
		const box = placedBox(p.artwork.viewBox, placements[p.id]);
		maxX = Math.max(maxX, box.maxX + shift[4]);
		maxY = Math.max(maxY, box.maxY + shift[5]);
		if (p.name) {
			labels.push({
				text: p.name,
				box: [box.minX + shift[4], box.minY + shift[5], box.maxX + shift[4], box.maxY + shift[5]],
			});
			// The name prints upright at its spot in the piece (PRJ-5).
			const at = labelPoint(p.artwork.viewBox, placements[p.id]);
			const style = nameStyle(placements[p.id]);
			drawables.push({
				kind: 'text',
				text: p.name,
				x: m[0] * at.x + m[2] * at.y + m[4],
				y: m[1] * at.x + m[3] * at.y + m[5],
				size: style.size / POINTS_PER_MM,
				font: style.font,
			});
		}
		for (const d of p.artwork.drawables) drawables.push({ ...d, matrix: d.matrix ? multiply(m, d.matrix) : m });
	}
	return { viewBox: [0, 0, Math.max(maxX, 1), Math.max(maxY, 1)], drawables, labels };
}

/** A piece name's default font and size (points). */
export const PIECE_NAME_STYLE: { font: PrintFont; size: number } = { font: 'helvetica', size: 18 };
/** Name sizes offered in the layout editor, points. */
export const PIECE_NAME_SIZES = [12, 18, 24, 36, 48, 72];

/** The font and size (points) a piece's name prints in. */
export function nameStyle(p: LayoutPlacement): { font: PrintFont; size: number } {
	return { ...PIECE_NAME_STYLE, ...p.nameStyle };
}

/** Print settings for printing a layout: poster mode, its page size, the pieces at the grid's corner. */
export function layoutPrintSettings(layout: PrintLayout, base: PrintSettings): PrintSettings {
	return {
		...base,
		...layout.settings,
		mode: 'poster',
		placement: { x: 0, y: 0 },
		scaleBoxes: layout.scaleBoxes,
		keys: layout.keys,
	};
}
