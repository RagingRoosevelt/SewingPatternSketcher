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
import { readInfoBoxPlace, readPatternInfo, type InfoBoxPlace, type PatternInfo } from './infoBox';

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
	/**
	 * Dimensions moved in the layout editor, by constraint id: the move in the piece's own frame
	 * (mm), so it turns with the piece (PRJ-5). The print still moves a dimension that is off the
	 * printed pages onto one.
	 */
	dimensions?: Record<string, { x: number; y: number }>;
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
	/** Where the pattern info box sits (PRJ-7); absent: its default place on the first page. */
	infoBox?: InfoBoxPlace;
}

export interface PrintLayouts {
	customPageSizes: CustomPageSize[];
	/** One layout per supported page size, in the order the user added them. */
	layouts: PrintLayout[];
	/** Page size the print dialog last used. */
	activePage: string;
	/** The layout Save arranges the pieces as (FIL-4); absent: lined up in a row (PCE-3). */
	svgLayout?: string;
	/** The pattern info box's text and legend, the same on every layout (PRJ-7); absent: no box. */
	info?: PatternInfo;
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
		const { pageId, settings, pieces, scaleBoxes, keys, infoBox } = (l ?? {}) as Record<string, unknown>;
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
			const moved = Object.entries(q.dimensions && typeof q.dimensions === 'object' ? q.dimensions : {}).filter(
				(entry): entry is [string, { x: number; y: number }] => {
					const v = (entry[1] ?? {}) as Record<string, unknown>;
					return Number.isFinite(v.x) && Number.isFinite(v.y);
				}
			);
			if (moved.length) placements[id].dimensions = Object.fromEntries(moved.map(([k, v]) => [k, { x: v.x, y: v.y }]));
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
			...(readInfoBoxPlace(infoBox) ? { infoBox: readInfoBoxPlace(infoBox) } : {}),
		});
	}
	const activePage = layouts.some(l => l.pageId === r.activePage)
		? (r.activePage as string)
		: (layouts[0]?.pageId ?? '');
	const svgLayout = layouts.find(l => l.pageId === r.svgLayout)?.pageId;
	const info = readPatternInfo(r.info);
	return {
		customPageSizes,
		layouts,
		activePage,
		...(svgLayout ? { svgLayout } : {}),
		...(info ? { info } : {}),
	};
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

/**
 * The box that places a piece on a layout, in its own frame: its artwork without dimensions or
 * construction lines, so what the print draws never moves it (PRJ-5).
 */
export function layoutBox(artwork: PrintArtwork): PrintArtwork['viewBox'] {
	return artwork.layoutBox ?? artwork.viewBox;
}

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
 * A placement turned to `rotation` degrees clockwise about its box's center, so the piece stays
 * where it is (PRT-5). A turned rectangle's bounding box keeps its center, so turning by small
 * steps does not drift.
 */
export function rotatePlacement(
	viewBox: PrintArtwork['viewBox'],
	p: LayoutPlacement,
	rotation: number
): LayoutPlacement {
	const degrees = Math.round(rotation * 1e6) / 1e6;
	const turned = { ...p, rotation: ((degrees % 360) + 360) % 360 };
	const [before, after] = [placedBox(viewBox, p), placedBox(viewBox, turned)];
	turned.x += (before.minX + before.maxX - after.minX - after.maxX) / 2;
	turned.y += (before.minY + before.maxY - after.minY - after.maxY) / 2;
	return turned;
}

/** Which edges or centers of the selected pieces' boxes to line up (PRT-5). */
export type LayoutAlignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

type LayoutItem = { id: string; viewBox: PrintArtwork['viewBox'] };

/** A box's start and size along one axis of the page (x across, y down). */
const span = (box: Box, axis: 'x' | 'y') =>
	axis === 'x' ? { start: box.minX, size: box.maxX - box.minX } : { start: box.minY, size: box.maxY - box.minY };

/** Moves a placement along one axis. */
const shifted = (p: LayoutPlacement, axis: 'x' | 'y', by: number): LayoutPlacement =>
	axis === 'x' ? { ...p, x: p.x + by } : { ...p, y: p.y + by };

/**
 * Lines up the items' boxes on the edge or center of the box around them all (PRT-5): left and
 * right edges, or centers across; top and bottom edges, or centers down. Other placements are kept.
 */
