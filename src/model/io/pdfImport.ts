/**
 * Turns a vector pattern PDF into a project held in memory (PCE-13): read the pages, find the
 * pieces for the size layers the user confirms, then build one piece per pattern piece with the
 * size layers as sizes. The Import Pieces dialog (PCE-9) brings chosen pieces into the project.
 */
import { Vec2 } from '../../math/vector';
import { SketchDocument } from '../sketch';
import { addPiece, deletePiece } from '../pieceOperations';
import { newSizeId, sizeColor, type SizeDef } from '../sizes';
import { addLineSymbol, addPointSymbol, type LineSymbol, type LineSymbolType } from '../symbols';
import {
	findPdfPieces,
	guessSizeLayers,
	longestPath,
	mergePdfPieces,
	type NotationType,
	type PdfPiece,
	pathPoints,
	pointInPolygon,
	type SheetElement,
	turnPoint,
} from './pdfPattern';
import { legendLayers, readSizeLegend, type SizeLegendEntry } from './pdfSizeLegend';
import { arrangeLayouts, arrangePages, buildSheets, loosePages, type PageLayout, type PageSheet } from './pdfTiles';
import { readVectorPages, type VectorPage, type VectorPath, type VectorText } from './pdfVectors';

export interface PdfPattern {
	/** The sheets the pieces are found on: a page, or pages put together (PCE-13). */
	pages: VectorPage[];
	/** The file each sheet came from: a pattern's sizes may be split across several PDFs. */
	pageFiles: string[];
	/** Every page's layers, in first-seen order; layers of the same name in several files are one. */
	layers: string[];
	/** Each file's pages as read, and how they are put together into the sheets above. */
	files?: PdfPatternFile[];
	/** For each sheet, its file's pages it is made of, from 0. */
	sheetPages?: number[][];
	/** Sizes read from a size legend (pdfSizeLegend): each size layer's line style. */
	sizeStyles?: Map<string, string>;
}

export interface PdfPatternFile {
	name: string;
	pages: VectorPage[];
	sheets: PageSheet[];
	/** How the user said the pages fit, when they did; otherwise they fit by what they share. */
	layouts?: PageLayout[];
	/** Pages whose drawing runs on past their sheet: a page they join was not found. */
	loose: number[];
	/** The size legend whose sizes the pages draw on layers of their own, when they had none. */
	legend?: SizeLegendEntry[];
}

/** A file's pages arranged: by the user's layouts when given, else by what the pages share. */
export function arrangeFile(name: string, pages: VectorPage[], layouts?: PageLayout[]): PdfPatternFile {
	const sheets = layouts?.length ? arrangeLayouts(pages, layouts) : arrangePages(pages);
	return { name, pages, sheets, layouts: layouts?.length ? layouts : undefined, loose: loosePages(pages, sheets) };
}

/** The pattern's sheets and layers from its files' arrangements. */
export function patternOf(files: PdfPatternFile[]): PdfPattern {
	const pages: VectorPage[] = [];
	const pageFiles: string[] = [];
	const sheetPages: number[][] = [];
	const sizeStyles = new Map<string, string>();
	for (const file of files) {
		pages.push(...buildSheets(file.pages, file.sheets));
		for (const sheet of file.sheets) {
			pageFiles.push(file.name);
			sheetPages.push(sheet.pages);
		}
		for (const e of file.legend ?? []) if (!sizeStyles.has(e.name)) sizeStyles.set(e.name, e.style);
	}
	return {
		pages,
		pageFiles,
		layers: [...new Set(pages.flatMap(p => p.layers))],
		files,
		sheetPages,
		sizeStyles: sizeStyles.size ? sizeStyles : undefined,
	};
}

/** The pattern with one file's pages arranged again: by the user's layouts, or by themselves. */
export function rearrangePattern(pattern: PdfPattern, file: number, layouts?: PageLayout[]): PdfPattern {
	const files = [...(pattern.files ?? [])];
	files[file] = { ...arrangeFile(files[file].name, files[file].pages, layouts), legend: files[file].legend };
	return patternOf(files);
}

