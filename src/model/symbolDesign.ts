import {
	dimensionShortParts,
	editableGraphic,
	isLineType,
	normalizePath,
	partPoints,
	segsToD,
	textCorners,
	type CustomizableSymbolType,
	type CustomSymbolGraphic,
	type CustomSymbolPath,
	type CustomSymbolText,
} from './customSymbols';
import type { SketchSnapshot } from './history';
import { SketchDocument } from './sketch';
import {
	ANCHOR_BUTTON,
	ANCHOR_END,
	ANCHOR_LINE,
	readSymbolDesign,
	type SymbolDesign,
	type SymbolDesignText,
} from './symbolDesignFormat';
import { addLineSymbol, addPointSymbol, symbolGraphic, type ButtonStyle } from './symbols';
import { SketchCircle, SketchLine, SketchPoint, type ISketchPrimitive } from './types';
import { getDisplaySettings, setCurrentDisplaySettings } from './units';
import type { GeoCurve } from '../math/intersection';
import { Vec2 } from '../math/vector';
import type { SolverResult } from '../solver/types';

/**
 * A symbol graphic's drawing as a sketch (SYM-14): points, lines, circles, arcs and curves with
 * constraints and dimensions, solved by the app's own solver, around the symbol type's fixed anchors.
 * The sketch is in mm with y up and the anchor at the origin; graphics are y down.
 */

export { ANCHOR_BUTTON, ANCHOR_END, ANCHOR_LINE, readSymbolDesign };
export type { SymbolDesign, SymbolDesignText };

type Pt = [number, number];

/** The anchors' spacing a line symbol is drawn at, and a button's reference radius (mm). */
export const DEFAULT_LINE_LENGTH = 40;
export const DEFAULT_BUTTON_RADIUS = 7.5;
/** A line symbol's label prints this high (mm), as the built-in labels do (SYM-2). */
export const LABEL_SIZE = 4;
/** How much longer (line symbols) or how many times bigger (buttons) the second solve is drawn. */
const STRETCH_BY = 100;
const SCALE_BY = 2;
const EPS = 1e-6;

/** Whether a type's graphic changes size on the pattern: line symbols stretch, buttons scale. */
export const resizes = (type: CustomizableSymbolType) => isLineType(type) || type === 'button';
const defaultSize = (type: CustomizableSymbolType) => (type === 'button' ? DEFAULT_BUTTON_RADIUS : DEFAULT_LINE_LENGTH);

/** Runs `make` keeping the app's display settings, which a new SketchDocument sets to the defaults. */
export function headless<T>(make: () => T): T {
	const settings = getDisplaySettings();
	try {
		return make();
	} finally {
		setCurrentDisplaySettings(settings);
	}
}

export const emptyDesign = (type: CustomizableSymbolType): SymbolDesign => ({
	...(resizes(type) && { size: defaultSize(type) }),
	points: [],
	lines: [],
	circles: [],
	arcs: [],
	splines: [],
	constraints: [],
});

function designSnapshot(design: SymbolDesign): SketchSnapshot {
	return {
		points: structuredClone(design.points),
		lines: structuredClone(design.lines),
		circles: structuredClone(design.circles),
		arcs: structuredClone(design.arcs),
		ellipses: structuredClone(design.ellipses ?? []),
		ellipticalArcs: structuredClone(design.ellipticalArcs ?? []),
		splines: structuredClone(design.splines),
		texts: [],
		constraints: structuredClone(design.constraints),
		idCounter: design.points.length + design.lines.length + design.constraints.length,
	};
}

/**
 * The sketch the symbol editor draws in: a SketchDocument with the symbol type's anchors as fixed
 * references (they resolve by id and hold still, but are never part of the drawing), and the parts a
 * symbol has besides geometry: texts on points, filled shapes, outlines left off, a label's place.
 */
export class SymbolSketch extends SketchDocument {
	symbolType: CustomizableSymbolType;
	/** Line symbols: the anchors' spacing; buttons: the reference circle's radius (mm). */
	size: number;
	symbolTexts: SymbolDesignText[] = [];
	fill = new Set<string>();
	bare = new Set<string>();
	label?: { pointId: string; angle: number; text?: string };
	private anchors: ISketchPrimitive[] = [];

	constructor(type: CustomizableSymbolType, design: SymbolDesign = emptyDesign(type)) {
		super();
		this.symbolType = type;
		this.size = defaultSize(type);
		this.load(type, design);
	}

	/** The type's fixed geometry besides the origin and axes: a line symbol's end and line, a button's circle. */
	get anchorPrimitives(): readonly ISketchPrimitive[] {
		return this.anchors;
	}

	/** Fixed points to draw and snap to, besides the origin. */
	get anchorPoints(): SketchPoint[] {
		return this.anchors.filter((p): p is SketchPoint => p instanceof SketchPoint);
	}

	/** Fixed curves to snap to: the anchors' line or circle, and a point symbol's edge and normal. */
	snapCurves(): GeoCurve[] {
		const far = 1000;
		const axes: GeoCurve[] = isLineType(this.symbolType)
			? []
			: [
					{ type: 'segment', id: 'axis_x', p1: new Vec2(-far, 0), p2: new Vec2(far, 0), isConstruction: true },
					{ type: 'segment', id: 'axis_y', p1: new Vec2(0, -far), p2: new Vec2(0, far), isConstruction: true },
				];
		const own = this.anchors.flatMap(p => (p instanceof SketchPoint ? [] : [p.toGeoCurve(this)]));
		return [...own.filter((c): c is GeoCurve => !!c), ...axes];
	}

	private setAnchors(): void {
		const anchors: ISketchPrimitive[] = [];
		if (isLineType(this.symbolType)) {
			anchors.push(
				new SketchPoint({ id: ANCHOR_END, x: this.size, y: 0, fixed: true }),
				new SketchLine({ id: ANCHOR_LINE, p1Id: 'origin', p2Id: ANCHOR_END, lineType: 'construction' })
			);
		} else if (this.symbolType === 'button') {
			anchors.push(
				new SketchCircle({ id: ANCHOR_BUTTON, centerId: 'origin', radius: this.size, lineType: 'construction' })
			);
		}
		this.anchors = anchors;
		this.setFixedReferences(anchors);
	}

