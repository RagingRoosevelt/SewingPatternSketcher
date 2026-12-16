import { Vec2 } from './vector';

export type CircleDistanceMode = 'radial' | 'center' | 'gap' | 'span';

// Signed coefficients for center separation and radii. Tags match the WASM constraint format.
export const perimeterModes = {
	gap: { tag: 0, d: 1, a: -1, b: -1 },
	span: { tag: 1, d: 1, a: 1, b: 1 },
	insideFirst: { tag: 2, d: -1, a: 1, b: -1 },
	insideSecond: { tag: 3, d: -1, a: -1, b: 1 },
} as const;
export type PerimeterMode = keyof typeof perimeterModes;

export function perimeterEndpoints(p1: Vec2, p2: Vec2, r1: number, r2: number, mode: PerimeterMode): [Vec2, Vec2] {
	const { d, a, b } = perimeterModes[mode];
	const dir = new Vec2().subVectors(p2, p1).normalizeOrNull(1e-9) ?? new Vec2(1, 0);
	return [p1.clone().addScaledVector(dir, -d * a * r1), p2.clone().addScaledVector(dir, d * b * r2)];
}