/**
 * Each file's pages, with the sizes of a size legend on layers of their own (pdfSizeLegend) in
 * the files whose layers are not sizes: the file's own legend, or else one in another of the
 * pattern's files.
 */
export function sizeLegendFiles(
	files: { name: string; pages: VectorPage[] }[]
): { name: string; pages: VectorPage[]; legend?: SizeLegendEntry[] }[] {
	const unsized = files.map(f => !guessSizeLayers([...new Set(f.pages.flatMap(p => p.layers))]).length);
	const shared = readSizeLegend(files.flatMap((f, i) => (unsized[i] ? f.pages : [])));
	return files.map((f, i) => {
		const own = unsized[i] ? readSizeLegend(f.pages) : [];
		const legend = own.length ? own : shared;
		const sized = unsized[i] && legend.length ? legendLayers(f.pages, legend) : null;
		return sized ? { name: f.name, pages: sized, legend } : f;
	});
}

export async function readPdfPattern(files: { name: string; bytes: Uint8Array }[]): Promise<PdfPattern> {
	const read: { name: string; pages: VectorPage[] }[] = [];
	for (const file of files) read.push({ name: file.name, pages: await readVectorPages(file.bytes) });
	// A file's pages that tile one sheet are read as that sheet: pieces may cross them.
	return patternOf(sizeLegendFiles(read).map(f => ({ ...arrangeFile(f.name, f.pages), legend: f.legend })));
}

/** The pieces on every page; a piece named the same in another file (its other sizes) joins it. */
export function findPatternPieces(pattern: PdfPattern, sizeLayers: string[]): PdfPiece[] {
	const pieces: PdfPiece[] = [];
	const byName = new Map<string, { piece: PdfPiece; file: string }>();
	for (const [i, page] of pattern.pages.entries())
		for (const piece of findPdfPieces(page, { sizeLayers, sizeStyles: pattern.sizeStyles })) {
			const key = piece.name.trim().toLowerCase();
			const same = byName.get(key);
			if (same && same.file !== pattern.pageFiles[i]) mergePdfPieces(same.piece, piece);
			else {
				pieces.push(piece);
				if (!same) byName.set(key, { piece, file: pattern.pageFiles[i] });
			}
		}
	return pieces;
}

/**
 * A new project holding the pieces, with the size layers as its sizes. Markings the user
 * classified become pattern symbols, sewing lines or text (PCE-13 step 4); the rest are lines.
 * Each marking and text is on the sizes `elementSizes` gives it (guessed or set in step 3, by size
 * layer; none for every size), else on its layer's.
 */
export function piecesToSketch(
	found: PdfPiece[],
	sizeLayers: string[],
	notations: ReadonlyMap<SheetElement, NotationType> = new Map(),
	elementSizes: ReadonlyMap<SheetElement, string[]> = new Map()
): SketchDocument {
	const sizes: SizeDef[] = [];
	for (const [i, name] of sizeLayers.entries())
		sizes.push({
			id: newSizeId(sizes),
			name: name.replace(/^size\s*/i, ''),
			color: sizeColor(i),
			dash: outlineDash(found, name),
		});
	const sizeIdByLayer = new Map(sizeLayers.map((l, i) => [l, sizes[i].id]));
	const settings = { sizes, active: sizes[0]?.id ?? null, hidden: [] };

	const source = new SketchDocument();
	source.setSizeSettings(settings);
	const firstPieceId = source.activePieceId;
	for (const piece of found) {
		const scratch = new SketchDocument();
		scratch.setSizeSettings(settings);
		// Thousands of points and curves: no undo snapshots, solves or notifications while drawing.
		scratch.runSilentDerivedUpdate(() => drawPiece(scratch, piece, sizeIdByLayer, notations, elementSizes));
		const record = addPiece(source, piece.name);
		record.snapshot = { ...scratch.takeSnapshot(), parameters: undefined };
	}
	// Drop the empty piece a new project starts with.
	if (found.length) deletePiece(source, firstPieceId, { zoom: 1, panX: 0, panY: 0 });
	return source;
}

interface Pt {
	x: number;
	y: number;
}

