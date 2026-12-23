/**
 * Turns a vector pattern PDF into a project held in memory (PCE-13): read the pages, find the
 * pieces for the size layers the user confirms, then build one piece per pattern piece with the
 * size layers as sizes. The Import Pieces dialog (PCE-9) brings chosen pieces into the project.
 */
import { Vec2 } from '../../math/vector';
import { SketchDocument } from '../sketch';
import { addPiece, deletePiece } from '../pieceOperations';
import { newSizeId, sizeColor, type SizeDef } from '../sizes';
import { findPdfPieces, type PdfPiece } from './pdfPattern';
import { readVectorPages, type VectorPage, type VectorPath } from './pdfVectors';

export interface PdfPattern {
	pages: VectorPage[];
	/** Every page's layers, in first-seen order. */
	layers: string[];
}

export async function readPdfPattern(bytes: Uint8Array): Promise<PdfPattern> {
	const pages = await readVectorPages(bytes);
	return { pages, layers: [...new Set(pages.flatMap(p => p.layers))] };
}

export function findPatternPieces(pattern: PdfPattern, sizeLayers: string[]): PdfPiece[] {
	return pattern.pages.flatMap(page => findPdfPieces(page, { sizeLayers }));
}

/** A new project holding the pieces, with the size layers as its sizes. */
export function piecesToSketch(found: PdfPiece[], sizeLayers: string[]): SketchDocument {
	const sizes: SizeDef[] = [];
	for (const [i, name] of sizeLayers.entries()) sizes.push({ id: newSizeId(sizes), name, color: sizeColor(i) });
	const sizeIdByLayer = new Map(sizeLayers.map((l, i) => [l, sizes[i].id]));
	const settings = { sizes, active: sizes[0]?.id ?? null, hidden: [] };

	const source = new SketchDocument();
	source.setSizeSettings(settings);
	const firstPieceId = source.activePieceId;
	for (const piece of found) {
		const scratch = new SketchDocument();
		scratch.setSizeSettings(settings);
		// Thousands of points and curves: no undo snapshots, solves or notifications while drawing.
		scratch.runSilentDerivedUpdate(() => drawPiece(scratch, piece, sizeIdByLayer));
		const record = addPiece(source, piece.name);
		record.snapshot = { ...scratch.takeSnapshot(), parameters: undefined };
	}
	// Drop the empty piece a new project starts with.
	if (found.length) deletePiece(source, firstPieceId, { zoom: 1, panX: 0, panY: 0 });
	return source;
}

/** Draws a piece's outlines and markings, centred on the origin, in the sketch's y-up space. */
function drawPiece(sketch: SketchDocument, piece: PdfPiece, sizeIdByLayer: Map<string, string>): void {
	const outer = piece.outlines[0].polygon;
	const xs = outer.map(p => p.x);
	const ys = outer.map(p => p.y);
	const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
	const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
	const toWorld = (x: number, y: number) => new Vec2(x - cx, cy - y);

	// Points shared by consecutive segments (and by paths that meet) are one sketch point.
	const pointAt = new Map<string, string>();
	const point = (x: number, y: number): string => {
		const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
		let id = pointAt.get(key);
		if (!id) {
			id = sketch.addPoint(toWorld(x, y)).id;
			pointAt.set(key, id);
		}
		return id;
	};

	const draw = (path: VectorPath, sizes: string[] | undefined) => {
		const ids: string[] = [];
		const tag = (id: string, kind: 'line' | 'spline') => {
			if (!sizes) return;
			const entity = kind === 'line' ? sketch.lines.get(id) : sketch.splines.get(id);
			if (entity) (entity as { sizes?: string[] }).sizes = [...sizes];
			ids.push(id);
		};
		let start: { x: number; y: number } | null = null;
		let cur: { x: number; y: number } | null = null;
		// A run of consecutive curves becomes one control spline with knots of multiplicity 3,
		// which is exactly the PDF's piecewise Bézier.
		let run: { x: number; y: number }[] = [];
		const flush = () => {
			if (run.length < 4) return void (run = []);
			const pointIds = run.map((p, i) => (i % 3 === 0 ? point(p.x, p.y) : sketch.addPoint(toWorld(p.x, p.y)).id));
			const spans = (run.length - 1) / 3;
			const knots = [0, 0, 0, 0];
			for (let s = 1; s < spans; s++) knots.push(s, s, s);
			knots.push(spans, spans, spans, spans);
			tag(sketch.addControlSpline(pointIds, false, undefined, false, knots).id, 'spline');
			run = [];
		};
		const line = (a: { x: number; y: number }, b: { x: number; y: number }) => {
			if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01) return;
			tag(sketch.addLine(point(a.x, a.y), point(b.x, b.y)).id, 'line');
		};
		for (const s of path.segments) {
			if (s.kind === 'M') {
				flush();
				start = cur = { x: s.x, y: s.y };
			} else if (s.kind === 'L' && cur) {
				flush();
				line(cur, s);
				cur = { x: s.x, y: s.y };
			} else if (s.kind === 'C' && cur) {
				if (!run.length) run.push(cur);
				run.push({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, { x: s.x, y: s.y });
				cur = { x: s.x, y: s.y };
			} else if (s.kind === 'Z' && cur && start) {
				flush();
				line(cur, start);
				cur = start;
			}
		}
		flush();
	};

	const sizesOf = (layer: string) => {
		const id = sizeIdByLayer.get(layer);
		return id ? [id] : undefined;
	};
	for (const outline of piece.outlines) for (const path of outline.paths) draw(path, sizesOf(outline.layer));
	for (const marking of piece.markings) draw(marking, sizesOf(marking.layer));
}
