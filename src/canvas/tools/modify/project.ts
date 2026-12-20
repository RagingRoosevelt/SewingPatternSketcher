import { createSvgCircle, createSvgPath, fmtCoord } from '../../svg';
import { COLORS } from '../../styles';
import { BaseTool } from '../base';
import type { XY } from '../../../math/vector';
import type { ProjectionHost, ToolMouseEvent, ToolRenderContext } from '../types';

/** Picks geometry of the host application to project into the sketch as fixed references. */
export class ProjectTool extends BaseTool {
	readonly id = 'project' as const;
	host?: ProjectionHost;
	private candidate: readonly XY[] = [];

	/** Shows the geometry under the pointer, in sketch coordinates. A single position is a point. */
	setCandidate(points: readonly XY[]): void {
		this.candidate = points;
	}

	override shouldSnap(): boolean {
		return false;
	}

	override onMouseMove(e: ToolMouseEvent): void {
		this.host?.hover(e.client);
	}

	onMouseLeave(): void {
		this.cancel();
	}

	override onMouseDown(e: ToolMouseEvent): void {
		this.host?.pick(e.client, this.ctx.isConstructionMode);
	}

	override cancel(): void {
		this.candidate = [];
		this.host?.hover(null);
	}

	override renderPreview(ctx: ToolRenderContext): void {
		if (!this.candidate.length) return;
		const points = this.candidate.map(point => ctx.viewport.worldToScreen(point));
		if (points.length === 1) {
			createSvgCircle(points[0], 5, { fill: 'none', stroke: COLORS.selected, 'stroke-width': 2 }, ctx.targetGroup);
			return;
		}
		const path = points.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${fmtCoord(x)} ${fmtCoord(y)}`).join(' ');
		createSvgPath(
			path,
			{ fill: 'none', stroke: COLORS.selected, 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none' },
			ctx.targetGroup
		);
	}
}
