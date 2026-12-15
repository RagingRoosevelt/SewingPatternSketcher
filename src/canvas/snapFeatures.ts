import { getPointAtParam, intersectCurvePairs, isWithinCurveSpan, type GeoCurve } from '../math/intersection';
import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { addUniqueConstraint } from '../model/constraintOperations';
import { EqualLengthConstraint } from '../solver/constraints';
import { SNAP_FEATURE_DISTANCE_PX } from './distances';
import type { SnapFeature, SnapResult } from './tools/types';
import type { Viewport } from './viewport';

/** Existing vertices win before this query. At coincident features prefer
 * the intersection, then the midpoint, then a quadrant. */
export function findSnapFeature(
	curves: GeoCurve[],
	viewport: Viewport,
	cursor: Vec2,
	references?: readonly GeoCurve[]
): SnapResult | null {
	let best: SnapResult | null = null;
	let distance = SNAP_FEATURE_DISTANCE_PX;
	const consider = (curve: GeoCurve, worldPos: Vec2, feature: SnapFeature) => {
		const screenPos = viewport.worldToScreen(worldPos);
		const d = screenPos.distanceTo(cursor);
		if (!Number.isFinite(d) || d >= distance - 1e-7) return;
		const type =
			curve.type === 'segment'
				? 'line'
				: curve.type === 'arc'
					? 'circle'
					: curve.type === 'elliptical_arc'
						? 'ellipse'
						: curve.type;
		distance = d;
		best = { type, id: curve.id, worldPos, screenPos, feature };
		if (
			references?.includes(curve) ||
			(feature.kind === 'intersection' && references?.some(other => other.id === feature.otherId))
		)
			best.reference = true;
	};

	// Bound temporary allocations when many curves meet under the cursor.
	const pairs: [GeoCurve, GeoCurve][] = [];
	const checkPairs = () => {
		for (const [index, points] of intersectCurvePairs(pairs).entries()) {
			const [first, second] = pairs[index];
			for (const point of points) consider(first, point, { kind: 'intersection', otherId: second.id });
		}
		pairs.length = 0;
	};
	for (let i = 0; i < curves.length; i++) {
		for (let j = 0; j < i; j++) {
			pairs.push([curves[j], curves[i]]);
			if (pairs.length === 64) {
				checkPairs();
				if (distance < 1e-7) return best;
			}
		}
	}
	if (pairs.length) checkPairs();
	for (const curve of curves) {
		if (curve.type === 'segment' || curve.type === 'arc') {
			const mid = curve.type === 'segment' ? curve.p1.clone().lerp(curve.p2, 0.5) : getPointAtParam(curve, 0.5);
			consider(curve, mid, { kind: 'midpoint' });
		}
		if (curve.type === 'circle' || curve.type === 'arc') {
			for (const axis of ['x', 'y'] as const) {
				for (const sign of [-1, 1]) {
					const p = curve.center.clone();
					p[axis] += sign * curve.radius;
					if (isWithinCurveSpan(p, curve)) consider(curve, p, { kind: 'quadrant', axis });
				}
			}
		} else if (curve.type === 'ellipse' || curve.type === 'elliptical_arc') {
			// Positive ends are already vertices. Reflect the axis controls through
			// the center to find the other two ends, also for rotated ellipses.
			for (const axis of ['major', 'minor'] as const) {
				const end = axis === 'major' ? curve.majorAxisPoint : curve.minorAxisPoint;
				const p = curve.center.clone().multiplyScalar(2).sub(end);
				if (isWithinCurveSpan(p, curve)) consider(curve, p, { kind: 'quadrant', axis });
			}
		}
	}
	return best;
}

function attachToCurve(sketch: SketchDocument, point: string, id: string) {
	if (sketch.lines.get(id)) return sketch.addPointOnLineConstraint(point, id);
	if (sketch.circles.get(id) || sketch.arcs.get(id)) return sketch.addPointOnCircleConstraint(point, id);
	if (sketch.splines.get(id)) return sketch.addPointOnSplineConstraint(point, id);
	return sketch.addPointOnEllipseConstraint(point, id);
}

/** Compound snaps are tested by the solver together, so a conflict rejects
 * the new equations as a group and one undo removes the whole attachment. */
export function applySnapFeature(sketch: SketchDocument, point: string, id: string, feature: SnapFeature): boolean {
	const added = sketch.withDeferredSolve(() => {
		if (feature.kind === 'intersection') {
			if (!sketch.getPrimitive(id) || !sketch.getPrimitive(feature.otherId)) return [];
			return [attachToCurve(sketch, point, id), attachToCurve(sketch, point, feature.otherId)];
		}
		if (feature.kind === 'midpoint') {
			const arc = sketch.arcs.get(id);
			if (!arc) return [sketch.addMidpointConstraint(point, id)];
			// On the selected sweep, equal chords to both ends bisect the arc.
			const { startPointId: a, endPointId: b } = arc;
			return [
				sketch.addPointOnCircleConstraint(point, id),
				addUniqueConstraint(
					sketch,
					EqualLengthConstraint,
					c => c.line1P1 === point && c.line1P2 === a && c.line2P1 === point && c.line2P2 === b,
					() => new EqualLengthConstraint(sketch.nextId('c_eqlen'), point, a, point, b)
				),
			];
		}
		const ellipse = sketch.ellipses.get(id) ?? sketch.ellipticalArcs.get(id);
		if (ellipse) {
			const end = feature.axis === 'major' ? ellipse.majorAxisPointId : ellipse.minorAxisPointId;
			return [sketch.addMidpointConstraint(ellipse.centerId, point, end)];
		}
		const circle = sketch.circles.get(id) ?? sketch.arcs.get(id);
		if (!circle) return [];
		return [
			sketch.addPointOnCircleConstraint(point, id),
			feature.axis === 'x'
				? sketch.addHorizontalConstraint(point, circle.centerId)
				: sketch.addVerticalConstraint(point, circle.centerId),
		];
	});
	return added.some(c => c && sketch.constraints.has(c.id));
}
