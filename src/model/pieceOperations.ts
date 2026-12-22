import type { SketchArtwork } from './io/svgIO';
import { SketchDocument } from './sketch';
import { recomputeParametersAndConstraints } from './parameterOperations';
import {
	newPieceId,
	pieceSheetBounds,
	pieceSnapshot,
	placementMatrix,
	relativePlacement,
	type PieceRecord,
	type PieceView,
	type Placement,
} from './pieces';

/**
 * Runs fn on a scratch sketch holding an inactive piece, solved with the shared parameters.
 * The active piece is the sketch itself.
 */
export function withPieceSketch<T>(
	sketch: SketchDocument,
	id: string,
	fn: (piece: SketchDocument) => T
): T | undefined {
	if (id === sketch.activePieceId) return fn(sketch);
	const snapshot = pieceSnapshot(sketch, id);
	if (!snapshot) return undefined;
	const scratch = new SketchDocument();
	// A new sketch resets the global display settings; keep the project's.
	scratch.setDisplaySettings(sketch.displaySettings);
	scratch.setSizeSettings(sketch.sizeSettings);
	scratch.restoreSnapshot(snapshot);
	recomputeParametersAndConstraints(scratch);
	return fn(scratch);
}

const escapeAttr = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The visible SVG of every piece, each in its own group placed on the sheet (PCE-2), and the sheet's
 * bounds. A file with one piece keeps the single-sketch layout.
 */
export function composePieceArtwork(
	sketch: SketchDocument,
	active: SketchArtwork,
	build: (piece: PieceRecord, pieceSketch: SketchDocument) => SketchArtwork,
	scale: number
): { bounds: [number, number, number, number]; body: string } {
	if (sketch.pieces.length <= 1) {
		return { bounds: active.bounds, body: [...active.images, ...active.groups].join('\n  ') };
	}
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	const parts: string[] = [];
	for (const piece of sketch.pieces) {
		const art = piece.id === sketch.activePieceId ? active : withPieceSketch(sketch, piece.id, s => build(piece, s));
		if (!art) continue;
		const [bx, by, bw, bh] = art.bounds;
		const r = (piece.placement.rotation * Math.PI) / 180;
		for (const [x, yd] of [
			[bx, by],
			[bx + bw, by],
			[bx, by + bh],
			[bx + bw, by + bh],
		]) {
			// The placement in y-down coordinates, as placementMatrix writes it.
			const px = Math.cos(r) * x + Math.sin(r) * yd + piece.placement.x;
			const py = -Math.sin(r) * x + Math.cos(r) * yd - piece.placement.y;
			minX = Math.min(minX, px);
			minY = Math.min(minY, py);
			maxX = Math.max(maxX, px);
			maxY = Math.max(maxY, py);
		}
		// Group ids repeat in every piece, so they take the piece id as a prefix.
		const inner = [...art.images, ...art.groups].map(g => g.replace(/^<g id="/, `<g id="${piece.id}-`)).join('\n    ');
		parts.push(
			`<g id="${piece.id}" data-piece-name="${escapeAttr(piece.name)}" transform="${placementMatrix(piece.placement, scale)}">\n    ${inner}\n  </g>`
		);
	}
	return { bounds: [minX, minY, maxX - minX, maxY - minY], body: parts.join('\n  ') };
}

/**
 * Every inactive piece drawn in the active piece's frame, for the canvas (PCE-5). Coordinates are
 * millimeters, y down.
 */
export function pieceBackdropMarkup(
	sketch: SketchDocument,
	build: (pieceSketch: SketchDocument) => SketchArtwork
): string {
	const base = sketch.pieces.find(p => p.id === sketch.activePieceId)?.placement ?? { x: 0, y: 0, rotation: 0 };
	const parts: string[] = [];
	for (const piece of sketch.pieces) {
		if (piece.id === sketch.activePieceId) continue;
		const art = withPieceSketch(sketch, piece.id, build);
		if (!art) continue;
		parts.push(
			`<g data-piece-id="${escapeAttr(piece.id)}" transform="${placementMatrix(relativePlacement(base, piece.placement))}">${[...art.images, ...art.groups].join('')}</g>`
		);
	}
	return parts.join('');
}

/** Stores the active piece and makes another one active, keeping parameters shared (PCE-5, PCE-6). */
export function switchPiece(sketch: SketchDocument, id: string, currentView: PieceView): PieceView | undefined {
	const target = sketch.pieces.find(p => p.id === id);
	const current = sketch.pieces.find(p => p.id === sketch.activePieceId);
	if (!target || !current || id === sketch.activePieceId) return undefined;
	const snapshot = pieceSnapshot(sketch, id)!;
	current.snapshot = { ...sketch.takeSnapshot(), parameters: undefined };
	current.view = currentView;
	delete target.snapshot;
	sketch.activePieceId = id;
	sketch.restoreSnapshot(snapshot);
	sketch.clearSelection();
	recomputeParametersAndConstraints(sketch);
	sketch.clearHistory();
	sketch.notify();
	return target.view;
}

function emptySnapshot(sketch: SketchDocument) {
	const scratch = new SketchDocument();
	scratch.setDisplaySettings(sketch.displaySettings);
	return { ...scratch.takeSnapshot(), parameters: undefined };
}

/** Adds an empty piece next to the others on the sheet, or a copy of one (PCE-5). */
export function addPiece(sketch: SketchDocument, name: string, copyOf?: string): PieceRecord {
	const source = copyOf ? pieceSnapshot(sketch, copyOf) : undefined;
	const id = newPieceId(sketch.pieces);
	// Next to the rightmost piece, so pieces start apart on the sheet (PCE-3).
	const bounds = sketch.pieces.map(p => pieceSheetBounds(sketch, p.id)).filter(b => b !== null);
	const right = bounds.length ? Math.max(...bounds.map(b => b.maxX)) + 50 : 0;
	const piece: PieceRecord = {
		id,
		name,
		placement: { x: right, y: 0, rotation: 0 },
		snapshot: source ? { ...structuredClone(source), parameters: undefined } : emptySnapshot(sketch),
	};
	sketch.pieces.push(piece);
	sketch.notify();
	return piece;
}

export function deletePiece(sketch: SketchDocument, id: string, currentView: PieceView): PieceView | undefined {
	if (sketch.pieces.length <= 1) return undefined;
	let view: PieceView | undefined;
	if (id === sketch.activePieceId) {
		const next = sketch.pieces.find(p => p.id !== id)!;
		view = switchPiece(sketch, next.id, currentView);
	}
	sketch.pieces = sketch.pieces.filter(p => p.id !== id);
	sketch.notify();
	return view;
}

export function renamePiece(sketch: SketchDocument, id: string, name: string): void {
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece || !name.trim()) return;
	piece.name = name.trim();
	sketch.notify();
}

export function movePieceInList(sketch: SketchDocument, id: string, by: number): void {
	const i = sketch.pieces.findIndex(p => p.id === id);
	const j = i + by;
	if (i < 0 || j < 0 || j >= sketch.pieces.length) return;
	[sketch.pieces[i], sketch.pieces[j]] = [sketch.pieces[j], sketch.pieces[i]];
	sketch.notify();
}

export function setPiecePlacement(sketch: SketchDocument, id: string, placement: Placement): void {
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece) return;
	piece.placement = { ...placement };
	sketch.notify();
}