/** A size layer's line style: the dash its outlines use most (the sheet's size legend). */
function outlineDash(found: PdfPiece[], layer: string): number[] {
	const counts = new Map<string, { dash: number[]; n: number }>();
	for (const piece of found)
		for (const o of piece.outlines) {
			if (o.layer !== layer) continue;
			const longest = longestPath(o.paths);
			const dash = longest.dash.map(d => Number(d.toFixed(2)));
			const key = dash.join();
			counts.set(key, { dash, n: (counts.get(key)?.n ?? 0) + 1 });
		}
	return [...counts.values()].reduce((x, y) => (y.n > x.n ? y : x), { dash: [], n: 0 }).dash;
}

/** Draws a piece's outlines and markings, centred on the origin, in the sketch's y-up space. */
function drawPiece(
	sketch: SketchDocument,
	piece: PdfPiece,
	sizeIdByLayer: Map<string, string>,
	notations: ReadonlyMap<SheetElement, NotationType>,
	elementSizes: ReadonlyMap<SheetElement, string[]>
): void {
	const outer = piece.outlines[0].polygon;
	const xs = outer.map(p => p.x);
	const ys = outer.map(p => p.y);
	const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
	const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
	// Turned as the user asked (a piece drawn on its side), about its centre.
	const toWorld = (x: number, y: number) => {
		const p = turnPoint({ x, y }, { x: cx, y: cy }, piece.turns ?? 0);
		return new Vec2(p.x - cx, cy - p.y);
	};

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
			ids.push(id);
			if (!sizes) return;
			const entity = kind === 'line' ? sketch.lines.get(id) : sketch.splines.get(id);
			if (entity) (entity as { sizes?: string[] }).sizes = [...sizes];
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
			const id = sketch.addControlSpline(pointIds, false, undefined, false, knots).id;
			tag(id, 'spline');
			if (edgeLayer !== null) {
				// A curved outline edge, as short chords a notch can be found on.
				for (let k = 0; k + 3 < run.length; k += 3) {
					const [p0, p1, p2, p3] = run.slice(k, k + 4);
					const at = (t: number): Pt => {
						const u = 1 - t;
						return {
							x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
							y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
						};
					};
					for (let i = 0; i < 16; i++)
						edges.push({
							a: at(i / 16),
							b: at((i + 1) / 16),
							aId: i === 0 ? pointIds[k] : undefined,
							bId: i === 15 ? pointIds[k + 3] : undefined,
							lineId: id,
							layer: edgeLayer,
						});
				}
			}
			run = [];
		};
		const line = (a: Pt, b: Pt) => {
			if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01) return;
			const [p1, p2] = [point(a.x, a.y), point(b.x, b.y)];
			const id = sketch.addLine(p1, p2).id;
			tag(id, 'line');
			if (edgeLayer !== null) edges.push({ a, b, aId: p1, bId: p2, lineId: id, layer: edgeLayer });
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
		return ids;
	};

	const sizesOf = (layer: string) => {
		const id = sizeIdByLayer.get(layer);
		return id ? [id] : undefined;
	};
	/** An element's size ids: as guessed or set, else its layer's; undefined for every size. */
	const elementSizesOf = (e: SheetElement) => {
		const layers = elementSizes.get(e);
		if (!layers) return sizesOf(e.layer);
		const ids = [...sizeIdByLayer].filter(([l]) => layers.includes(l)).map(([, id]) => id);
		return ids.length && ids.length < sizeIdByLayer.size ? ids : undefined;
	};
	// Outline points and the edges through them, so a notch can sit on its edge.
	// aId and bId: the sketch points at a chord's ends, where it has them.
	const edges: { a: Pt; b: Pt; aId?: string; bId?: string; lineId: string; layer: string }[] = [];
	let edgeLayer: string | null = null;
	for (const outline of piece.outlines) {
		edgeLayer = outline.layer;
		for (const path of outline.paths) draw(path, sizesOf(outline.layer));
	}
	edgeLayer = null;

	const freePoint = (at: { x: number; y: number }, sizes: string[] | undefined) => {
		const pt = sketch.addPoint(toWorld(at.x, at.y));
		if (sizes) (pt as { sizes?: string[] }).sizes = [...sizes];
		return pt.id;
	};
	// Which side of an outline edge is out of the piece, 1 left of the edge's direction (its sketch
	// line's or spline's, a to b), -1 right: just beside the edge, the side its outline doesn't hold.
	// The outline says so exactly, where a guess from the piece's middle fails on a concave edge.
	const outlineOf = (edge: (typeof edges)[number]) =>
		piece.outlines.find(o => o.layer === edge.layer)?.polygon.map(p => toWorld(p.x, p.y));
	const outsideOf = (edge: (typeof edges)[number], at: Pt): 1 | -1 | undefined => {
		const outline = outlineOf(edge);
		const dir = toWorld(edge.b.x, edge.b.y).sub(toWorld(edge.a.x, edge.a.y));
		if (!outline || dir.length() < 1e-9) return undefined;
		dir.normalize();
		const beside = toWorld(at.x, at.y).add({ x: -dir.y * 0.25, y: dir.x * 0.25 });
		return pointInPolygon(beside, outline) ? -1 : 1;
	};
	// Which way a notch points as the PDF draws it: out of the piece when most of its points off
	// its outline (by over 0.3 mm) are outside the outline, into it when they are inside.
	const pointing = (edge: (typeof edges)[number], pts: Pt[]): 'in' | 'out' | undefined => {
		const outline = outlineOf(edge);
		if (!outline) return undefined;
		let [inside, outside] = [0, 0];
		for (const p of pts) {
			const at = toWorld(p.x, p.y);
			if (outline.some((a, i) => segmentDistance(at, a, outline[(i + 1) % outline.length]) <= 0.3)) continue;
			if (pointInPolygon(at, outline)) inside++;
			else outside++;
		}
		return inside || outside ? (outside > inside ? 'out' : 'in') : undefined;
	};
	const LINE_SYMBOLS: Partial<Record<NotationType, LineSymbolType>> = {
		grainline: 'grainline',
		place_on_fold: 'place_on_fold',
		lengthen: 'lengthen',
		buttonhole: 'buttonhole',
	};
	const lineSymbols: { symbol: LineSymbol; type: NotationType; mid: Pt }[] = [];
	for (const marking of piece.markings) {
		const type = notations.get(marking);
		const sizes = elementSizesOf(marking);
		const pts = pathPoints(marking);
		const lineSymbol = type && LINE_SYMBOLS[type];
		if (type === 'omit' || type === 'scale_box') continue;
		if (lineSymbol && pts.length > 1) {
			// The mark's longest straight run is the symbol's line (a fold bracket's long side).
			let best = [pts[0], pts[1]];
			for (let i = 1; i < pts.length; i++)
				if (
					Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) >
					Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y)
				)
					best = [pts[i - 1], pts[i]];
			const symbol = addLineSymbol(sketch, lineSymbol, freePoint(best[0], sizes), freePoint(best[1], sizes));
			lineSymbols.push({ symbol, type, mid: { x: (best[0].x + best[1].x) / 2, y: (best[0].y + best[1].y) / 2 } });
			const line = sketch.lines.get(symbol.lineId);
			if (line && sizes) (line as { sizes?: string[] }).sizes = [...sizes];
		} else if (type === 'notch' && pts.length) {
			// On the nearest outline edge of its own size, within 1.5 mm; else where it is drawn.
			let near: { edge: (typeof edges)[number]; at: Pt; t: number } | undefined;
			let d = 1.5;
			for (const p of pts)
				for (const edge of edges) {
					// Only its own sizes' outlines, and those drawn on every size.
					const edgeSize = sizeIdByLayer.get(edge.layer);
					if (sizes && edgeSize && !sizes.includes(edgeSize)) continue;
					const [dx, dy] = [edge.b.x - edge.a.x, edge.b.y - edge.a.y];
					const t = Math.max(
						0,
						Math.min(1, ((p.x - edge.a.x) * dx + (p.y - edge.a.y) * dy) / (dx * dx + dy * dy || 1))
					);
					const at = { x: edge.a.x + t * dx, y: edge.a.y + t * dy };
					const dd = Math.hypot(at.x - p.x, at.y - p.y);
					if (dd < d) [d, near] = [dd, { edge, at, t }];
				}
			// At an edge's end the notch uses the outline's own point.
			const pointId = !near
				? freePoint(pts[0], sizes)
				: ((near.t < 0.02 ? near.edge.aId : near.t > 0.98 ? near.edge.bId : undefined) ?? freePoint(near.at, sizes));
			const direction = near && pointing(near.edge, pts);
			addPointSymbol(sketch, 'notch', pointId, {
				...(near && { curveId: near.edge.lineId, side: outsideOf(near.edge, near.at) }),
				...(direction && { notchDirection: direction }),
			});
		} else if (type === 'button' && pts.length) {
			const xs = pts.map(p => p.x);
			const ys = pts.map(p => p.y);
			const center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
			addPointSymbol(sketch, 'button', freePoint(center, sizes), { diameter: Math.max(...xs) - Math.min(...xs) });
		} else {
			const ids = draw(marking, sizes);
			if (type === 'fold' || type === 'stitch')
				for (const id of ids) {
					const line = sketch.lines.get(id);
					if (line) line.lineType = type;
				}
		}
	}
	for (const text of piece.texts) {
		const type = notations.get(text);
		// Text that is its own thing, or the wording of a mark with no label of its own.
		if (type && ['notes', 'hardware', 'placement', 'fold', 'stitch'].includes(type))
			addNote(sketch, text, toWorld, elementSizesOf(text));
		else if (type && LINE_SYMBOLS[type]) {
			// A symbol's wording labels the nearest symbol of its type on the piece.
			let nearest: (typeof lineSymbols)[number] | undefined;
			for (const s of lineSymbols)
				if (
					s.type === type &&
					(!nearest ||
						Math.hypot(s.mid.x - text.x, s.mid.y - text.y) < Math.hypot(nearest.mid.x - text.x, nearest.mid.y - text.y))
				)
					nearest = s;
			if (nearest) nearest.symbol.label = text.text.replace(/\s*\n\s*/g, ' ');
		}
	}
}

