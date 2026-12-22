import type { Matrix, PrintArtwork } from './pdf';

export type Point = [number, number];
export interface Segment {
	a: Point;
	b: Point;
}

/** A size's outline for snapping: every path end point, and its straight edges (PCE-11). */
export interface Outline {
	points: Point[];
	segments: Segment[];
}

const apply = (m: Matrix | undefined, [x, y]: Point): Point =>
	m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y];

/** End points and straight edges of the artwork's strokes, in its own frame. */
export function outlineOf(artwork: PrintArtwork): Outline {
	const points: Point[] = [];
	const segments: Segment[] = [];
	for (const d of artwork.drawables) {
		if (d.kind !== 'stroke') continue;
		const tokens = d.d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
		// Arguments each command takes, and which of them is the end point.
		const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
		let cmd = '';
		let at: Point = [0, 0];
		let start: Point = [0, 0];
		let i = 0;
		const edge = (to: Point) => segments.push({ a: apply(d.matrix, at), b: apply(d.matrix, to) });
		while (i < tokens.length) {
			if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
			const upper = cmd.toUpperCase();
			const rel = cmd !== upper;
			if (upper === 'Z') {
				edge(start);
				at = start;
				// Numbers after Z are malformed: stop at them rather than loop.
				cmd = '';
				continue;
			}
			const n = arity[upper];
			if (!n) break;
			const args = tokens.slice(i, i + n).map(Number);
			if (args.length < n || args.some(v => !Number.isFinite(v))) break;
			i += n;
			const [ox, oy] = rel ? at : [0, 0];
			let to: Point;
			if (upper === 'H') to = [args[0] + (rel ? at[0] : 0), at[1]];
			else if (upper === 'V') to = [at[0], args[0] + (rel ? at[1] : 0)];
			else to = [args[n - 2] + ox, args[n - 1] + oy];
			if (upper === 'L' || upper === 'H' || upper === 'V') edge(to);
			if (upper === 'M') {
				start = to;
				// Further pairs after M are lines.
				cmd = rel ? 'l' : 'L';
			}
			at = to;
			points.push(apply(d.matrix, to));
		}
	}
	return { points, segments };
}

const shift = ([x, y]: Point, o: { x: number; y: number }): Point => [x + o.x, y + o.y];

/** Snap result: the offset, and what it snapped to (for a guide), if anything. */
export interface Snap {
	x: number;
	y: number;
	to?: { point: Point } | { line: Segment };
}

/**
 * Snaps a size being moved: a vertex onto another size's vertex within `tolerance`, else an edge
 * onto the line of a parallel edge of another size (made co-linear) within `tolerance`.
 */
export function snapOffset(
	moving: Outline,
	others: Outline[],
	offset: { x: number; y: number },
	tolerance: number
): Snap {
	let best: Snap | null = null;
	let bestDist = tolerance;
	for (const p of moving.points) {
		const [px, py] = shift(p, offset);
		for (const o of others) {
			for (const [qx, qy] of o.points) {
				const dist = Math.hypot(qx - px, qy - py);
				if (dist <= bestDist) {
					bestDist = dist;
					best = { x: offset.x + qx - px, y: offset.y + qy - py, to: { point: [qx, qy] } };
				}
			}
		}
	}
	if (best) return best;
	bestDist = tolerance;
	const parallel = Math.sin((1 * Math.PI) / 180);
	for (const s of moving.segments) {
		const [a, b] = [shift(s.a, offset), shift(s.b, offset)];
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
		if (len < 1e-9) continue;
		const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
		for (const o of others) {
			for (const t of o.segments) {
				const tl = Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]);
				if (tl < 1e-9) continue;
				const [vx, vy] = [(t.b[0] - t.a[0]) / tl, (t.b[1] - t.a[1]) / tl];
				if (Math.abs(ux * vy - uy * vx) > parallel) continue;
				// Distance from the moving edge's line to the other's, along the other's normal.
				const [nx, ny] = [-vy, vx];
				const dist = (t.a[0] - a[0]) * nx + (t.a[1] - a[1]) * ny;
				if (Math.abs(dist) <= bestDist) {
					bestDist = Math.abs(dist);
					best = { x: offset.x + dist * nx, y: offset.y + dist * ny, to: { line: t } };
				}
			}
		}
	}
	return best ?? { ...offset };
}
