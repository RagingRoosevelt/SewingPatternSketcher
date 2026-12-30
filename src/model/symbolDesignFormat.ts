import { cleanText, type CustomizableSymbolType } from './customSymbols';
import type {
	ArcSnapshot,
	CircleSnapshot,
	EllipseSnapshot,
	EllipticalArcSnapshot,
	LineSnapshot,
	PointSnapshot,
	SplineSnapshot,
} from './primitives/serialization';
import type { ConstraintSnapshot } from '../solver/constraints/serialization';

/**
 * The editable drawing of a symbol graphic (SYM-14): a small sketch, solved by the app's own
 * solver, in mm with y up and the symbol's anchor at the origin. This module only describes and
 * checks it, so the file loader can read it without the sketch; src/model/symbolDesign.ts edits it.
 */

/** Fixed reference geometry of the symbol types, which the drawing attaches to. */
export const ANCHOR_END = 'projection:anchor:end';
export const ANCHOR_LINE = 'projection:anchor:line';
export const ANCHOR_BUTTON = 'projection:anchor:button';

const LINE_TYPES = new Set<CustomizableSymbolType>(['grainline', 'place_on_fold', 'buttonhole', 'lengthen']);

/** The ids of a type's fixed geometry, besides the built-in origin and axes. */
export function anchorIds(type: CustomizableSymbolType): { points: string[]; lines: string[]; circles: string[] } {
	if (LINE_TYPES.has(type))
		return { points: ['origin', ANCHOR_END], lines: ['axis_x', 'axis_y', ANCHOR_LINE], circles: [] };
	return { points: ['origin'], lines: ['axis_x', 'axis_y'], circles: type === 'button' ? [ANCHOR_BUTTON] : [] };
}

/** Text of a design, centered on one of its points so it can be constrained like one. */
export interface SymbolDesignText {
	id: string;
	pointId: string;
	text: string;
	/** Height in mm. */
	size: number;
	/** The way it reads, degrees, y down. */
	angle: number;
	/** Buttons: grows and shrinks with the button; absent: keeps its printed size. */
	scales?: true;
}

export interface SymbolDesign {
	/** Line symbols: the drawn length between the two anchors; buttons: the reference circle's radius (mm). */
	size?: number;
	points: PointSnapshot[];
	lines: LineSnapshot[];
	circles: CircleSnapshot[];
	arcs: ArcSnapshot[];
	splines: SplineSnapshot[];
	ellipses?: EllipseSnapshot[];
	ellipticalArcs?: EllipticalArcSnapshot[];
	constraints: ConstraintSnapshot[];
	texts?: SymbolDesignText[];
	/** Curves around filled shapes. */
	fill?: string[];
	/** Curves drawn without an outline, such as a filled shape's edge. */
	bare?: string[];
	/**
	 * Line symbols: where the symbol's label goes (a design point), its angle from the line, and the
	 * wording printed on symbols of the type that have no label of their own.
	 */
	label?: { pointId: string; angle: number; text?: string };
}

/**
 * Constraints a design may hold: those the editor's tools make (fillets, chamfers, offsets, mirrors
 * and patterns too), and the ones the sketch adds itself. Not a projection from another piece, nor a
 * drag's pull on a point.
 */
