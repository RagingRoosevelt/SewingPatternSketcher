import type { GeoArc, GeoCircle } from '../math/intersection';
import type { Vec2 } from '../math/vector';
import type { SnapResult, ToolRenderContext } from './tools/types';
import { createSvgCircle, createSvgLine, createSvgPath, getArcSvgPath } from './svg';
import { COLORS } from './styles';

export function highlightRoundCurve(ctx: ToolRenderContext, curve: GeoCircle | GeoArc): Vec2 {
	const highlight = {
		stroke: COLORS.objectSnapStroke,
		fill: 'none',
		'stroke-width': 3,
		opacity: 0.75,
		'pointer-events': 'none',
	};
	const screen = (p: Vec2) => ctx.viewport.worldToScreen(p);

	const center = screen(curve.center);
	const radius = curve.radius * ctx.viewport.zoom;
	if (curve.type === 'circle') createSvgCircle(center, radius, highlight, ctx.targetGroup);
	else
		createSvgPath(
			getArcSvgPath(center, screen(curve.start), screen(curve.end), radius, curve.clockwise),
			highlight,
			ctx.targetGroup
		);
	return center;
}

export function renderSnapMarker(
	ctx: ToolRenderContext,
	kind: 'parallel' | 'perpendicular' | 'tangent' | 'equal' | 'concentric',
	pos: Vec2
): void {
	const shape = {
		concentric: 'M-6 0 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M-2.5 0 a2.5 2.5 0 1 0 5 0 a2.5 2.5 0 1 0 -5 0',
		equal: 'M-5 -2.5 H5 M-5 2.5 H5',
		parallel: 'M-5 5 L0 -5 M0 5 L5 -5',
		perpendicular: 'M-6 5 H6 M0 5 V-6',
		tangent: 'M-7 -5 H7 M0 -5 a5 5 0 1 0 0 10 a5 5 0 1 0 0 -10',
	}[kind];
	const attrs = {
		transform: `translate(${pos.x} ${pos.y})`,
		'pointer-events': 'none',
		'stroke-linecap': 'round',
		fill: 'none',
	};
	createSvgPath(shape, { ...attrs, stroke: COLORS.background, 'stroke-width': 3.5 }, ctx.targetGroup);
	createSvgPath(shape, { ...attrs, stroke: COLORS.objectSnapStroke, 'stroke-width': 1.5 }, ctx.targetGroup);
}

export function renderAlignment(ctx: ToolRenderContext, snap: SnapResult): void {
	const { viewport, sketch, targetGroup } = ctx;
	const { screenPos: end, alignment } = snap;
	if (!alignment) return;
	const attrs = { stroke: COLORS.objectSnapStroke, 'stroke-width': 1.5, 'pointer-events': 'none' };
	for (const id of [alignment.x, alignment.y]) {
		const source = id && sketch.getPoint(id);
		if (!source) continue;
		const from = viewport.worldToScreen(source);
		createSvgLine(from, end, { ...attrs, 'stroke-dasharray': '5 4' }, targetGroup);
		createSvgCircle(from, 3, { ...attrs, fill: COLORS.background }, targetGroup);
	}
	createSvgCircle(end, 4, { ...attrs, fill: COLORS.background }, targetGroup);
}
