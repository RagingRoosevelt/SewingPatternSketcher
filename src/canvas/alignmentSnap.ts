import { Vec2 } from '../math/vector';
import type { SketchPoint } from '../model/types';
import type { AlignmentMode, SnapResult } from './tools/types';
import type { Viewport } from './viewport';
import { SNAP_ALIGNMENT_DISTANCE_PX } from './distances';

type Axis = 'x' | 'y';
type Guide = { source: SketchPoint; error: number; distance: number; end: Vec2 };

/** Project onto the nearer intersection of a guide and the arc's supporting circle. */
function onCircle(center: Vec2, radius: number, cursor: Vec2, axis: Axis, coordinate: number) {
	const other = axis === 'x' ? 'y' : 'x';
	const offset = coordinate - center[axis];
	const remaining = radius * radius - offset * offset;
	if (remaining < -1e-9) return;
	const end = center.clone();
	end[axis] = coordinate;
	end[other] += (cursor[other] < center[other] ? -1 : 1) * Math.sqrt(Math.max(0, remaining));
	return end;
}

/** Accumulate guides during the normal visible vertex pass, without another search through the sketch. */
export function alignmentSearch(viewport: Viewport, cursor: Vec2, mode: AlignmentMode) {
	const circle = typeof mode === 'object' ? mode : undefined;
	const world = viewport.screenToWorld(cursor);
	if (circle) {
		const direction = world.clone().sub(circle.center).normalizeOrNull(1e-9);
		if (!direction) return;
		world.copy(circle.center).addScaledVector(direction, circle.radius);
	}
	const tolerance = SNAP_ALIGNMENT_DISTANCE_PX / viewport.zoom;
	const guides: Partial<Record<Axis, Guide>> = {};
	function consider(source: SketchPoint, axis: Axis) {
		const error = Math.abs(source[axis] - world[axis]);
		if (error > tolerance + 1e-9) return;
		const end = circle ? onCircle(circle.center, circle.radius, world, axis, source[axis]) : world;
		if (!end) return;
		const delta = circle ? end.distanceTo(world) : error;
		if (delta > tolerance + 1e-9) return;
		const current = guides[axis];
		const distance = source.distanceTo(world);
		if (
			current &&
			(delta > current.error + 1e-9 || (Math.abs(delta - current.error) < 1e-9 && distance >= current.distance))
		)
			return;
		guides[axis] = { source, error: delta, distance, end };
	}
	return {
		add(source: SketchPoint, screen: Vec2) {
			if (screen.x < 0 || screen.y < 0 || screen.x > viewport.width || screen.y > viewport.height) return;
			consider(source, 'x');
			consider(source, 'y');
		},
		result(): SnapResult | null {
			let { x, y } = guides;
			if (!x && !y) return null;
			if (typeof mode === 'function' && !mode(world)) return null;
			// Only the sweep is free at the last click of a centerpoint arc.
			if (circle && x && y) {
				if (x.error <= y.error) y = undefined;
				else x = undefined;
			}
			const worldPos = circle ? (x ?? y)!.end : new Vec2(x?.source.x ?? world.x, y?.source.y ?? world.y);
			return {
				type: 'alignment',
				alignment: { x: x?.source.id, y: y?.source.id },
				worldPos,
				screenPos: viewport.worldToScreen(worldPos),
			};
		},
	};
}
