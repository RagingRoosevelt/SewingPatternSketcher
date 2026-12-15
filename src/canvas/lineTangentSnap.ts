import { isWithinCurveSpan, type GeoArc, type GeoCircle } from '../math/intersection';
import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import type { SnapResult } from './tools/types';

type RoundCurve = GeoCircle | GeoArc;
export interface TangentSnap {
	kind: 'tangent';
	curve: RoundCurve;
	contact: 'start' | 'end';
	end: Vec2;
}

/** Scan once at the start of a segment, including existing points and arc ends. */
export function tangentOrigins(sketch: SketchDocument, start: Vec2): RoundCurve[] {
	const origins: RoundCurve[] = [];
	for (const group of [sketch.circles, sketch.arcs, sketch.circles.references, sketch.arcs.references]) {
		for (const item of group.values()) {
			const center = sketch.points.get(item.centerId);
			if (!center || item.radius <= 1e-9 || Math.abs(start.distanceTo(center) - item.radius) > 1e-6) continue;
			const curve = item.toGeoCurve(sketch);
			if (curve && isWithinCurveSpan(start, curve)) origins.push(curve);
		}
	}
	return origins;
}

function tangentToCurve(curve: RoundCurve, start: Vec2, cursor: Vec2, limit: number): TangentSnap | null {
	const { radius, center } = curve;
	const radial = start.clone().sub(center);
	const d = radial.length();
	if (radius <= 1e-9 || d <= radius + 1e-6) return null;
	// The two contacts share the same projection onto the center-start axis.
	radial.divideScalar(d);
	const ratio = radius / d;
	const base = center.clone().addScaledVector(radial, radius * ratio);
	const offset = radial.perpendicular().multiplyScalar(radius * Math.sqrt(1 - ratio * ratio));
	let best: TangentSnap | null = null;
	for (const sign of [-1, 1]) {
		const end = base.clone().addScaledVector(offset, sign);
		const distance = cursor.distanceTo(end);
		if (distance > limit || !isWithinCurveSpan(end, curve)) continue;
		best = { kind: 'tangent', contact: 'end', curve, end };
		limit = distance;
	}
	return best;
}

export function findTangentSnap(
	sketch: SketchDocument,
	origins: readonly RoundCurve[],
	start: Vec2,
	cursor: Vec2,
	snap: SnapResult | null,
	tolerance: number,
	reach: number,
	length?: number
): TangentSnap | null {
	if (snap?.type === 'circle' && snap.id && length === undefined && snap.feature?.kind !== 'intersection') {
		const curve = (sketch.circles.get(snap.id) ?? sketch.arcs.get(snap.id))?.toGeoCurve(sketch);
		if (curve) {
			const limit = snap.feature ? Math.min(reach, cursor.distanceTo(snap.worldPos)) : reach;
			const incoming = tangentToCurve(curve, start, cursor, limit);
			if (incoming) return incoming;
		}
	}
	if (snap && snap.type !== 'grid' && (snap.type !== 'circle' || snap.feature)) return null;
	const delta = cursor.clone().sub(start);
	let best: TangentSnap | null = null;
	for (const curve of origins) {
		// A short tangent may still be inside the ordinary snap band of its own circle.
		if (snap?.type === 'circle' && snap.id !== curve.id) continue;
		const tangent = start.clone().sub(curve.center).perpendicular().normalize();
		const error = Math.abs(delta.cross(tangent));
		if (error > tolerance) continue;
		const projection = delta.dot(tangent);
		const end = start
			.clone()
			.addScaledVector(tangent, length === undefined ? projection : Math.sign(projection) * length);
		best = { kind: 'tangent', contact: 'start', curve, end };
		tolerance = error;
	}
	return best;
}