	/** Starts editing a design of a type. */
	load(type: CustomizableSymbolType, design: SymbolDesign): void {
		this.symbolType = type;
		this.size = resizes(type) ? (design.size ?? defaultSize(type)) : defaultSize(type);
		this.setAnchors();
		// The old drawing's texts and styles go first, so nothing sees them with the new geometry.
		this.symbolTexts = [];
		this.fill = new Set();
		this.bare = new Set();
		this.label = undefined;
		this.restoreSnapshot(designSnapshot(design));
		this.symbolTexts = structuredClone(design.texts ?? []);
		this.fill = new Set(design.fill ?? []);
		this.bare = new Set(design.bare ?? []);
		this.label = design.label && { ...design.label };
		this.clearHistory();
	}

	/** Drops texts, a label and styles whose geometry is gone. */
	prune(): void {
		this.symbolTexts = this.symbolTexts.filter(t => this.points.has(t.pointId));
		if (this.label && !this.points.has(this.label.pointId)) this.label = undefined;
		const curve = (id: string) =>
			this.lines.has(id) ||
			this.circles.has(id) ||
			this.arcs.has(id) ||
			this.splines.has(id) ||
			this.ellipses.has(id) ||
			this.ellipticalArcs.has(id);
		for (const set of [this.fill, this.bare]) for (const id of set) if (!curve(id)) set.delete(id);
	}

	/** The design as saved. */
	toDesign(): SymbolDesign {
		this.prune();
		const snap = this.takeSnapshot();
		return {
			...(resizes(this.symbolType) && { size: this.size }),
			points: snap.points,
			lines: snap.lines,
			circles: snap.circles,
			arcs: snap.arcs,
			splines: snap.splines ?? [],
			...(snap.ellipses.length && { ellipses: snap.ellipses }),
			...(snap.ellipticalArcs.length && { ellipticalArcs: snap.ellipticalArcs }),
			// A drag's own pull on a point is not part of the drawing.
			constraints: snap.constraints.filter(c => c.type !== 'drag_point'),
			...(this.symbolTexts.length && { texts: structuredClone(this.symbolTexts) }),
			...(this.fill.size && { fill: [...this.fill] }),
			...(this.bare.size && { bare: [...this.bare] }),
			...(this.label && { label: { ...this.label } }),
		};
	}

	/** A text id not in use. */
	nextTextId(): string {
		let n = this.symbolTexts.length + 1;
		while (this.symbolTexts.some(t => t.id === `symtext-${n}`)) n++;
		return `symtext-${n}`;
	}

	/**
	 * Draws the symbol at another size, as the pattern would: a line symbol's end anchor moves along
	 * the line to `next` mm from its start, or a button's circle grows to radius `next`. The drawing
	 * first stretches with it (along the line, or about the button's center), then the solver puts
	 * back what the dimensions and constraints hold: dimensioned parts keep their size, parts
	 * attached to the anchors follow them, and the rest stays stretched.
	 */
	resize(next: number): SolverResult | null {
		if (!resizes(this.symbolType) || !(next > 0) || !Number.isFinite(next)) return null;
		const f = next / this.size;
		const line = isLineType(this.symbolType);
		for (const p of this.points.values()) {
			if (this.isPointFixed(p.id)) continue;
			p.x *= f;
			if (!line) p.y *= f;
		}
		if (!line) {
			for (const c of this.circles.values()) c.radius *= f;
			for (const a of this.arcs.values()) a.radius *= f;
		}
		this.size = next;
		this.setAnchors();
		return this.solve();
	}

	/**
	 * Scales the whole drawing about the anchor, dimensions and texts with it (to bring an imported
	 * SVG to its printed size). A line symbol's anchors move apart with it.
	 */
	scaleDrawing(f: number): void {
		if (!(f > 0) || !Number.isFinite(f) || Math.abs(f - 1) < 1e-12) return;
		for (const p of this.points.values()) {
			p.x *= f;
			p.y *= f;
		}
		for (const c of this.circles.values()) c.radius *= f;
		for (const a of this.arcs.values()) a.radius *= f;
		for (const c of this.constraints.values()) {
			const dim = c as unknown as {
				targetDistance?: number;
				targetRadius?: number;
				targetX?: number;
				targetY?: number;
				distance1?: number;
				distance2?: number;
				distance1Expression?: string;
				distance2Expression?: string;
			};
			if (typeof dim.targetDistance === 'number') dim.targetDistance *= f;
			if (typeof dim.targetRadius === 'number') dim.targetRadius *= f;
			// A rectangular pattern's spacings scale with the drawing too.
			for (const key of ['distance1', 'distance2'] as const) {
				if (typeof dim[key] !== 'number') continue;
				dim[key] = (dim[key] as number) * f;
				delete dim[`${key}Expression`];
			}
			if (typeof dim.targetX === 'number' && typeof dim.targetY === 'number') {
				dim.targetX *= f;
				dim.targetY *= f;
			}
			if (c.isDimensional && c.type !== 'angle') {
				c.expression = undefined;
				if (typeof c.value === 'number') c.value *= f;
			}
		}
		for (const t of this.symbolTexts) t.size *= f;
		if (isLineType(this.symbolType)) {
			this.size *= f;
			this.setAnchors();
		}
		this.rebuildParamManager();
		this.solve();
		this.notify();
	}
}

// --- Drawing a design as a graphic ---

type Seg = ReturnType<typeof normalizePath>[number];

