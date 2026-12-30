/**
 * Projecting geometry from a ghost into the edited piece (PCE-15). A projection is the piece's own
 * geometry, held by a ProjectionConstraint at the source element's position: the source piece is
 * solved at the active size and placed by the ghost's placement. Resolving happens here, outside
 * the solver; the solver only sees fixed points (and a held radius).
 */
import { Vec2, type XY } from '../math/vector';
import { ProjectionConstraint, type ProjectionSource } from '../solver/constraints/projection';
import type { BezierSegment } from '../math/spline';
import type { SketchDocument } from './sketch';
import { withPieceSketch } from './pieceOperations';
import type { Placement } from './pieces';
import { addControlSpline, addFitSpline } from './splineOperations';
import { type EditableLineType, isRoundCurveLineType } from './lineTypes';

export type ProjectableKind = 'point' | 'line' | 'circle' | 'arc' | 'curve';

const KIND_LABEL: Record<ProjectableKind, string> = {
	point: 'point',
	line: 'line',
	circle: 'circle',
	arc: 'arc',
	curve: 'curve',
};

/** Maps a ghost's piece frame into the edited piece's frame (y up): rotate, then move. */
export function ghostToPiece(p: Placement): (q: XY) => Vec2 {
	const r = (p.rotation * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	return q => new Vec2(c * q.x - s * q.y + p.x, s * q.x + c * q.y + p.y);
}

export function pieceToGhost(p: Placement): (q: XY) => Vec2 {
	const r = (p.rotation * Math.PI) / 180;
	const [c, s] = [Math.cos(r), Math.sin(r)];
	return q => {
		const [x, y] = [q.x - p.x, q.y - p.y];
		return new Vec2(c * x + s * y, -s * x + c * y);
	};
}

/**
 * The points that define an element, in a fixed order (a spline's fit or control points, then
 * its handle lines' ends), and a circle's or arc's radius. Null for what cannot be projected.
 */
export function definingPoints(
	sketch: SketchDocument,
	entityId: string
): { kind: ProjectableKind; pointIds: string[]; radius?: number } | null {
	if (sketch.points.has(entityId) && !entityId.startsWith('projection:'))
		return { kind: 'point', pointIds: [entityId] };
	const line = sketch.lines.get(entityId);
	if (line) return line.lineType === 'spline_handle' ? null : { kind: 'line', pointIds: [line.p1Id, line.p2Id] };
	const circle = sketch.circles.get(entityId);
	if (circle) return { kind: 'circle', pointIds: [circle.centerId], radius: circle.radius };
	const arc = sketch.arcs.get(entityId);
	if (arc) return { kind: 'arc', pointIds: [arc.centerId, arc.startPointId, arc.endPointId], radius: arc.radius };
	const spline = sketch.splines.get(entityId);
	if (spline) {
		const handles = (spline.tangentLineIds ?? []).flatMap(id => {
			const handle = sketch.lines.get(id);
			return handle ? [handle.p1Id, handle.p2Id] : [];
		});
		return { kind: 'curve', pointIds: [...spline.pointIds, ...handles] };
	}
	return null;
}

/** An element's line type (a spline's is solid or construction); undefined for a point. */
export function lineTypeOf(sketch: SketchDocument, entityId: string): EditableLineType | undefined {
	const line = sketch.lines.get(entityId);
	if (line) return line.lineType === 'spline_handle' ? undefined : line.lineType;
	const round = sketch.circles.get(entityId) ?? sketch.arcs.get(entityId);
	if (round) return round.lineType;
	const spline = sketch.splines.get(entityId);
	if (spline) return spline.isConstruction ? 'construction' : 'solid';
	return undefined;
}

/**
 * Gives an element a line type directly, with no undo step (a projection following its source):
 * a circle or arc only a round curve's types, a spline only solid or construction.
 */
function applyLineType(sketch: SketchDocument, entityId: string, type: EditableLineType): void {
	const line = sketch.lines.get(entityId);
	if (line && line.lineType !== 'spline_handle') line.lineType = type;
	const round = sketch.circles.get(entityId) ?? sketch.arcs.get(entityId);
	if (round && isRoundCurveLineType(type)) round.lineType = type;
	const spline = sketch.splines.get(entityId);
	if (spline && (type === 'solid' || type === 'construction'))
		spline.isConstruction = type === 'construction' || undefined;
}

/** An element's outline for the Project tool's highlight, in the source's own frame. */
export function outlineOf(sketch: SketchDocument, entityId: string): Vec2[] {
	const at = (id: string) => {
		const p = sketch.points.get(id)!;
		return new Vec2(p.x, p.y);
	};
	if (sketch.points.has(entityId)) return [at(entityId)];
	const line = sketch.lines.get(entityId);
	if (line) return [at(line.p1Id), at(line.p2Id)];
	const round = sketch.circles.get(entityId) ?? sketch.arcs.get(entityId);
	if (round) {
		const c = at(round.centerId);
		let [a0, sweep] = [0, 2 * Math.PI];
		if ('startPointId' in round) {
			const [s, e] = [at(round.startPointId), at(round.endPointId)];
			a0 = Math.atan2(s.y - c.y, s.x - c.x);
			sweep = Math.atan2(e.y - c.y, e.x - c.x) - a0;
			if (round.clockwise) sweep = sweep > 0 ? sweep - 2 * Math.PI : sweep;
			else sweep = sweep < 0 ? sweep + 2 * Math.PI : sweep;
		}
		return Array.from({ length: 49 }, (_, i) => {
			const a = a0 + (sweep * i) / 48;
			return new Vec2(c.x + round.radius * Math.cos(a), c.y + round.radius * Math.sin(a));
		});
	}
	const curve = sketch.splines.get(entityId)?.toGeoCurve(sketch);
	if (curve?.type === 'spline') {
		const cubic = ([p0, p1, p2, p3]: BezierSegment, t: number) => {
			const u = 1 - t;
			return new Vec2(
				u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
				u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
			);
		};
		return curve.bezierSegments.flatMap((seg, i) =>
			Array.from({ length: i ? 12 : 13 }, (_, k) => cubic(seg, (i ? k + 1 : k) / 12))
		);
	}
	return [];
}

/** The pieces' sketches solved at the active size, made once per call of `use`. */
function sourceSketches(sketch: SketchDocument) {
	const made = new Map<string, SketchDocument | null>();
	return (pieceId: string): SketchDocument | null => {
		if (pieceId === sketch.activePieceId) return null;
		if (!made.has(pieceId)) made.set(pieceId, withPieceSketch(sketch, pieceId, s => s) ?? null);
		return made.get(pieceId)!;
	};
}

/**
 * Projects an element of a ghost into the edited piece: a copy of it whose defining points are
 * fixed where the source's are, held by a projected link. One undo step. Null when the element
 * cannot be projected.
 */
export function projectFromGhost(
	sketch: SketchDocument,
	ghostId: string,
	entityId: string,
	construction = false,
	source?: SketchDocument
): ProjectionConstraint | null {
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	const ghost = active?.ghosts?.find(g => g.id === ghostId);
	const piece = ghost && sketch.pieces.find(p => p.id === ghost.pieceId);
	if (!ghost || !piece) return null;
	const from = source ?? sourceSketches(sketch)(piece.id);
	const shape = from && definingPoints(from, entityId);
	if (!from || !shape) return null;
	const place = ghostToPiece(ghost.placement);
	const pos = (id: string) => place(from.points.get(id)!);
	// The source's line type, unless the projection is made in construction mode.
	const lineType = construction ? 'construction' : (lineTypeOf(from, entityId) ?? 'solid');
	const roundType = isRoundCurveLineType(lineType) ? lineType : 'solid';

	sketch.beginTransaction();
	const copies = new Map<string, string>();
	const copyOf = (id: string) => {
		let copy = copies.get(id);
		if (!copy) {
			copy = sketch.addPoint(pos(id), true).id;
			copies.set(id, copy);
		}
		return copy;
	};
	let targetId: string;
	let circle: { id: string; radius: number } | undefined;
	if (shape.kind === 'point') targetId = copyOf(entityId);
	else if (shape.kind === 'line')
		targetId = sketch.addLine(copyOf(shape.pointIds[0]), copyOf(shape.pointIds[1]), lineType).id;
	else if (shape.kind === 'circle') {
		targetId = sketch.addCircle(copyOf(shape.pointIds[0]), shape.radius!, roundType).id;
		circle = { id: targetId, radius: shape.radius! };
	} else if (shape.kind === 'arc') {
		const arc = from.arcs.get(entityId)!;
		const [c, s, e] = shape.pointIds.map(copyOf);
		targetId = sketch.addArc(c, s, e, shape.radius!, arc.clockwise, roundType).id;
	} else {
		const spline = from.splines.get(entityId)!;
		const points = spline.pointIds.map(copyOf);
		const isConstruction = lineType === 'construction';
		if (spline.splineType === 'fit') {
			const handles = (spline.tangentLineIds ?? []).map(id => {
				const handle = from.lines.get(id)!;
				return { h1: pos(handle.p1Id), h2: pos(handle.p2Id) };
			});
			targetId = addFitSpline(sketch, points, undefined, isConstruction, undefined, spline.isClosed, handles).id;
		} else {
			targetId = addControlSpline(sketch, points, isConstruction, undefined, spline.isClosed, spline.knots).id;
		}
	}
	const held = definingPoints(sketch, targetId)!.pointIds;
	for (const id of held) {
		const p = sketch.points.get(id);
		if (p) p.fixed = true;
	}
	const link = new ProjectionConstraint(
		sketch.nextId('c_proj'),
		targetId,
		held,
		sourceOf(piece, ghost, entityId, shape.kind),
		circle
	);
	link.lineType = lineTypeOf(sketch, targetId);
	// Construction mode is the user's choice for this piece: the line type no longer follows.
	if (construction && link.lineType) link.ownLineType = true;
	sketch.constraints.set(link.id, link);
	sketch.rebuildParamManager();
	sketch.solve();
	sketch.commitTransaction();
	return link;
}

function sourceOf(
	piece: { id: string; name: string },
	ghost: { id: string; placement: Placement },
	entityId: string,
	kind: ProjectableKind
): ProjectionSource {
	return {
		pieceId: piece.id,
		entityId,
		ghostId: ghost.id,
		placement: { ...ghost.placement },
		pieceName: piece.name,
		entityLabel: `${KIND_LABEL[kind]} ${entityId}`,
	};
}

/**
 * Brings every projection of the edited piece up to date with its source and ghost; a link whose
 * source is gone is unlinked and keeps its shape. Not an edit: no undo step. True when anything
 * changed (the sketch was solved again).
 */
export function refreshProjections(sketch: SketchDocument): boolean {
	const links = [...sketch.constraints.values()].filter(
		(c): c is ProjectionConstraint => c instanceof ProjectionConstraint
	);
	if (!links.length) return false;
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	const sourceOfPiece = sourceSketches(sketch);
	let changed = false;
	let refixed = false;
	for (const link of links) {
		const ghost = active?.ghosts?.find(g => g.id === link.source.ghostId && g.pieceId === link.source.pieceId);
		if (ghost) link.source.placement = { ...ghost.placement };
		const piece = sketch.pieces.find(p => p.id === link.source.pieceId);
		const from = piece ? sourceOfPiece(piece.id) : null;
		const shape = from ? definingPoints(from, link.source.entityId) : null;
		const unlinked = !shape || shape.pointIds.length !== link.pointIds.length;
		if (unlinked !== !!link.unlinked) changed = true;
		link.unlinked = unlinked || undefined;
		if (piece) link.source.pieceName = piece.name;
		link.name = link.displayName;
		for (const id of link.pointIds) {
			const p = sketch.points.get(id);
			if (p && !p.fixed) {
				p.fixed = true;
				refixed = true;
			}
		}
		// A line type changed in this piece since the link last gave one is the piece's own.
		const current = lineTypeOf(sketch, link.targetId);
		if (!link.ownLineType && link.lineType !== undefined && current !== undefined && current !== link.lineType)
			link.ownLineType = true;
		if (!shape || !from || unlinked) continue;
		if (!link.ownLineType && current !== undefined) {
			const wanted = lineTypeOf(from, link.source.entityId);
			if (wanted !== undefined && wanted !== current) {
				applyLineType(sketch, link.targetId, wanted);
				changed = true;
			}
			link.lineType = lineTypeOf(sketch, link.targetId);
		}
		const place = ghostToPiece(link.source.placement);
		shape.pointIds.forEach((id, i) => {
			const q = place(from.points.get(id)!);
			const p = sketch.points.get(link.pointIds[i]);
			if (p && (Math.abs(p.x - q.x) > 1e-9 || Math.abs(p.y - q.y) > 1e-9)) {
				p.x = q.x;
				p.y = q.y;
				changed = true;
			}
		});
		if (link.circleId && shape.radius !== undefined && Math.abs(link.targetRadius! - shape.radius) > 1e-9) {
			link.targetRadius = shape.radius;
			changed = true;
		}
	}
	if (refixed) sketch.rebuildParamManager();
	if (changed || refixed) sketch.solve();
	return changed || refixed;
}

/**
 * The other pieces that project elements this edit would remove from the edited piece, with how
 * many each: the elements themselves, or ones defined by removed points. All its elements when
 * `wholePiece`.
 */
export function projectionsCutBy(
	sketch: SketchDocument,
	removed: Iterable<string>,
	wholePiece = false
): { pieceName: string; count: number }[] {
	const ids = new Set(removed);
	// A removed element takes its own points with it (a curve's fit and handle points).
	const points = new Set(ids);
	for (const id of ids) for (const point of definingPoints(sketch, id)?.pointIds ?? []) points.add(point);
	const out: { pieceName: string; count: number }[] = [];
	for (const piece of sketch.pieces) {
		if (piece.id === sketch.activePieceId || !piece.snapshot) continue;
		const count = piece.snapshot.constraints.filter(c => {
			if (c.type !== 'projected') return false;
			const { source } = c;
			if (source.pieceId !== sketch.activePieceId) return false;
			if (wholePiece || ids.has(source.entityId)) return true;
			const shape = definingPoints(sketch, source.entityId);
			if (shape?.kind === 'point') return points.has(source.entityId);
			return !!shape?.pointIds.some(id => ids.has(id));
		}).length;
		if (count) out.push({ pieceName: piece.name, count });
	}
	return out;
}

/** The pieces that project anything from a piece, with how many links each (for deleting it). */
export function projectionsOfPiece(sketch: SketchDocument, pieceId: string): { pieceName: string; count: number }[] {
	const out: { pieceName: string; count: number }[] = [];
	for (const piece of sketch.pieces) {
		if (piece.id === pieceId) continue;
		const constraints =
			piece.id === sketch.activePieceId ? [...sketch.constraints.values()] : (piece.snapshot?.constraints ?? []);
		const count = constraints.filter(
			c => c.type === 'projected' && (c as unknown as { source: ProjectionSource }).source.pieceId === pieceId
		).length;
		if (count) out.push({ pieceName: piece.name, count });
	}
	return out;
}

/** The warning for an edit that removes projected elements; null when none are. */
export function projectionWarning(cut: { pieceName: string; count: number }[]): string | null {
	if (!cut.length) return null;
	const total = cut.reduce((n, c) => n + c.count, 0);
	const names = cut.map(c => c.pieceName).join(', ');
	return `${names} ${cut.length > 1 ? 'project' : 'projects'} ${total === 1 ? 'an element' : `${total} elements`} from this. Go ahead anyway? ${total === 1 ? 'It keeps its' : 'They keep their'} current shape, unlinked.`;
}