const CONSTRAINT_TYPES = new Set([
	'fixed',
	'coincident',
	'point_on_line',
	'point_on_circle',
	'point_on_ellipse',
	'point_on_spline',
	'horizontal',
	'vertical',
	'distance',
	'radius',
	'equal_length',
	'equal_radius',
	'parallel',
	'collinear',
	'perpendicular',
	'concentric',
	'tangent_line_circle',
	'tangent_circle_circle',
	'midpoint',
	'angle',
	'arc_endpoints',
	'ellipse_axis',
	'elliptical_arc_endpoints',
	'point_to_line_distance',
	'symmetry',
	'offset',
	'circular_pattern',
	'rectangular_pattern',
]);
/** Constraint fields holding words rather than the ids of the geometry they hold. */
const WORD_FIELDS = new Set([
	'type',
	'name',
	'displayMode',
	'orientation',
	'perimeterMode',
	'splineType',
	'distribution',
	'direction',
	'direction1',
	'direction2',
]);
/** Words inside a constraint's nested records: the kinds of element a pattern or offset made. */
const NESTED_WORDS = new Set(['point', 'line', 'circle', 'arc', 'ellipse', 'elliptical_arc', 'spline']);
/** Keys that would reach an object's prototype when copied onto a constraint. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EDITABLE_LINE_TYPES = new Set([
	'solid',
	'construction',
	'centerline',
	'hidden',
	'phantom',
	'cutting_plane',
	'fold',
	'stitch',
]);
const MAX_ELEMENTS = 4000;
const OWN_ID = /^[A-Za-z0-9_-]{1,64}$/;
// A dimension's typed value, such as `12.5 mm` or `1 1/4"`: digits, units and arithmetic only.
const EXPRESSION = /^[\w\s.,+\-*/()'"°]{0,100}$/;
// A constraint's kind or name, such as `Distance to (0,0)`: plain characters, no markup.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
const WORD = /^[^<>&\u0000-\u001f\u007f]{0,100}$/;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Plain data in nested lists and records (a pattern's copies, an offset's pairs), at most six deep:
 * numbers, flags, the ids of known geometry and the kinds of element, under plain keys.
 */
function plainData(v: unknown, known: ReadonlySet<string>, depth = 0): boolean {
	if (finite(v) || typeof v === 'boolean' || v === null) return true;
	if (typeof v === 'string') return known.has(v) || (depth > 0 && NESTED_WORDS.has(v));
	if (depth > 6) return false;
	if (Array.isArray(v)) return v.length <= MAX_ELEMENTS && v.every(x => plainData(x, known, depth + 1));
	return (
		isObject(v) &&
		Object.entries(v).every(([key, x]) => !UNSAFE_KEYS.has(key) && OWN_ID.test(key) && plainData(x, known, depth + 1))
	);
}

/**
 * A design read from a file or storage (SYM-14, SYM-15), or null when it is not one. Every element
 * must have a plain id and finite numbers, and every reference must name an element of the design or
 * the type's fixed geometry; constraints are of the kinds the editor makes and hold only ids,
 * numbers, flags and a typed value. Anything else is dropped (or, when the drawing would not hold
 * together without it, the whole design is).
 */
