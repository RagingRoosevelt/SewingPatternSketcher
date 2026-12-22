import type { SketchSnapshot } from './history';
import type { SketchDocument } from './sketch';

/** Where a piece sits on the shared sheet: its frame's origin and rotation, degrees counterclockwise (PCE-3). */
export interface Placement {
	x: number;
	y: number;
	rotation: number;
}

export interface PieceView {
	panX: number;
	panY: number;
	zoom: number;
}

/** A pattern piece (PCE-1). The active piece's geometry lives in the sketch; the others keep a snapshot. */
export interface PieceRecord {
	id: string;
	name: string;
	placement: Placement;
	/** Saved view of the piece (PCE-4). */
	view?: PieceView;
	/** Geometry of an inactive piece, without parameters (they are shared, PCE-6). */
	snapshot?: SketchSnapshot;
	/** Other pieces shown faintly while this one is edited, in this piece's frame (PCE-10). */
	ghosts?: PieceGhost[];
	/** How the sizes print as layout elements (PCE-11); absent: all sizes together, nested. */
	sizeGroups?: SizeGroup[];
}

/** Sizes that print together as one layout element, each moved within it (PCE-11). */
export interface SizeGroup {
	id: string;
	sizeIds: string[];
	/** A size's shift from its nested place, mm in the piece's frame (y down); absent for none. */
	offsets?: Record<string, { x: number; y: number }>;
}

/**
 * The piece's layout elements over the project's sizes: its groups with sizes that no longer exist
 * dropped, sizes in no group added to the first, and empty groups left out. Without groups, or
 * without sizes, one group holds them all.
 */
export function layoutGroups(piece: PieceRecord, sizeIds: readonly string[]): SizeGroup[] {
	const known = new Set(sizeIds);
	const groups = (piece.sizeGroups ?? []).map(g => ({ ...g, sizeIds: g.sizeIds.filter(id => known.has(id)) }));
	const placed = new Set(groups.flatMap(g => g.sizeIds));
	const rest = sizeIds.filter(id => !placed.has(id));
	if (!groups.length) return [{ id: 'all', sizeIds: [...sizeIds] }];
	groups[0] = { ...groups[0], sizeIds: [...groups[0].sizeIds, ...rest] };
	const kept = groups.filter(g => g.sizeIds.length);
	return kept.length ? kept : [{ id: 'all', sizeIds: [...sizeIds] }];
}

/** A layout element's id: the first group keeps the piece's id, so existing layout places stay. */
export const layoutElementId = (piece: PieceRecord, groups: readonly SizeGroup[], group: SizeGroup) =>
	group === groups[0] ? piece.id : `${piece.id}~${group.id}`;

/** A display-only copy of another piece in the editor (PCE-10); never drawn in any output. */
export interface PieceGhost {
	id: string;
	pieceId: string;
	placement: Placement;
}

export const DEFAULT_PIECE_NAME = 'Piece 1';

export function defaultPieces(): { pieces: PieceRecord[]; activeId: string } {
	return {
		pieces: [{ id: 'piece_1', name: DEFAULT_PIECE_NAME, placement: { x: 0, y: 0, rotation: 0 } }],
		activeId: 'piece_1',
	};
}

const finite = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Validates untrusted pieces (a file). Without valid pieces the file is one piece holding the sketch. */
export function readPieces(raw: unknown, activeId: unknown): { pieces: PieceRecord[]; activeId: string } {
	const pieces: PieceRecord[] = [];
	const seen = new Set<string>();
	for (const p of Array.isArray(raw) ? raw : []) {
		if (!p || typeof p !== 'object') continue;
		const r = p as Record<string, unknown>;
		if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
		seen.add(r.id);
		const placement = (r.placement ?? {}) as Record<string, unknown>;
		const view = r.view as Record<string, unknown> | undefined;
		pieces.push({
			id: r.id,
			name: typeof r.name === 'string' && r.name.trim() ? r.name : `Piece ${pieces.length + 1}`,
			placement: { x: finite(placement.x), y: finite(placement.y), rotation: finite(placement.rotation) },
			...(view &&
				finite(view.zoom) > 0 && {
					view: { panX: finite(view.panX), panY: finite(view.panY), zoom: finite(view.zoom) },
				}),
			...(r.snapshot && typeof r.snapshot === 'object' && { snapshot: r.snapshot as SketchSnapshot }),
			...(Array.isArray(r.ghosts) && { ghosts: readGhosts(r.ghosts) }),
			...(Array.isArray(r.sizeGroups) && { sizeGroups: readSizeGroups(r.sizeGroups) }),
		});
	}
	// A ghost shows another piece that exists.
	for (const piece of pieces) {
		if (!piece.ghosts) continue;
		piece.ghosts = piece.ghosts.filter(g => g.pieceId !== piece.id && seen.has(g.pieceId));
		if (!piece.ghosts.length) delete piece.ghosts;
	}
	if (!pieces.length) return defaultPieces();
	const active = typeof activeId === 'string' && seen.has(activeId) ? activeId : pieces[0].id;
	// The active piece's geometry is the file's sketch snapshot.
	for (const piece of pieces) if (piece.id === active) delete piece.snapshot;
	return { pieces, activeId: active };
}