/** How far p is from the segment a-b. */
function segmentDistance(p: Pt, a: Pt, b: Pt): number {
	const [dx, dy] = [b.x - a.x, b.y - a.y];
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/**
 * A notes block as a text box on the piece.
 * shortcut: plain text in the piece; becomes a project or piece note once notes exist (PCE-14).
 */
function addNote(
	sketch: SketchDocument,
	text: VectorText,
	toWorld: (x: number, y: number) => Vec2,
	sizes: string[] | undefined
): void {
	const lines = text.text.split('\n');
	const w = Math.max(...lines.map(l => l.length)) * text.size * 0.55;
	const h = lines.length * text.size * 1.25;
	// Box corners from the first baseline, along the text's direction (y down on the sheet).
	const [c, s] = [Math.cos(text.angle), Math.sin(text.angle)];
	const at = (u: number, v: number) => toWorld(text.x + u * c - v * s, text.y + u * s + v * c);
	const corners = [at(0, -text.size), at(w, -text.size), at(w, h - text.size), at(0, h - text.size)];
	const ids = corners.map(p => sketch.addPoint(p, false).id) as [string, string, string, string];
	const lineIds = ids.map((id, i) => sketch.addLine(id, ids[(i + 1) % 4], 'construction').id) as [
		string,
		string,
		string,
		string,
	];
	sketch.addParallelConstraint(lineIds[0], lineIds[2]);
	sketch.addParallelConstraint(lineIds[1], lineIds[3]);
	sketch.addPerpendicularConstraint(lineIds[0], lineIds[1]);
	sketch.addText({
		mode: 'text',
		sizes,
		text: text.text,
		fontFamily: 'Arial',
		bold: false,
		italic: false,
		height: text.size,
		characterSpacing: 0,
		verticalAlignment: 'top',
		placement: 'above',
		fitToPath: false,
		flipHorizontal: false,
		flipVertical: false,
		alignment: 'left',
		rectanglePointIds: ids,
		rectangleLineIds: lineIds,
	});
}
