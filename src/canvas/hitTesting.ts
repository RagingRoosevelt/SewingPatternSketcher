import { closestPrimitive } from './geometryQueries';
import { ORIGIN, type Vec2 } from '../math/vector';
import type { GeoCurve } from '../math/intersection';
import { getOffsetLines } from '../math/offsetTopology';
import type { SketchDocument } from '../model/sketch';
import { isPointSymbol, symbolGraphic, type PointSymbol } from '../model/symbols';
import type {
	ISketchPrimitive,
	SketchPoint,
	SketchLine,
	SketchCircle,
	SketchArc,
	SketchEllipse,
	SketchEllipticalArc,
	SketchSpline,
	SketchText,
} from '../model/types';
import type { IConstraint } from '../solver/types';
import { LINE_DISTANCE_PX, POINT_DISTANCE_PX } from './distances';
import { isSplineHandleLineVisible } from './snapping';
import type { ToolType } from './tools/types';
import type { Viewport } from './viewport';

export function findClosest<
	T extends {
		distanceTo?(screen: Vec2, sketch: SketchDocument, viewport: Viewport, thresholdPx?: number): number | null;
	},
>(sketch: SketchDocument, viewport: Viewport, items: Iterable<T>, screen: Vec2, thresholdPx: number): T | null {
	// Elements only on hidden sizes cannot be picked (SIZ-3).
	const hidden = sketch.getHiddenBySizeIds();
	const list = Array.from(items).filter(item => !hidden.has((item as { id?: string }).id ?? ''));
	const batch = closestPrimitive(list, sketch, viewport, screen, thresholdPx);
	if (batch !== undefined) return batch;
	let closestDist = thresholdPx;
	let found: T | null = null;
	for (const item of list) {
		if (!item.distanceTo) continue;
		const d = item.distanceTo(screen, sketch, viewport, closestDist);
		if (d !== null && d < closestDist) {
			closestDist = d;
			found = item;
		}
	}
	return found;
}

export function findPointNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = POINT_DISTANCE_PX,
	excludePointId?: string,
	referenceVertices: Iterable<SketchPoint> = []
): SketchPoint | null {
	let closestDist = thresholdPx;
	let foundPoint: SketchPoint | null = null;

	const hidden = sketch.getHiddenBySizeIds();
	for (const pt of [...sketch.points.values(), ...referenceVertices]) {
		if ((excludePointId && pt.id === excludePointId) || hidden.has(pt.id)) continue;
		const d = pt.distanceTo(screen, sketch, viewport, closestDist);
		if (d !== null && d < closestDist) {
			closestDist = d;
			foundPoint = pt;
		}
	}

	if (excludePointId !== 'origin') {
		const sOrigin = viewport.worldToScreen(ORIGIN);
		const dOrigin = sOrigin.distanceTo(screen);
		if (dOrigin < closestDist) {
			closestDist = dOrigin;
			foundPoint = { id: 'origin', x: 0, y: 0 } as SketchPoint;
		}
	}

	return foundPoint;
}

/**
 * The notch, button or cut line drawn under the pointer (SYM-5, 6, 12): its drawing reaches off
 * its point, so it is hit anywhere in its box, padded. The nearest point wins where boxes meet.
 */
export function findPointSymbolNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	paddingPx = POINT_DISTANCE_PX
): PointSymbol | null {
	const hidden = sketch.getHiddenBySizeIds();
	let found: PointSymbol | null = null;
	let closest = Infinity;
	for (const symbol of sketch.symbols.values()) {
		if (!isPointSymbol(symbol) || hidden.has(symbol.pointId)) continue;
		const point = sketch.points.get(symbol.pointId);
		const extent = symbolGraphic(sketch, symbol, sketch.symbolSettings.buttonStyle)?.extent;
		if (!point || !extent?.length) continue;
		// The drawing is in mm with y down; the sketch has y up.
		const corners = extent.map(([x, y]) => viewport.worldToScreen({ x, y: -y }));
		const xs = corners.map(p => p.x);
		const ys = corners.map(p => p.y);
		if (
			screen.x < Math.min(...xs) - paddingPx ||
			screen.x > Math.max(...xs) + paddingPx ||
			screen.y < Math.min(...ys) - paddingPx ||
			screen.y > Math.max(...ys) + paddingPx
		)
			continue;
		const d = viewport.worldToScreen(point).distanceTo(screen);
		if (d < closest) {
			closest = d;
			found = symbol;
		}
	}
	return found;
}