/** One curve of a drawn path, in the direction it is drawn. */
type Piece =
	| { kind: 'line'; id: string; from: string; to: string }
	| { kind: 'arc'; id: string; reversed: boolean; n: number }
	| { kind: 'circle'; id: string; reversed: boolean }
	| { kind: 'ellipse'; id: string; reversed: boolean }
	| { kind: 'elliptical_arc'; id: string; reversed: boolean; n: number }
	| { kind: 'spline'; id: string; reversed: boolean };

interface Chain {
	pieces: Piece[];
	closed: boolean;
}

/** A drawing of the design, independent of where its points are, so it can be drawn at two sizes. */
interface Plan {
	fills: Chain[][];
	strokes: Array<{ chain: Chain; dash?: string }>;
}

/** Dash and gap lengths in mm for the dashed line types. */
const DASHES: Record<string, string> = {
	stitch: '1.5 1',
	hidden: '1.5 1',
	fold: '3 1 0.6 1',
	centerline: '3 1 0.6 1',
	phantom: '3 1 0.6 1 0.6 1',
	cutting_plane: '3 1 0.6 1',
};

const at = (sketch: SketchDocument, id: string): Pt => {
	const p = sketch.points.get(id);
	return p ? [p.x, p.y] : [0, 0];
};

function pieceEnds(sketch: SketchDocument, piece: Piece): [string, string] | null {
	if (piece.kind === 'line') return [piece.from, piece.to];
	if (piece.kind === 'arc') {
		const arc = sketch.arcs.get(piece.id)!;
		return piece.reversed ? [arc.endPointId, arc.startPointId] : [arc.startPointId, arc.endPointId];
	}
	if (piece.kind === 'elliptical_arc') {
		const arc = sketch.ellipticalArcs.get(piece.id)!;
		return piece.reversed ? [arc.endPointId, arc.startPointId] : [arc.startPointId, arc.endPointId];
	}
	if (piece.kind === 'spline') {
		const s = sketch.splines.get(piece.id)!;
		if (s.isClosed) return null;
		const [a, b] = [s.pointIds[0], s.pointIds.at(-1)!];
		return piece.reversed ? [b, a] : [a, b];
	}
	return null;
}

const reverse = (piece: Piece): Piece =>
	piece.kind === 'line' ? { ...piece, from: piece.to, to: piece.from } : { ...piece, reversed: !piece.reversed };

/** Cubic segments of an arc around `c` from angle a0 sweeping by `sweep`, in n pieces. */
function arcCubics(c: Pt, r: number, a0: number, sweep: number, n: number): Seg[] {
	const step = sweep / n;
	const k = (4 / 3) * Math.tan(step / 4);
	const segs: Seg[] = [];
	for (let i = 0; i < n; i++) {
		const [t0, t1] = [a0 + i * step, a0 + (i + 1) * step];
		const p0: Pt = [c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)];
		const p1: Pt = [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)];
		segs.push([
			'C',
			p0[0] - k * r * Math.sin(t0),
			p0[1] + k * r * Math.cos(t0),
			p1[0] + k * r * Math.sin(t1),
			p1[1] - k * r * Math.cos(t1),
			p1[0],
			p1[1],
		]);
	}
	return segs;
}

/** An arc's start angle and signed sweep, y up: counterclockwise unless it runs clockwise. */
function arcSweep(sketch: SketchDocument, id: string): { c: Pt; r: number; a0: number; sweep: number } {
	const arc = sketch.arcs.get(id)!;
	const c = at(sketch, arc.centerId);
	const [s, e] = [at(sketch, arc.startPointId), at(sketch, arc.endPointId)];
	const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
	const a1 = Math.atan2(e[1] - c[1], e[0] - c[0]);
	const turn = (v: number) => {
		const m = v % (2 * Math.PI);
		return m <= 1e-12 ? m + 2 * Math.PI : m;
	};
	const sweep = arc.clockwise ? -turn(a0 - a1) : turn(a1 - a0);
	return { c, r: Math.hypot(s[0] - c[0], s[1] - c[1]) || arc.radius, a0, sweep };
}

/**
 * An ellipse as c + a·cos t + b·sin t (a to its major axis point, b to its minor one), and the
 * parameters of an elliptical arc's ends, its sweep running the way the arc does (y up:
 * counterclockwise unless it runs clockwise).
 */
function ellipseOf(sketch: SketchDocument, id: string) {
	const e = sketch.ellipses.get(id) ?? sketch.ellipticalArcs.get(id)!;
	const c = at(sketch, e.centerId);
	const m = at(sketch, e.majorAxisPointId);
	const n = at(sketch, e.minorAxisPointId);
	const a: Pt = [m[0] - c[0], m[1] - c[1]];
	const b: Pt = [n[0] - c[0], n[1] - c[1]];
	const point = (t: number): Pt => [
		c[0] + a[0] * Math.cos(t) + b[0] * Math.sin(t),
		c[1] + a[1] * Math.cos(t) + b[1] * Math.sin(t),
	];
	const tangent = (t: number): Pt => [
		-a[0] * Math.sin(t) + b[0] * Math.cos(t),
		-a[1] * Math.sin(t) + b[1] * Math.cos(t),
	];
	const param = (p: Pt) => {
		const [dx, dy] = [p[0] - c[0], p[1] - c[1]];
		const det = a[0] * b[1] - a[1] * b[0] || 1e-12;
		return Math.atan2((a[0] * dy - a[1] * dx) / det, (dx * b[1] - dy * b[0]) / det);
	};
	let t0 = 0;
	let sweep = 2 * Math.PI;
	if ('startPointId' in e) {
		t0 = param(at(sketch, e.startPointId));
		const t1 = param(at(sketch, e.endPointId));
		// Turning from a to b is counterclockwise when b is left of a.
		const forward = a[0] * b[1] - a[1] * b[0] >= 0 !== !!e.clockwise;
		const turn = (v: number) => {
			const r = v % (2 * Math.PI);
			return r <= 1e-12 ? r + 2 * Math.PI : r;
		};
		sweep = forward ? turn(t1 - t0) : -turn(t0 - t1);
	}
	return { point, tangent, t0, sweep };
}

