import { getGeometryKernel } from '../kernel';
import { ArcEndpointsConstraint, DistanceConstraint, PointOnCircleConstraint } from './constraints';
import { compileNativeConstraints } from './nativeConstraints';
import type { IConstraint, SolverResult } from './types';

export type PointMotion =
	| { kind: 'plane' }
	| { kind: 'line'; dx: number; dy: number }
	| { kind: 'rotation'; centerId: string };

/** Local point motion, not a count of independent modes. Several points may move together. */
export function pointMotions(
	pointIds: Iterable<string>,
	result: SolverResult,
	values: Map<string, number>,
	constraints: IConstraint[]
): Map<string, PointMotion> {
	const motions = new Map<string, PointMotion>();
	if (result.status !== 'UNDER_CONSTRAINED' || !result.degreesOfFreedom) return motions;
	const fixed = result.constrainedParams;
	const hard = constraints.filter(c => !c.isSoft && !c.isReference);
	const pivots = new Map<string, string>();
	const pivot = (id: string, center: string) => {
		if (fixed.has(`${center}.x`) && fixed.has(`${center}.y`)) pivots.set(id, center);
	};
	for (const c of hard) {
		if (c instanceof DistanceConstraint && c.orientation === 'aligned' && !c.circleIds) {
			pivot(c.p1Id, c.p2Id);
			pivot(c.p2Id, c.p1Id);
		} else if (c instanceof PointOnCircleConstraint && fixed.has(`${c.circleId}.r`)) {
			pivot(c.pointId, c.circleCenterId);
		} else if (c instanceof ArcEndpointsConstraint && fixed.has(`${c.arcId}.r`)) {
			pivot(c.startPointId, c.centerId);
			pivot(c.endPointId, c.centerId);
		}
	}

	// A point whose x and y can both change might still slide along a single
	// oblique direction. Only those ambiguous pairs need a nullspace query.
	const pairs: string[] = [];
	const indices = new Map<string, number>();
	for (const id of pointIds) {
		const x = `${id}.x`,
			y = `${id}.y`;
		const mx = !fixed.has(x),
			my = !fixed.has(y);
		if (!mx && !my) continue;
		const centerId = pivots.get(id);
		if (centerId) motions.set(id, { kind: 'rotation', centerId });
		else if (!mx || !my) motions.set(id, { kind: 'line', dx: +mx, dy: +my });
		else if (!hard.length) motions.set(id, { kind: 'plane' });
		else {
			pairs.push(id);
			indices.set(x, indices.size);
			indices.set(y, indices.size);
		}
	}
	if (!pairs.length) return motions;
	// Include every other mobile coordinate and radius in the same system.
	for (const id of values.keys()) {
		if (!fixed.has(id) && !indices.has(id)) indices.set(id, indices.size);
	}
	const compiled = compileNativeConstraints(hard, values, indices);
	const extra: number[] = [];
	for (const { constraint, row } of compiled.fallbackHard) {
		for (const e of constraint.jacobian(indices, row, values)) extra.push(e.row, e.col, e.val);
	}
	const data = getGeometryKernel().pointMotions(
		Float64Array.from(indices.keys(), id => values.get(id)!),
		compiled.data,
		new Float64Array(extra),
		hard.reduce((n, c) => n + c.getEquationsCount(), 0),
		pairs.length
	);
	for (const [i, id] of pairs.entries()) {
		const rank = data[3 * i];
		if (rank === 2) motions.set(id, { kind: 'plane' });
		if (rank === 1) motions.set(id, { kind: 'line', dx: data[3 * i + 1], dy: data[3 * i + 2] });
	}
	return motions;
}