export function findAxisNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX
): SketchLine | null {
	const sOrigin = viewport.worldToScreen(ORIGIN);
	const dAxisX = Math.abs(screen.y - sOrigin.y);
	const dAxisY = Math.abs(screen.x - sOrigin.x);
	if (dAxisX <= thresholdPx && dAxisX <= dAxisY) {
		return sketch.getLine('axis_x') ?? null;
	}
	if (dAxisY <= thresholdPx) {
		return sketch.getLine('axis_y') ?? null;
	}
	return null;
}

export function findLineNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	activeTool: ToolType,
	thresholdPx = LINE_DISTANCE_PX,
	includeAxes = false,
	includeReferences = false
): SketchLine | null {
	const lines =
		activeTool === 'offset'
			? getOffsetLines(sketch, includeReferences)
			: [
					...[...sketch.lines.values()].filter(line => isSplineHandleLineVisible(sketch, line, activeTool)),
					...(includeReferences ? sketch.lines.references.values() : []),
				];
	const foundLine = findClosest(sketch, viewport, lines, screen, thresholdPx);

	if (!foundLine && includeAxes) {
		return findAxisNear(sketch, viewport, screen, thresholdPx);
	}

	return foundLine;
}

export function findCircleNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX,
	includeReferences = false
): SketchCircle | null {
	const primitives = includeReferences
		? [...sketch.circles.values(), ...sketch.circles.references.values()]
		: sketch.circles.values();
	return findClosest(sketch, viewport, primitives, screen, thresholdPx);
}

export function findArcNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX,
	includeReferences = false
): SketchArc | null {
	const primitives = includeReferences
		? [...sketch.arcs.values(), ...sketch.arcs.references.values()]
		: sketch.arcs.values();
	return findClosest(sketch, viewport, primitives, screen, thresholdPx);
}

export function findConstraintNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX
): IConstraint | null {
	return findClosest(sketch, viewport, sketch.constraints.values(), screen, thresholdPx);
}

export function findEllipseNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX
): SketchEllipse | null {
	return findClosest(sketch, viewport, sketch.ellipses.values(), screen, thresholdPx);
}

export function findEllipticalArcNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX
): SketchEllipticalArc | null {
	return findClosest(sketch, viewport, sketch.ellipticalArcs.values(), screen, thresholdPx);
}

export function findSplineNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX,
	includeReferences = false
): SketchSpline | null {
	const primitives = includeReferences
		? [...sketch.splines.values(), ...sketch.splines.references.values()]
		: sketch.splines.values();
	return findClosest(sketch, viewport, primitives, screen, thresholdPx);
}

/** Finds fixed geometry projected by an external reference. The boundary of the support face is not included. */
export function findExternalReferenceNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2
): ISketchPrimitive | null {
	if (!sketch.externalReferences.size) return null;
	const projected = <T extends ISketchPrimitive>(items: Iterable<T>) =>
		[...items].filter(item => sketch.getExternalReference(item.id));
	return (
		findClosest(sketch, viewport, projected(sketch.getFixedReferenceCurves()), screen, LINE_DISTANCE_PX) ??
		findClosest(sketch, viewport, projected(sketch.points.references.values()), screen, POINT_DISTANCE_PX)
	);
}

export function findTextNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	targetEl?: SVGElement | null
): SketchText | null {
	const textIdFromAttr =
		targetEl?.getAttribute('data-text-id') || targetEl?.closest('[data-text-id]')?.getAttribute('data-text-id');
	if (textIdFromAttr) {
		const t = sketch.texts.get(textIdFromAttr);
		if (t) return t;
	}

	const hidden = sketch.getHiddenBySizeIds();
	for (const t of sketch.texts.values()) {
		if (hidden.has(t.id)) continue;
		const d = t.distanceTo(screen, sketch, viewport);
		if (d !== null && d <= 15) {
			return t;
		}
	}

	return null;
}