/** Cubic segments of an ellipse from parameter t0 sweeping by `sweep`, in n pieces. */
function ellipseCubics(e: ReturnType<typeof ellipseOf>, t0: number, sweep: number, n: number): Seg[] {
	const step = sweep / n;
	const k = (4 / 3) * Math.tan(step / 4);
	const segs: Seg[] = [];
	for (let i = 0; i < n; i++) {
		const [ta, tb] = [t0 + i * step, t0 + (i + 1) * step];
		const [pa, pb, da, db] = [e.point(ta), e.point(tb), e.tangent(ta), e.tangent(tb)];
		segs.push(['C', pa[0] + k * da[0], pa[1] + k * da[1], pb[0] - k * db[0], pb[1] - k * db[1], pb[0], pb[1]]);
	}
	return segs;
}

/** A piece's segments from its start, y up. */
function pieceSegs(sketch: SketchDocument, piece: Piece): { start: Pt; segs: Seg[] } {
	if (piece.kind === 'line') return { start: at(sketch, piece.from), segs: [['L', ...at(sketch, piece.to)]] };
	if (piece.kind === 'circle') {
		const circle = sketch.circles.get(piece.id)!;
		const c = at(sketch, circle.centerId);
		const turn = piece.reversed ? -2 * Math.PI : 2 * Math.PI;
		return { start: [c[0] + circle.radius, c[1]], segs: arcCubics(c, circle.radius, 0, turn, 4) };
	}
	if (piece.kind === 'arc') {
		const { c, r, a0, sweep } = arcSweep(sketch, piece.id);
		const [from, by] = piece.reversed ? [a0 + sweep, -sweep] : [a0, sweep];
		return { start: [c[0] + r * Math.cos(from), c[1] + r * Math.sin(from)], segs: arcCubics(c, r, from, by, piece.n) };
	}
	if (piece.kind === 'ellipse' || piece.kind === 'elliptical_arc') {
		const e = ellipseOf(sketch, piece.id);
		const [from, by] = piece.reversed ? [e.t0 + e.sweep, -e.sweep] : [e.t0, e.sweep];
		return { start: e.point(from), segs: ellipseCubics(e, from, by, piece.kind === 'ellipse' ? 4 : piece.n) };
	}
	const curve = sketch.splines.get(piece.id)!.toGeoCurve(sketch);
	const beziers = curve?.bezierSegments ?? [];
	const list = piece.reversed ? [...beziers].reverse().map(b => [b[3], b[2], b[1], b[0]] as const) : beziers;
	const first = list[0]?.[0];
	return {
		start: first ? [first.x, first.y] : [0, 0],
		segs: list.map(([, c1, c2, p]) => ['C', c1.x, c1.y, c2.x, c2.y, p.x, p.y] as Seg),
	};
}

/** A chain's path, y down. A closed chain ending in a straight line closes with Z. */
function chainSegs(sketch: SketchDocument, chain: Chain): Seg[] {
	const out: Seg[] = [];
	chain.pieces.forEach((piece, i) => {
		const { start, segs } = pieceSegs(sketch, piece);
		if (i === 0) out.push(['M', start[0], start[1]]);
		const last = i === chain.pieces.length - 1;
		if (last && chain.closed && piece.kind === 'line' && chain.pieces.length > 1) return;
		out.push(...segs);
	});
	if (chain.closed) out.push(['Z']);
	return out.map(s => {
		if (s[0] === 'Z') return s;
		const v = [...s] as unknown as [string, ...number[]];
		for (let i = 2; i < v.length; i += 2) v[i] = -(v[i] as number);
		return v as unknown as Seg;
	});
}

