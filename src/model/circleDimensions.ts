import { type CircleDistanceMode, type PerimeterMode, perimeterModes } from '../math/circleDistance';
import type { SketchDocument } from './sketch';
import { DistanceConstraint } from '../solver/constraints/distance';

export function circlePair(sketch: SketchDocument, first: string, second: string) {
	if (first === second) return;
	const a = sketch.circles.get(first) ?? sketch.arcs.get(first);
	const b = sketch.circles.get(second) ?? sketch.arcs.get(second);
	if (!a || !b) return;
	const p = sketch.points.get(a.centerId);
	const q = sketch.points.get(b.centerId);
	if (!p || !q) return;
	const d = p.distanceTo(q);
	const modes: CircleDistanceMode[] = [];
	if (d < 1e-5) modes.push('radial');
	else {
		modes.push('center');
		if (a.type === 'circle' && b.type === 'circle') {
			const nested = Math.abs(a.radius - b.radius) - d;
			if (d - a.radius - b.radius > 1e-7 || nested > 1e-7) modes.push('gap');
			if (nested <= 0) modes.push('span');
		}
	}
	return { a, b, p, q, d, modes };
}

export type CirclePair = NonNullable<ReturnType<typeof circlePair>>;

export function makeCircleDimension(pair: CirclePair, mode: CircleDistanceMode, id: string, target?: number) {
	const { a, b, d } = pair;
	let measured = d;
	let perimeter: PerimeterMode | undefined;
	if (mode === 'radial') measured = Math.abs(a.radius - b.radius);
	if (mode === 'gap' || mode === 'span') {
		perimeter = mode;
		if (mode === 'gap' && d < a.radius + b.radius) {
			perimeter = a.radius > b.radius ? 'insideFirst' : 'insideSecond';
		}
		const k = perimeterModes[perimeter];
		measured = k.d * d + k.a * a.radius + k.b * b.radius;
	}
	const c = new DistanceConstraint(id, a.centerId, b.centerId, target ?? Math.max(0.01, Number(measured.toFixed(2))));
	if (mode !== 'center') {
		c.circleIds = [a.id, b.id];
		c.entityIds = [...new Set([a.centerId, b.centerId, a.id, b.id])];
		if (perimeter) c.perimeterMode = perimeter;
		else c.leaderOffset = -measured / 2;
		c.name = c.displayName;
	}
	return c;
}
