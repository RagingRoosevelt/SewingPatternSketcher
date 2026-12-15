import type { SketchDocument } from '../model/sketch';
import type { Viewport } from './viewport';
import { Vec2 } from '../math/vector';
import { createSvgPath, fmtCoord, getArcSweep } from './svg';
import { COLORS } from './styles';

const pos = (p: Vec2) => `${fmtCoord(p.x)} ${fmtCoord(p.y)}`;

// Screen-space arrows stay legible at every zoom. Leave a gap at the vertex
// so that the selection and constraint markers remain visible.
function head(tip: Vec2, dx: number, dy: number): string {
	const x = tip.x - 4 * dx,
		y = tip.y - 4 * dy;
	return `M${pos(new Vec2(x - 3 * dy, y + 3 * dx))}L${pos(tip)}L${pos(new Vec2(x + 3 * dy, y - 3 * dx))}`;
}

function arrows(p: Vec2, dx: number, dy: number): string {
	const half = (x: number, y: number) => {
		const tip = new Vec2(p.x + x * 17, p.y + y * 17);
		return `M${pos(new Vec2(p.x + x * 6, p.y + y * 6))}L${pos(tip)}${head(tip, x, y)}`;
	};
	return half(dx, dy) + half(-dx, -dy);
}

function rotation(p: Vec2, center: Vec2): string {
	const r = p.distanceTo(center);
	if (r < 1e-6) return '';
	const angle = center.angleToPoint(p);
	// For very small orbits use a local tangent instead of overlapping arrowheads.
	if (r < 15) return arrows(p, -Math.sin(angle), Math.cos(angle));
	const half = (sign: number) => {
		const start = Vec2.fromPolar(r, angle + (sign * 6) / r).add(center);
		const end = angle + (sign * 19) / r;
		const tip = Vec2.fromPolar(r, end).add(center);
		return `M${pos(start)}A${fmtCoord(r)} ${fmtCoord(r)} 0 0 ${sign > 0 ? 1 : 0} ${pos(tip)}${head(tip, -sign * Math.sin(end), sign * Math.cos(end))}`;
	};
	return half(1) + half(-1);
}

export function renderDofOverlay(
	group: SVGGElement,
	sketch: SketchDocument,
	viewport: Viewport,
	visiblePoint: (id: string) => boolean,
	hidden?: ReadonlySet<string>
): void {
	const result = sketch.lastSolverResult;
	if (!result?.degreesOfFreedom || result.status !== 'UNDER_CONSTRAINED') return;
	const visible = (p: Vec2) => p.x >= -24 && p.x <= viewport.width + 24 && p.y >= -24 && p.y <= viewport.height + 24;
	const points: string[] = [],
		radii: string[] = [];
	for (const [id, motion] of sketch.solverCoordinator.getPointMotions()) {
		const point = sketch.points.get(id);
		if (!point || hidden?.has(id) || !visiblePoint(id)) continue;
		const p = viewport.worldToScreen(point);
		if (!visible(p)) continue;
		if (motion.kind === 'plane') points.push(arrows(p, 1, 0), arrows(p, 0, 1));
		else if (motion.kind === 'line') points.push(arrows(p, motion.dx, -motion.dy));
		else {
			const center = sketch.points.get(motion.centerId);
			if (center) points.push(rotation(p, viewport.worldToScreen(center)));
		}
	}
	for (const curve of [...sketch.circles.values(), ...sketch.arcs.values()]) {
		if (hidden?.has(curve.id) || result.constrainedParams.has(`${curve.id}.r`)) continue;
		const center = sketch.points.get(curve.centerId);
		if (!center) continue;
		const c = viewport.worldToScreen(center);
		let angle = -Math.PI / 4;
		if (curve.type === 'arc') {
			const start = sketch.points.get(curve.startPointId),
				end = sketch.points.get(curve.endPointId);
			if (!start || !end) continue;
			const a = c.angleToPoint(viewport.worldToScreen(start));
			const b = c.angleToPoint(viewport.worldToScreen(end));
			angle = a + (curve.clockwise ? 0.5 : -0.5) * getArcSweep(a, b, !!curve.clockwise);
		}
		const p = Vec2.fromPolar(curve.radius * viewport.zoom, angle).add(c);
		if (visible(p)) radii.push(arrows(p, Math.cos(angle), Math.sin(angle)));
	}
	// Batch the paths by color, with a contrasting halo against geometry and grid.
	for (const [paths, stroke] of [
		[points, COLORS.motion],
		[radii, COLORS.radiusMotion],
	] as const) {
		if (!paths.length) continue;
		const d = paths.join('');
		createSvgPath(d, { stroke: COLORS.background, 'stroke-width': 4.5 }, group);
		createSvgPath(d, { stroke, 'stroke-width': 2 }, group);
	}
}