/** The printed curves of a design, chained end to end. */
function planDrawing(sketch: SymbolSketch): Plan {
	const printedLine = (l: SketchLine) => l.lineType !== 'construction' && l.lineType !== 'spline_handle';
	const pieces = new Map<string, { piece: Piece; dash?: string }>();
	for (const l of sketch.lines.values()) {
		if (!printedLine(l) || l.p1Id === l.p2Id) continue;
		pieces.set(l.id, {
			piece: { kind: 'line', id: l.id, from: l.p1Id, to: l.p2Id },
			...(DASHES[l.lineType] && { dash: DASHES[l.lineType] }),
		});
	}
	for (const c of sketch.circles.values()) {
		if (c.lineType === 'construction') continue;
		pieces.set(c.id, {
			piece: { kind: 'circle', id: c.id, reversed: false },
			...(DASHES[c.lineType] && { dash: DASHES[c.lineType] }),
		});
	}
	for (const a of sketch.arcs.values()) {
		if (a.lineType === 'construction') continue;
		const n = Math.max(1, Math.ceil(Math.abs(arcSweep(sketch, a.id).sweep) / (Math.PI / 2) - 1e-9));
		pieces.set(a.id, {
			piece: { kind: 'arc', id: a.id, reversed: false, n },
			...(DASHES[a.lineType] && { dash: DASHES[a.lineType] }),
		});
	}
	for (const s of sketch.splines.values()) {
		if (!s.isConstruction) pieces.set(s.id, { piece: { kind: 'spline', id: s.id, reversed: false } });
	}
	for (const e of sketch.ellipses.values()) {
		if (!e.isConstruction) pieces.set(e.id, { piece: { kind: 'ellipse', id: e.id, reversed: false } });
	}
	for (const e of sketch.ellipticalArcs.values()) {
		if (e.isConstruction) continue;
		const n = Math.max(1, Math.ceil(Math.abs(ellipseOf(sketch, e.id).sweep) / (Math.PI / 2) - 1e-9));
		pieces.set(e.id, { piece: { kind: 'elliptical_arc', id: e.id, reversed: false, n } });
	}

	// Ends meet where their points are one point, or sit on each other (a coincident constraint).
	const nodeOf = new Map<string, number>();
	const nodes: Pt[] = [];
	const node = (id: string) => {
		let n = nodeOf.get(id);
		if (n !== undefined) return n;
		const p = at(sketch, id);
		n = nodes.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < EPS);
		if (n < 0) n = nodes.push(p) - 1;
		nodeOf.set(id, n);
		return n;
	};

	const chainUp = (list: Piece[]): Chain[] => {
		const chains: Chain[] = [];
		const left = [...list];
		const ends = (p: Piece) => {
			const e = pieceEnds(sketch, p);
			return e && ([node(e[0]), node(e[1])] as const);
		};
		const degree = (n: number) =>
			left.reduce((sum, p) => {
				const e = ends(p);
				return sum + (e ? Number(e[0] === n) + Number(e[1] === n) : 0);
			}, 0);
		while (left.length) {
			// Start where a chain ends, so an open chain is drawn whole.
			let index = left.findIndex(p => {
				const e = ends(p);
				return e && (degree(e[0]) !== 2 || degree(e[1]) !== 2);
			});
			if (index < 0) index = 0;
			let piece = left.splice(index, 1)[0];
			const e = ends(piece);
			if (!e) {
				chains.push({ pieces: [piece], closed: true });
				continue;
			}
			// Begin at the chain's free end.
			if (degree(e[0]) > 0 && degree(e[1]) === 0) piece = reverse(piece);
			const start = ends(piece)![0];
			let end = ends(piece)![1];
			const chain: Chain = { pieces: [piece], closed: false };
			while (end !== start) {
				const next = left.findIndex(p => {
					const pe = ends(p);
					return pe && (pe[0] === end || pe[1] === end);
				});
				if (next < 0) break;
				let p = left.splice(next, 1)[0];
				if (ends(p)![0] !== end) p = reverse(p);
				chain.pieces.push(p);
				end = ends(p)![1];
			}
			chain.closed = end === start;
			chains.push(chain);
		}
		return chains;
	};

	// A filled part fills the closed shape it bounds: the smallest loop of printed parts through
	// it, so a shape fills from any one of its sides (an arrowhead's straight back, with curved
	// sides), with the sides drawn as they are. A part on no loop fills nothing.
	const ends = (p: Piece) => {
		const e = pieceEnds(sketch, p);
		return e && ([node(e[0]), node(e[1])] as const);
	};
	const links = new Map<number, Array<{ id: string; to: number }>>();
	for (const [id, { piece }] of pieces) {
		const e = ends(piece);
		if (!e || e[0] === e[1]) continue;
		for (const [a, b] of [e, [e[1], e[0]] as const]) links.set(a, [...(links.get(a) ?? []), { id, to: b }]);
	}
	/** The fewest parts from one node to another, leaving out one part. */
	const path = (from: number, to: number, without: string): string[] | null => {
		const via = new Map<number, { from: number; id: string } | null>([[from, null]]);
		const queue = [from];
		while (queue.length) {
			const n = queue.shift()!;
			if (n === to) {
				const ids: string[] = [];
				for (let step = via.get(n); step; step = via.get(step.from)) ids.push(step.id);
				return ids;
			}
			for (const link of links.get(n) ?? [])
				if (link.id !== without && !via.has(link.to)) {
					via.set(link.to, { from: n, id: link.id });
					queue.push(link.to);
				}
		}
		return null;
	};
	const filledLoops = new Map<string, Piece[]>();
	for (const [id, { piece }] of pieces) {
		if (!sketch.fill.has(id)) continue;
		const e = ends(piece);
		const ids =
			!e || e[0] === e[1]
				? [id]
				: (() => {
						const rest = path(e[1], e[0], id);
						return rest && [id, ...rest];
					})();
		if (!ids) continue;
		const key = [...ids].sort().join(' ');
		if (!filledLoops.has(key))
			filledLoops.set(
				key,
				ids.map(i => pieces.get(i)!.piece)
			);
	}
	const loops = [...filledLoops.values()]
		.flatMap(chainUp)
		.filter(chain => chain.closed)
		.map(chain => {
			const segs = chainSegs(sketch, chain);
			const points = segs.flatMap(s => {
				const out: Pt[] = [];
				for (let i = 1; i + 1 < s.length; i += 2) out.push([s[i] as number, s[i + 1] as number]);
				return out;
			});
			const xs = points.map(p => p[0]);
			const ys = points.map(p => p[1]);
			let area = 0;
			for (let i = 0; i < points.length; i++) {
				const [a, b] = [points[i], points[(i + 1) % points.length]];
				area += a[0] * b[1] - b[0] * a[1];
			}
			return { chain, area, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
		});
	// Inside another loop's bounds; of two with the same bounds, the later is inside the earlier.
	const inside = (i: number, j: number) => {
		const [a, b] = [loops[i].box, loops[j].box];
		if (i === j || !(a[0] >= b[0] - EPS && a[1] >= b[1] - EPS && a[2] <= b[2] + EPS && a[3] <= b[3] + EPS))
			return false;
		const same =
			Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) + Math.abs(a[3] - b[3]) < 4 * EPS;
		return !same || i > j;
	};
	const indices = loops.map((_, i) => i);
	const outer = indices.filter(i => !indices.some(j => inside(i, j)));
	const fills = outer.map(oi => {
		const o = loops[oi];
		const holeIndices = indices.filter(i => inside(i, oi));
		const holes = holeIndices.map(i => loops[i]);
		for (const hi of holeIndices) {
			const h = loops[hi];
			const depth = indices.filter(j => inside(hi, j)).length;
			if (depth % 2 === 1 ? Math.sign(h.area) === Math.sign(o.area) : Math.sign(h.area) !== Math.sign(o.area)) {
				h.chain.pieces = h.chain.pieces.map(reverse).reverse();
			}
		}
		return [o.chain, ...holes.map(h => h.chain)];
	});
	// A loop inside two outer ones (overlapping shapes) is drawn with the first.
	const used = new Set<Chain>();
	for (const group of fills) {
		for (let i = group.length - 1; i > 0; i--) {
			if (used.has(group[i])) group.splice(i, 1);
			else used.add(group[i]);
		}
	}

	// Outlines, chained by dash.
	const strokes: Plan['strokes'] = [];
	const byDash = new Map<string, Piece[]>();
	for (const [id, { piece, dash }] of pieces) {
		if (sketch.bare.has(id)) continue;
		const key = dash ?? '';
		byDash.set(key, [...(byDash.get(key) ?? []), piece]);
	}
	for (const [dash, list] of byDash) {
		for (const chain of chainUp(list)) strokes.push({ chain, ...(dash && { dash }) });
	}
	return { fills, strokes };
}