function readSizeGroups(raw: unknown[]): SizeGroup[] {
	const groups: SizeGroup[] = [];
	const used = new Set<string>();
	for (const g of raw) {
		const r = (g ?? {}) as Record<string, unknown>;
		if (typeof r.id !== 'string' || !r.id || groups.some(x => x.id === r.id) || !Array.isArray(r.sizeIds)) continue;
		// A size is in one group only.
		const sizeIds = r.sizeIds.filter((id): id is string => typeof id === 'string' && !used.has(id));
		for (const id of sizeIds) used.add(id);
		const offsets: Record<string, { x: number; y: number }> = {};
		for (const [id, o] of Object.entries(r.offsets && typeof r.offsets === 'object' ? r.offsets : {})) {
			const q = (o ?? {}) as Record<string, unknown>;
			if (sizeIds.includes(id) && Number.isFinite(q.x) && Number.isFinite(q.y)) {
				offsets[id] = { x: q.x as number, y: q.y as number };
			}
		}
		groups.push({ id: r.id, sizeIds, ...(Object.keys(offsets).length && { offsets }) });
	}
	return groups;
}

function readGhosts(raw: unknown[]): PieceGhost[] {
	const ghosts: PieceGhost[] = [];
	for (const g of raw) {
		const r = (g ?? {}) as Record<string, unknown>;
		const p = (r.placement ?? {}) as Record<string, unknown>;
		if (typeof r.id !== 'string' || typeof r.pieceId !== 'string' || ghosts.some(x => x.id === r.id)) continue;
		ghosts.push({
			id: r.id,
			pieceId: r.pieceId,
			placement: { x: finite(p.x), y: finite(p.y), rotation: finite(p.rotation) },
		});
	}
	return ghosts;
}

export function newPieceId(pieces: readonly PieceRecord[]): string {
	const used = new Set(pieces.map(p => p.id));
	let n = pieces.length + 1;
	while (used.has(`piece_${n}`)) n++;
	return `piece_${n}`;
}

/** Placement as an SVG matrix in y-down coordinates, with translations multiplied by scale. */
export function placementMatrix(p: Placement, scale = 1): string {
	const r = (p.rotation * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	const n = (v: number) => Number(v.toFixed(6));
	return `matrix(${n(c)} ${n(-s)} ${n(s)} ${n(c)} ${n(p.x * scale)} ${n(-p.y * scale)})`;
}

/** The placement that maps piece `other`'s frame into the frame of `base` (both on the sheet). */
export function relativePlacement(base: Placement, other: Placement): Placement {
	const r = (-base.rotation * Math.PI) / 180;
	const dx = other.x - base.x;
	const dy = other.y - base.y;
	return {
		x: dx * Math.cos(r) - dy * Math.sin(r),
		y: dx * Math.sin(r) + dy * Math.cos(r),
		rotation: other.rotation - base.rotation,
	};
}

/** Applies a placement to a point of the piece's frame (y up). */
export function placePoint(p: Placement, x: number, y: number): { x: number; y: number } {
	const r = (p.rotation * Math.PI) / 180;
	return { x: x * Math.cos(r) - y * Math.sin(r) + p.x, y: x * Math.sin(r) + y * Math.cos(r) + p.y };
}

/** A piece's geometry as a full snapshot, with the shared parameters. */
export function pieceSnapshot(sketch: SketchDocument, id: string): SketchSnapshot | undefined {
	if (id === sketch.activePieceId) return sketch.takeSnapshot();
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece?.snapshot) return undefined;
	return { ...piece.snapshot, parameters: sketch.getAllParameters().map(p => ({ ...p })) };
}

/** Bounds of a piece's points on the sheet (PCE-3), or null for an empty piece. */
export function pieceSheetBounds(
	sketch: SketchDocument,
	id: string
): { minX: number; minY: number; maxX: number; maxY: number } | null {
	const piece = sketch.pieces.find(p => p.id === id);
	const snapshot = pieceSnapshot(sketch, id);
	if (!piece || !snapshot?.points.length) return null;
	const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (const point of snapshot.points) {
		const q = placePoint(piece.placement, point.x, point.y);
		b.minX = Math.min(b.minX, q.x);
		b.minY = Math.min(b.minY, q.y);
		b.maxX = Math.max(b.maxX, q.x);
		b.maxY = Math.max(b.maxY, q.y);
	}
	return b;
}

/**
 * Pairs of pieces whose bounding boxes overlap on the sheet (PCE-3).
 * shortcut: compares bounding boxes, so pieces that only nest into each other's corners count as
 * overlapping; compare outlines when pieces get a defined outline.
 */
export function overlappingPieces(sketch: SketchDocument): Array<[string, string]> {
	const boxes = sketch.pieces.map(p => [p.id, pieceSheetBounds(sketch, p.id)] as const);
	const pairs: Array<[string, string]> = [];
	for (let i = 0; i < boxes.length; i++) {
		for (let j = i + 1; j < boxes.length; j++) {
			const a = boxes[i][1];
			const b = boxes[j][1];
			if (a && b && a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY) {
				pairs.push([boxes[i][0], boxes[j][0]]);
			}
		}
	}
	return pairs;
}
