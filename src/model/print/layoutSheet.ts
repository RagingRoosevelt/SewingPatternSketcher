/**
 * A print layout as a saved SVG arranges it (FIL-4): where each layout element goes and which
 * pages print, worked out as the layout editor and the PDF work them out (PRJ-5).
 */
import { POINTS_PER_MM, type PrintSettings } from './layout';
import { joinsNeeded, planLayoutPrint, type Matrix, type PrintArtwork } from './pdf';
import type { InfoShape, PatternInfo, SizeStyle } from './infoBox';
import { composeLayoutArtwork, layoutPlaces, layoutPrintSettings, type PrintLayout } from './printLayouts';

/** A page of a laid-out SVG: a whole sheet of paper, margins included, mm from the grid's corner. */
export interface SheetPage {
	/** As the PDF numbers it: pages no piece touches are left out. */
	number: number;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface LayoutSheet {
	/** Per layout element: from its piece's frame (mm, y down) to the sheet (mm, y down). */
	matrices: Record<string, Matrix>;
	/** The printed pages, in reading order. */
	pages: SheetPage[];
	/** What the pages and pieces cover: x, y, width, height, mm. */
	bounds: [number, number, number, number];
	/** The pattern info box (PRJ-7): its top left, mm, and its shapes in points. */
	infoBox?: { x: number; y: number; shapes: InfoShape[] };
}

type LayoutElement = { id: string; artwork: PrintArtwork };

/**
 * Each element's place: its placement in the layout, moved as composeLayoutArtwork moves it so no
 * element is left of or above the grid's corner. Both place by layoutPlaces, so they cannot differ.
 */
export function layoutPieceMatrices(layout: PrintLayout, pieces: ReadonlyArray<LayoutElement>): Record<string, Matrix> {
	return layoutPlaces(layout, pieces).matrices;
}

/**
 * The layout's elements and printed pages, given the pieces as the layout editor builds them (no
 * draw options), so the SVG's pages are the editor's and the PDF's. Null when the margins leave no
 * room on the page.
 */
export function layoutSheet(
	layout: PrintLayout,
	pieces: ReadonlyArray<LayoutElement & { name?: string }>,
	base: PrintSettings,
	pageSize: readonly [number, number],
	/** The pattern info box's text and legend, and the drawn sizes' styles (PRJ-7). */
	info?: { info?: PatternInfo; sizes: SizeStyle[] }
): LayoutSheet | null {
	// With the pattern info box, whose page prints even when no piece is on it, as in the PDF.
	const { art, plan, box } = planLayoutPrint(
		composeLayoutArtwork(layout, pieces),
		layoutPrintSettings(layout, base),
		pageSize,
		info
	);
	if (!plan) return null;
	const L = plan.layout;
	const k = POINTS_PER_MM;
	const { pageNo } = joinsNeeded(art, L);
	const pages: SheetPage[] = [];
	for (let r = 0; r < L.rows; r++) {
		for (let c = 0; c < L.cols; c++) {
			const number = pageNo(r, c);
			if (!number) continue;
			// A page shows its grid cell, from its margin; grid points are the artwork's, moved by off.
			pages.push({
				number,
				x: (c * L.step[0] - L.margin - L.off[0]) / k,
				y: (r * L.step[1] - L.margin - L.off[1]) / k,
				width: L.page[0] / k,
				height: L.page[1] / k,
			});
		}
	}
	const [, , w, h] = art.viewBox;
	const minX = Math.min(0, ...pages.map(p => p.x));
	const minY = Math.min(0, ...pages.map(p => p.y));
	const maxX = Math.max(w, ...pages.map(p => p.x + p.width));
	const maxY = Math.max(h, ...pages.map(p => p.y + p.height));
	const infoBox = box && {
		x: (box.place.c * L.step[0] - L.off[0]) / k + box.place.x,
		y: (box.place.r * L.step[1] - L.off[1]) / k + box.place.y,
		shapes: box.shapes,
	};
	return {
		matrices: layoutPieceMatrices(layout, pieces),
		pages,
		bounds: [minX, minY, maxX - minX, maxY - minY],
		...(infoBox ? { infoBox } : {}),
	};
}