/** The design's filled shapes as they print, one path each (mm, y down), for the editor to show. */
export function fillPaths(sketch: SymbolSketch): Seg[][] {
	return planDrawing(sketch).fills.map(group => group.flatMap(chain => chainSegs(sketch, chain)));
}

const segNumbers = (segs: Seg[]) => segs.flatMap(s => s.slice(1) as number[]);
const r6 = (v: number) => String(Number(v.toFixed(6)));

/** What compiling a design gives: the graphic to save, or why there is none; a warning when it may not resize well. */
export interface CompiledDesign {
	graphic: CustomSymbolGraphic | null;
	error?: string;
	warning?: string;
}

/**
 * The graphic of a design (SYM-14): its printed curves as paths (construction geometry left out),
 * texts and label, with the design kept to edit again. A line symbol or a button is solved a
 * second time at another size (see resize), and each coordinate keeps the rate it moved at, so on
 * the pattern it is drawn at any size without solving.
 */
export function compileDesign(sketch: SymbolSketch, id: string, name: string): CompiledDesign {
	const type = sketch.symbolType;
	const design = sketch.toDesign();
	const plan = planDrawing(sketch);
	if (!plan.fills.length && !plan.strokes.length) {
		return { graphic: null, error: 'Draw at least one line or shape that prints (not a construction line) first.' };
	}
	const draw = (s: SymbolSketch) => ({
		fills: plan.fills.map(group => group.flatMap(chain => chainSegs(s, chain))),
		strokes: plan.strokes.map(({ chain }) => chainSegs(s, chain)),
		texts: s.symbolTexts.map(t => at(s, t.pointId)),
		label: s.label && at(s, s.label.pointId),
	});
	const base = draw(sketch);
	let grown: typeof base | null = null;
	let warning: string | undefined;
	let delta = 0;
	if (resizes(type)) {
		const other = headless(() => new SymbolSketch(type, design));
		const next = isLineType(type) ? sketch.size + STRETCH_BY : sketch.size * SCALE_BY;
		delta = next - sketch.size;
		const result = other.resize(next);
		if (!result || result.status === 'OVER_CONSTRAINED' || result.status === 'MAX_ITERATIONS') {
			warning = isLineType(type)
				? 'The drawing could not be solved on a longer line, so it may not stretch as you expect: check its constraints.'
				: 'The drawing could not be solved on a bigger button, so it may not scale as you expect: check its constraints.';
		}
		grown = draw(other);
	}
	const rates = (from: Seg[], to: Seg[] | undefined) => {
		if (!to || !delta) return undefined;
		const [a, b] = [segNumbers(from), segNumbers(to)];
		const r = a.map((v, i) => ((b[i] ?? v) - v) / delta);
		return r.some(v => Math.abs(v) > 1e-9) ? r.map(r6).join(' ') : undefined;
	};
	const rate = (from: Pt | undefined, to: Pt | undefined): Pt | undefined => {
		if (!from || !to || !delta) return undefined;
		const r: Pt = [Number(((to[0] - from[0]) / delta).toFixed(6)), Number((-(to[1] - from[1]) / delta).toFixed(6))];
		return r[0] || r[1] ? r : undefined;
	};
	const paths: CustomSymbolPath[] = [
		...base.fills.map((segs, i) => {
			const r = rates(segs, grown?.fills[i]);
			return { d: segsToD(segs), fill: true, stroke: false, ...(r && { rates: r }) };
		}),
		...base.strokes.map((segs, i) => {
			const r = rates(segs, grown?.strokes[i]);
			const dash = plan.strokes[i].dash;
			return { d: segsToD(segs), fill: false, stroke: true, ...(dash && { dash }), ...(r && { rates: r }) };
		}),
	];
	const texts: CustomSymbolText[] = sketch.symbolTexts.map((t, i) => {
		const [x, y] = base.texts[i];
		const r = rate(base.texts[i], grown?.texts[i]);
		return {
			text: t.text,
			at: [Number(x.toFixed(4)), Number((-y).toFixed(4))],
			size: t.size,
			angle: t.angle,
			...(type === 'button' && !t.scales && { dimensioned: true }),
			...(r && { rate: r }),
		};
	});
	const printed: Pt[] = [...paths.flatMap(partPoints), ...texts.flatMap(t => textCorners(t))];
	const xs = printed.map(p => p[0]);
	const ys = printed.map(p => p[1]);
	const box: CustomSymbolGraphic['box'] = [
		Math.min(...xs),
		Math.min(...ys),
		Math.max(Math.max(...xs) - Math.min(...xs), 1e-6),
		Math.max(Math.max(...ys) - Math.min(...ys), 1e-6),
	];
	const graphic: CustomSymbolGraphic = {
		id,
		name,
		type,
		paths,
		...(texts.length && { texts }),
		box,
		mmPerUnit: 1,
		solved: true,
		design,
	};
	if (isLineType(type)) {
		graphic.start = [0, 0];
		graphic.end = [sketch.size, 0];
		if (sketch.label && base.label) {
			const r = rate(base.label, grown?.label);
			graphic.label = {
				at: [Number(base.label[0].toFixed(4)), Number((-base.label[1]).toFixed(4))],
				angle: sketch.label.angle,
				...(r && { rate: r }),
				...(sketch.label.text && { text: sketch.label.text }),
			};
		}
	} else {
		graphic.anchor = [0, 0];
		graphic.direction = type === 'notch' ? 90 : 0;
		if (type === 'notch') graphic.pieceSide = true;
		if (type === 'button') graphic.radius = sketch.size;
	}
	return { graphic, ...(warning && { warning }) };
}