export function readSymbolDesign(raw: unknown, type: CustomizableSymbolType): SymbolDesign | null {
	if (!isObject(raw)) return null;
	const list = (key: string): Record<string, unknown>[] | null => {
		const v = raw[key] ?? [];
		return Array.isArray(v) && v.length <= MAX_ELEMENTS && v.every(isObject) ? v : null;
	};
	const [points, lines, circles, arcs, splines, ellipses, ellipticalArcs, constraints] = [
		'points',
		'lines',
		'circles',
		'arcs',
		'splines',
		'ellipses',
		'ellipticalArcs',
		'constraints',
	].map(list);
	if (!points || !lines || !circles || !arcs || !splines || !ellipses || !ellipticalArcs || !constraints) return null;
	const anchors = anchorIds(type);
	const ids = new Set<string>();
	const own = (id: unknown): id is string => typeof id === 'string' && OWN_ID.test(id) && !ids.has(id);
	const pointIds = new Set(anchors.points);
	const curveIds = new Set<string>();

	const outPoints: PointSnapshot[] = [];
	for (const p of points) {
		if (!own(p.id) || !finite(p.x) || !finite(p.y)) return null;
		ids.add(p.id);
		pointIds.add(p.id);
		outPoints.push({ type: 'point', id: p.id, x: p.x, y: p.y, fixed: p.fixed === true });
	}
	const isPoint = (id: unknown): id is string => typeof id === 'string' && pointIds.has(id);
	const lineType = (v: unknown, round = false) =>
		typeof v === 'string' && EDITABLE_LINE_TYPES.has(v) && !(round && v === 'cutting_plane');

	// Splines first: their handle lines name them.
	const splineIds = new Set(splines.map(s => s.id).filter((id): id is string => typeof id === 'string'));
	const outLines: LineSnapshot[] = [];
	for (const l of lines) {
		if (!own(l.id) || !isPoint(l.p1Id) || !isPoint(l.p2Id)) return null;
		const handle = l.lineType === 'spline_handle';
		if (!handle && !lineType(l.lineType)) return null;
		if (l.parentSplineId !== undefined && !(typeof l.parentSplineId === 'string' && splineIds.has(l.parentSplineId)))
			return null;
		ids.add(l.id);
		curveIds.add(l.id);
		outLines.push({
			type: 'line',
			id: l.id,
			p1Id: l.p1Id,
			p2Id: l.p2Id,
			lineType: l.lineType as LineSnapshot['lineType'],
			...(typeof l.parentSplineId === 'string' && { parentSplineId: l.parentSplineId }),
			...(l.isAutomaticSplineHandle === true && { isAutomaticSplineHandle: true }),
		});
	}
	const outCircles: CircleSnapshot[] = [];
	for (const c of circles) {
		if (!own(c.id) || !isPoint(c.centerId) || !finite(c.radius) || !(c.radius > 0) || !lineType(c.lineType, true))
			return null;
		ids.add(c.id);
		curveIds.add(c.id);
		outCircles.push({
			type: 'circle',
			id: c.id,
			centerId: c.centerId,
			radius: c.radius,
			lineType: c.lineType as CircleSnapshot['lineType'],
		});
	}
	const outArcs: ArcSnapshot[] = [];
	for (const a of arcs) {
		if (
			!own(a.id) ||
			!isPoint(a.centerId) ||
			!isPoint(a.startPointId) ||
			!isPoint(a.endPointId) ||
			!finite(a.radius) ||
			!(a.radius > 0) ||
			!lineType(a.lineType, true)
		)
			return null;
		ids.add(a.id);
		curveIds.add(a.id);
		outArcs.push({
			type: 'arc',
			id: a.id,
			centerId: a.centerId,
			startPointId: a.startPointId,
			endPointId: a.endPointId,
			radius: a.radius,
			clockwise: a.clockwise === true,
			lineType: a.lineType as ArcSnapshot['lineType'],
		});
	}
	const lineIds = new Set(outLines.map(l => l.id));
	const outSplines: SplineSnapshot[] = [];
	for (const s of splines) {
		const pts = s.pointIds;
		if (
			!own(s.id) ||
			(s.splineType !== 'fit' && s.splineType !== 'control') ||
			!Array.isArray(pts) ||
			pts.length < 2 ||
			pts.length > MAX_ELEMENTS ||
			!pts.every(isPoint)
		)
			return null;
		const tangents = s.tangentLineIds;
		if (tangents !== undefined && !(Array.isArray(tangents) && tangents.every(id => lineIds.has(id as string))))
			return null;
		const knots = s.knots;
		if (knots !== undefined && !(Array.isArray(knots) && knots.length <= MAX_ELEMENTS && knots.every(finite)))
			return null;
		ids.add(s.id);
		curveIds.add(s.id);
		outSplines.push({
			type: 'spline',
			id: s.id,
			splineType: s.splineType,
			pointIds: [...(pts as string[])],
			...(tangents && { tangentLineIds: [...(tangents as string[])] }),
			...(knots && { knots: [...(knots as number[])] }),
			...(s.isClosed === true && { isClosed: true }),
			...(s.isConstruction === true && { isConstruction: true }),
		});
	}

	const outEllipses: EllipseSnapshot[] = [];
	for (const e of ellipses) {
		if (!own(e.id) || ![e.centerId, e.majorAxisPointId, e.minorAxisPointId].every(isPoint)) return null;
		ids.add(e.id);
		curveIds.add(e.id);
		outEllipses.push({
			type: 'ellipse',
			id: e.id,
			centerId: e.centerId as string,
			majorAxisPointId: e.majorAxisPointId as string,
			minorAxisPointId: e.minorAxisPointId as string,
			...(e.isConstruction === true && { isConstruction: true }),
		});
	}
	const outEllipticalArcs: EllipticalArcSnapshot[] = [];
	for (const e of ellipticalArcs) {
		const ends = [e.centerId, e.majorAxisPointId, e.minorAxisPointId, e.startPointId, e.endPointId];
		if (!own(e.id) || !ends.every(isPoint)) return null;
		ids.add(e.id);
		curveIds.add(e.id);
		outEllipticalArcs.push({
			type: 'elliptical_arc',
			id: e.id,
			centerId: e.centerId as string,
			majorAxisPointId: e.majorAxisPointId as string,
			minorAxisPointId: e.minorAxisPointId as string,
			startPointId: e.startPointId as string,
			endPointId: e.endPointId as string,
			clockwise: e.clockwise === true,
			...(e.isConstruction === true && { isConstruction: true }),
		});
	}

	// Constraints may name each other (an offset's corner joints), so their ids are known first.
	for (const c of constraints) {
		if (!CONSTRAINT_TYPES.has(c.type as string) || !own(c.id)) return null;
		ids.add(c.id);
	}
	const known = new Set([...ids, ...anchors.points, ...anchors.lines, ...anchors.circles]);
	const outConstraints: ConstraintSnapshot[] = [];
	for (const c of constraints) {
		const fields: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(c)) {
			if (UNSAFE_KEYS.has(key) || !OWN_ID.test(key)) return null;
			// A field left unset (as a drawing in memory has, before it is saved as JSON).
			if (value === undefined) continue;
			if (key === 'id' || value === null || typeof value === 'boolean' || finite(value)) fields[key] = value;
			else if (key === 'expression' || key.endsWith('Expression')) {
				if (typeof value === 'string' && EXPRESSION.test(value)) fields[key] = value;
			} else if (typeof value === 'string') {
				if (!(WORD_FIELDS.has(key) ? WORD.test(value) : known.has(value))) return null;
				fields[key] = value;
			} else if (plainData(value, known)) fields[key] = structuredClone(value);
			else return null;
		}
		if (!Array.isArray(fields.entityIds)) return null;
		outConstraints.push(fields as unknown as ConstraintSnapshot);
	}

	const texts = (Array.isArray(raw.texts) ? raw.texts : []).flatMap((t: unknown): SymbolDesignText[] => {
		if (!isObject(t) || !own(t.id) || !isPoint(t.pointId) || typeof t.text !== 'string') return [];
		if (!finite(t.size) || !(t.size > 0) || !finite(t.angle)) return [];
		const text = cleanText(t.text);
		if (!text) return [];
		ids.add(t.id);
		return [
			{
				id: t.id,
				pointId: t.pointId,
				text,
				size: t.size,
				angle: t.angle,
				...(t.scales === true && type === 'button' && { scales: true as const }),
			},
		];
	});
	const curves = (v: unknown) =>
		Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === 'string' && curveIds.has(id)))] : [];
	const fill = curves(raw.fill);
	const bare = curves(raw.bare);
	const label = isObject(raw.label) ? raw.label : undefined;
	const labelText = label && typeof label.text === 'string' ? cleanText(label.text) : '';
	const size = finite(raw.size) && raw.size > 0 && raw.size <= 10000 ? raw.size : undefined;
	return {
		...(size !== undefined && { size }),
		points: outPoints,
		lines: outLines,
		circles: outCircles,
		arcs: outArcs,
		splines: outSplines,
		...(outEllipses.length && { ellipses: outEllipses }),
		...(outEllipticalArcs.length && { ellipticalArcs: outEllipticalArcs }),
		constraints: outConstraints,
		...(texts.length && { texts }),
		...(fill.length && { fill }),
		...(bare.length && { bare }),
		...(label &&
			LINE_TYPES.has(type) &&
			isPoint(label.pointId) &&
			finite(label.angle) && {
				label: { pointId: label.pointId, angle: label.angle, ...(labelText && { text: labelText }) },
			}),
	};
}