export function alignPlacements(
	items: readonly LayoutItem[],
	placements: Readonly<Record<string, LayoutPlacement>>,
	how: LayoutAlignment
): Record<string, LayoutPlacement> {
	const next = { ...placements };
	if (items.length < 2) return next;
	const axis = how === 'left' || how === 'center' || how === 'right' ? 'x' : 'y';
	const spans = items.map(item => ({ id: item.id, ...span(placedBox(item.viewBox, placements[item.id]), axis) }));
	const start = Math.min(...spans.map(s => s.start));
	const end = Math.max(...spans.map(s => s.start + s.size));
	for (const s of spans) {
		const to =
			how === 'left' || how === 'top'
				? start
				: how === 'right' || how === 'bottom'
					? end - s.size
					: (start + end - s.size) / 2;
		next[s.id] = shifted(placements[s.id], axis, to - s.start);
	}
	return next;
}

/**
 * Spaces the items' boxes with equal gaps across (x) or down (y), the first and last staying where
 * they are (PRT-5). Needs three or more; other placements are kept.
 */
export function distributePlacements(
	items: readonly LayoutItem[],
	placements: Readonly<Record<string, LayoutPlacement>>,
	axis: 'x' | 'y'
): Record<string, LayoutPlacement> {
	const next = { ...placements };
	if (items.length < 3) return next;
	const spans = items
		.map(item => ({ id: item.id, ...span(placedBox(item.viewBox, placements[item.id]), axis) }))
		.sort((a, b) => a.start - b.start);
	const [first, last] = [spans[0], spans[spans.length - 1]];
	const total = spans.reduce((sum, s) => sum + s.size, 0);
	const gap = (last.start + last.size - first.start - total) / (spans.length - 1);
	let at = first.start;
	for (const s of spans) {
		next[s.id] = shifted(placements[s.id], axis, at - s.start);
		at += s.size + gap;
	}
	return next;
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
 * Where each layout element goes (PRJ-5): its placement, completed for the unplaced, and its matrix
 * from its own frame to the grid, all moved together so none is left of or above the grid's corner.
 * Elements are placed by their layout boxes, so the dimensions and construction lines the print
 * draws never move one. The PDF, the layout editor's pages and the saved SVG (FIL-4) all place by this.
 */
export function layoutPlaces(
	layout: PrintLayout,
	pieces: ReadonlyArray<{ id: string; artwork: PrintArtwork }>
): { placements: Record<string, LayoutPlacement>; shift: Matrix; matrices: Record<string, Matrix> } {
	const placements = completePlacements(
		layout,
		pieces.map(p => ({ id: p.id, viewBox: layoutBox(p.artwork) }))
	);
	let minX = Infinity;
	let minY = Infinity;
	for (const p of pieces) {
		const box = placedBox(layoutBox(p.artwork), placements[p.id]);
		minX = Math.min(minX, box.minX);
		minY = Math.min(minY, box.minY);
	}
	const shift: Matrix = [1, 0, 0, 1, -Math.min(0, minX), -Math.min(0, minY)];
	const matrices = Object.fromEntries(pieces.map(p => [p.id, multiply(shift, layoutMatrix(placements[p.id]))]));
	return { placements, shift, matrices };
}

/**
 * The pieces' artwork placed on one layout, as one artwork whose viewBox starts at the grid's
 * corner (PRJ-5). Pieces cannot sit left of or above the corner, so negative places are moved in.
 */
export function composeLayoutArtwork(
	layout: PrintLayout,
	pieces: ReadonlyArray<{ id: string; name?: string; artwork: PrintArtwork }>
): PrintArtwork {
	// The grid and its joins are sized by the layout boxes too, so what the print draws adds no page.
	const { placements, shift, matrices } = layoutPlaces(layout, pieces);
	let maxX = 0;
	let maxY = 0;
	const drawables: PrintArtwork['drawables'] = [];
	const labels: NonNullable<PrintArtwork['labels']> = [];
	for (const p of pieces) {
		const placement = placements[p.id];
		const m = matrices[p.id];
		const box = placedBox(layoutBox(p.artwork), placement);
		maxX = Math.max(maxX, box.maxX + shift[4]);
		maxY = Math.max(maxY, box.maxY + shift[5]);
		if (p.name) {
			labels.push({
				text: p.name,
				box: [box.minX + shift[4], box.minY + shift[5], box.maxX + shift[4], box.maxY + shift[5]],
			});
			// The name prints upright at its spot in the piece (PRJ-5).
			const at = labelPoint(layoutBox(p.artwork), placement);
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
		for (const d of p.artwork.drawables) {
			// A dimension moved in the layout editor moves in the piece's frame.
			const moved = d.part?.kind === 'dimension' ? placement.dimensions?.[d.part.id] : undefined;
			const own = moved ? multiply(m, [1, 0, 0, 1, moved.x, moved.y]) : m;
			drawables.push({
				...d,
				matrix: d.matrix ? multiply(own, d.matrix) : own,
				...(d.part ? { part: { ...d.part, piece: p.id } } : {}),
			});
		}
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
		infoBox: layout.infoBox,
	};
}