// --- Designs from graphics saved before the sketch editor, imported SVGs and the built-in symbols ---

/** A closed run of cubic curves that is a circle: its center and radius in graphic units. */
function circleOf(segs: Seg[]): { c: Pt; r: number } | null {
	const curves = segs.filter(s => s[0] === 'C') as Array<['C', number, number, number, number, number, number]>;
	if (segs[0]?.[0] !== 'M' || curves.length < 2 || curves.length + 1 + Number(segs.at(-1)?.[0] === 'Z') !== segs.length)
		return null;
	const ends: Pt[] = [[segs[0][1], segs[0][2]], ...curves.map(s => [s[5], s[6]] as Pt)];
	const first = ends[0];
	const last = ends.at(-1)!;
	if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-6) return null;
	const on = ends.slice(1);
	const c: Pt = [on.reduce((s, p) => s + p[0], 0) / on.length, on.reduce((s, p) => s + p[1], 0) / on.length];
	const r = Math.hypot(first[0] - c[0], first[1] - c[1]);
	if (!(r > 0)) return null;
	let prev = first;
	for (const s of curves) {
		// The curve's middle is on the circle too.
		const mid: Pt = [(prev[0] + 3 * s[1] + 3 * s[3] + s[5]) / 8, (prev[1] + 3 * s[2] + 3 * s[4] + s[6]) / 8];
		for (const p of [mid, [s[5], s[6]] as Pt]) {
			if (Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r) > 2e-3 * r) return null;
		}
		prev = [s[5], s[6]];
	}
	return { c, r };
}

/**
 * The design of a graphic (SYM-14): its own design when it has one, or else its paths turned into
 * geometry. Each straight segment becomes a line, each curve a curve with its handles, a curve
 * drawn as a circle a circle; points in the same place are one point, and those on an anchor are
 * the anchor, or are held on the edge or the symbol's line. Its parts that kept their size
 * (dimensioned, or before that a line symbol's held stretch) get their lengths and radii
 * dimensioned, so they keep it. The drawing is placed the way the editor shows the type: a line
 * symbol from its start to the right, a notch on the piece's side of its edge (an old notch, drawn
 * pointing out of the piece, is turned to point into it), a button and a cut line upright.
 */