export function findSelectableEntityNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	activeTool: ToolType,
	target?: SVGElement | null
): {
	id: string;
	type: 'line' | 'circle' | 'arc' | 'ellipse' | 'elliptical_arc' | 'spline' | 'text' | 'constraint';
} | null {
	const hitConstraint = activeTool === 'select' ? findConstraintNear(sketch, viewport, screen) : null;
	if (hitConstraint && !hitConstraint.isInternalConstraint?.(sketch)) {
		return { id: hitConstraint.id, type: 'constraint' };
	}
	const hitLine = findLineNear(sketch, viewport, screen, activeTool);
	if (hitLine) return { id: hitLine.id, type: 'line' };
	const hitCircle = findCircleNear(sketch, viewport, screen);
	if (hitCircle) return { id: hitCircle.id, type: 'circle' };
	const hitArc = findArcNear(sketch, viewport, screen);
	if (hitArc) return { id: hitArc.id, type: 'arc' };
	const hitEllipse = findEllipseNear(sketch, viewport, screen);
	if (hitEllipse) return { id: hitEllipse.id, type: 'ellipse' };
	const hitEllipticalArc = findEllipticalArcNear(sketch, viewport, screen, LINE_DISTANCE_PX);
	if (hitEllipticalArc) return { id: hitEllipticalArc.id, type: 'elliptical_arc' };
	const hitSpline = findSplineNear(sketch, viewport, screen);
	if (hitSpline) return { id: hitSpline.id, type: 'spline' };
	const hitText = findTextNear(sketch, viewport, screen, target);
	if (hitText) return { id: hitText.id, type: 'text' };

	const hitAxis = findAxisNear(sketch, viewport, screen);
	if (hitAxis) {
		return { id: hitAxis.id, type: 'line' };
	}
	return null;
}

export type PickableType =
	| 'point'
	| 'line'
	| 'circle'
	| 'arc'
	| 'ellipse'
	| 'elliptical_arc'
	| 'spline'
	| 'text'
	| 'constraint';

/** Every selectable element under the pointer, points first, nearest first: for "Select other". */
export function findAllSelectableNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2
): Array<{ id: string; type: PickableType }> {
	const hidden = sketch.getHiddenBySizeIds();
	const hits: Array<{ id: string; type: PickableType; d: number; rank: number }> = [];
	const collect = (
		type: PickableType,
		items: Iterable<{
			id: string;
			distanceTo?(screen: Vec2, sketch: SketchDocument, viewport: Viewport, thresholdPx?: number): number | null;
		}>,
		threshold: number,
		rank: number
	) => {
		for (const item of items) {
			if (hidden.has(item.id) || !item.distanceTo) continue;
			const d = item.distanceTo(screen, sketch, viewport, threshold);
			if (d !== null && d < threshold) hits.push({ id: item.id, type, d, rank });
		}
	};
	collect('point', sketch.points.values(), POINT_DISTANCE_PX, 0);
	collect(
		'constraint',
		[...sketch.constraints.values()].filter(c => !c.isInternalConstraint?.(sketch)),
		LINE_DISTANCE_PX,
		1
	);
	collect('line', sketch.lines.values(), LINE_DISTANCE_PX, 2);
	collect('circle', sketch.circles.values(), LINE_DISTANCE_PX, 2);
	collect('arc', sketch.arcs.values(), LINE_DISTANCE_PX, 2);
	collect('ellipse', sketch.ellipses.values(), LINE_DISTANCE_PX, 2);
	collect('elliptical_arc', sketch.ellipticalArcs.values(), LINE_DISTANCE_PX, 2);
	collect('spline', sketch.splines.values(), LINE_DISTANCE_PX, 2);
	collect('text', sketch.texts.values(), LINE_DISTANCE_PX, 2);
	return hits.sort((a, b) => a.rank - b.rank || a.d - b.d).map(({ id, type }) => ({ id, type }));
}

export function findTrimTargetNear(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2,
	thresholdPx = LINE_DISTANCE_PX
): GeoCurve | null {
	const found = findClosest(
		sketch,
		viewport,
		[...sketch.getCurvePrimitives()].filter(prim => prim.type !== 'line' || !(prim as SketchLine).isSplineHandle),
		screen,
		thresholdPx
	);
	return found?.toGeoCurve(sketch) ?? null;
}