export function designFromGraphic(source: CustomSymbolGraphic): SymbolDesign {
	const own = source.design && readSymbolDesign(source.design, source.type);
	if (own) return own;
	const g = editableGraphic(source);
	const type = g.type;
	const k = g.mmPerUnit;
	let toDesign: (p: Pt) => Pt;
	let turnText: (angle: number) => number;
	let size: number | undefined;
	if (isLineType(type)) {
		const s = g.start!;
		const e = g.end!;
		const length = Math.hypot(e[0] - s[0], e[1] - s[1]) || 1;
		const dir: Pt = [(e[0] - s[0]) / length, (e[1] - s[1]) / length];
		toDesign = ([x, y]) => [
			((x - s[0]) * dir[0] + (y - s[1]) * dir[1]) * k,
			-(-(x - s[0]) * dir[1] + (y - s[1]) * dir[0]) * k,
		];
		const axisAngle = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
		turnText = angle => angle - axisAngle;
		size = length * k;
	} else {
		const a = g.anchor!;
		const turn = (type === 'notch' ? 90 : 0) - (g.direction ?? 0);
		const r = (turn * Math.PI) / 180;
		const [c, sn] = [Math.cos(r), Math.sin(r)];
		toDesign = ([x, y]) => {
			const [lx, ly] = [(x - a[0]) * k, (y - a[1]) * k];
			return [c * lx - sn * ly, -(sn * lx + c * ly)];
		};
		turnText = angle => angle + turn;
		if (type === 'button') size = (g.radius ?? DEFAULT_BUTTON_RADIUS / k) * k;
	}

	const sketch = headless(() => new SymbolSketch(type, { ...emptyDesign(type), ...(size && { size }) }));
	const line = isLineType(type);
	const shared = new Map<string, string>();
	const inferable = new Set<string>();
	const key = ([x, y]: Pt) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`;
	const near = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5;
	const pointAt = (p: Pt): string => {
		if (near(p, [0, 0])) return 'origin';
		if (line && near(p, [sketch.size, 0])) return ANCHOR_END;
		const known = shared.get(key(p));
		if (known) return known;
		const id = sketch.addPoint({ x: p[0], y: p[1] }).id;
		shared.set(key(p), id);
		inferable.add(id);
		return id;
	};
	const fresh = (p: Pt) => sketch.addPoint({ x: p[0], y: p[1] }).id;

	sketch.withDeferredSolve(() => {
		for (const part of g.paths) {
			const lineType = part.construction ? 'construction' : 'solid';
			const elements: string[] = [];
			const dims: Array<() => void> = [];
			let subpath: Seg[] = [];
			const flush = () => {
				if (subpath.length < 2) {
					subpath = [];
					return;
				}
				const circle = circleOf(subpath);
				if (circle) {
					const center = toDesign(circle.c);
					const id = sketch.addCircle(pointAt(center), circle.r * k, lineType).id;
					elements.push(id);
					dims.push(() => sketch.addRadiusConstraint(id, circle.r * k, 'diameter'));
					subpath = [];
					return;
				}
				let start = '';
				let current = '';
				const lineTo = (to: string) => {
					if (to === current) return;
					const [a, b] = [current, to];
					const l = sketch.addLine(a, b, lineType);
					elements.push(l.id);
					const [pa, pb] = [sketch.points.get(a)!, sketch.points.get(b)!];
					const length = Math.hypot(pb.x - pa.x, pb.y - pa.y);
					// Between two anchors a length is already fixed.
					const anchored = (id: string) => id === 'origin' || id === ANCHOR_END;
					if (length > 1e-9 && !(anchored(a) && anchored(b))) {
						dims.push(() => sketch.addDistanceConstraint(a, b, length));
					}
					current = to;
				};
				for (const s of subpath) {
					if (s[0] === 'M') start = current = pointAt(toDesign([s[1], s[2]]));
					else if (s[0] === 'L') lineTo(pointAt(toDesign([s[1], s[2]])));
					else if (s[0] === 'C') {
						const to = pointAt(toDesign([s[5], s[6]]));
						const handles = [fresh(toDesign([s[1], s[2]])), fresh(toDesign([s[3], s[4]]))];
						elements.push(sketch.addControlSpline([current, ...handles, to], !!part.construction).id);
						current = to;
					} else lineTo(start);
				}
				subpath = [];
			};
			for (const s of normalizePath(part.d)) {
				if (s[0] === 'M') flush();
				subpath.push(s);
			}
			flush();
			for (const id of elements) {
				if (part.fill && !part.construction) sketch.fill.add(id);
				if (!part.stroke) sketch.bare.add(id);
			}
			if (part.dimensioned) for (const add of dims) add();
		}
		for (const t of g.texts ?? []) {
			const [x, y] = toDesign(t.at);
			sketch.symbolTexts.push({
				id: sketch.nextTextId(),
				pointId: fresh([x, y]),
				text: t.text,
				size: t.size * k,
				angle: Number(turnText(t.angle).toFixed(4)),
				...(type === 'button' && !t.dimensioned && { scales: true as const }),
			});
		}
		if (line && g.label) {
			sketch.label = {
				pointId: fresh(toDesign(g.label.at)),
				angle: g.label.angle,
				...(g.label.text && { text: g.label.text }),
			};
		}
		// Points on the edge (or a line symbol's line) and on the normal stay on them.
		for (const id of inferable) {
			const p = sketch.points.get(id)!;
			if (Math.abs(p.y) < 1e-5) {
				if (line && p.x > 0 && p.x < sketch.size) sketch.addPointOnLineConstraint(id, ANCHOR_LINE);
				else sketch.addPointOnAxisConstraint(id, 'x');
			} else if (!line && Math.abs(p.x) < 1e-5) sketch.addPointOnAxisConstraint(id, 'y');
		}
	});
	sketch.solve();
	return sketch.toDesign();
}

/** A new design for a type's graphic with nothing drawn yet. */
export const blankDesign = emptyDesign;

// A built-in symbol drawn at this length, in mm, for a graphic that starts from it.
const TEMPLATE_LENGTH = DEFAULT_LINE_LENGTH;

/** The built-in graphic of a type as it draws, in mm, before it is a design: what the editor starts from. */
function builtInSource(type: CustomizableSymbolType, buttonStyle: ButtonStyle): CustomSymbolGraphic {
	const sketch = headless(() => new SketchDocument());
	let base: Omit<CustomSymbolGraphic, 'paths' | 'box'>;
	let drawn: ReturnType<typeof symbolGraphic>;
	if (isLineType(type)) {
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: TEMPLATE_LENGTH, y: 0 });
		drawn = symbolGraphic(sketch, addLineSymbol(sketch, type, a.id, b.id, { label: 'Label' }), buttonStyle);
		const label = drawn?.texts[0];
		base = {
			id: 'built-in',
			name: 'Built-in',
			type,
			mmPerUnit: 1,
			start: [0, 0],
			end: [TEMPLATE_LENGTH, 0],
			...(label && { label: { at: [label.x, label.y], angle: 0 } }),
		};
	} else {
		const p = sketch.addPoint({ x: 0, y: 0 });
		let curveId: string | undefined;
		if (type !== 'button') {
			const edge = sketch.addLine(sketch.addPoint({ x: -20, y: 0 }).id, sketch.addPoint({ x: 20, y: 0 }).id);
			sketch.addPointOnLineConstraint(p.id, edge.id);
			curveId = edge.id;
		}
		// Out of the piece is up (the side left of the edge, y up); the notch is drawn pointing out,
		// and the design turns it to point into the piece.
		drawn = symbolGraphic(
			sketch,
			addPointSymbol(sketch, type, p.id, { curveId, side: 1, ...(type === 'notch' && { notchDirection: 'out' }) }),
			buttonStyle
		);
		base = {
			id: 'built-in',
			name: 'Built-in',
			type,
			mmPerUnit: 1,
			anchor: [0, 0],
			direction: type === 'notch' ? -90 : 0,
			...(type === 'button' && { radius: DEFAULT_BUTTON_RADIUS }),
		};
	}
	const paths: CustomSymbolPath[] = (drawn?.paths ?? []).map(p => ({
		d: segsToD(normalizePath(p.d)),
		fill: !!p.fill,
		stroke: !p.fill,
	}));
	const g = { ...base, paths, box: [-5, -5, 10, 10] as CustomSymbolGraphic['box'] };
	// The parts that keep their size on the pattern: arrowheads, bars.
	return isLineType(type) ? dimensionShortParts(g) : g;
}

/** The built-in symbol of a type as a design to edit (SYM-14): the same shapes, its arrowheads and bars dimensioned. */
export function builtInDesign(type: CustomizableSymbolType, buttonStyle: ButtonStyle = 'dots'): SymbolDesign {
	return designFromGraphic(builtInSource(type, buttonStyle));
}

/** The built-in graphic of a type, compiled from its design. */
export function builtInGraphic(
	id: string,
	name: string,
	type: CustomizableSymbolType,
	buttonStyle: ButtonStyle = 'dots'
): CustomSymbolGraphic {
	const sketch = headless(() => new SymbolSketch(type, builtInDesign(type, buttonStyle)));
	return compileDesign(sketch, id, name).graphic!;
}
