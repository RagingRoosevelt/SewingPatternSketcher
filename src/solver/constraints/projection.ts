import type { JacobianEntry } from '../types';
import { BaseConstraint } from './base';
import { renderPointBadge, type ConstraintRenderContext } from './renderContext';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';

/** Where a projection comes from (PCE-15): another piece's element, seen through a ghost. */
export interface ProjectionSource {
	pieceId: string;
	/** The projected element in the source piece. */
	entityId: string;
	/** The ghost it was picked on; while that ghost exists the projection follows it. */
	ghostId?: string;
	/** The ghost's placement in this piece's frame, kept for when the ghost is gone. */
	placement: { x: number; y: number; rotation: number };
	/** For display: the source piece's name and the element, as last seen. */
	pieceName: string;
	entityLabel: string;
}

/**
 * The link holding projected geometry where its source is (PCE-15). The geometry is this piece's
 * own; its points are fixed (as Fix holds a point) at the source's positions, and a circle's
 * radius is held too, so the solver never moves it and refuses what would. Deleting the link
 * frees the geometry where it is. The source is resolved outside the solver (model/projections);
 * when it is gone the link is unlinked and the geometry keeps its last shape.
 */
export class ProjectionConstraint extends BaseConstraint {
	/** The projected element in this piece. */
	targetId: string;
	/** The points held, in the order of the source element's defining points. */
	pointIds: string[];
	/** A projected circle's own radius, held at targetRadius; an arc's follows its held points. */
	circleId?: string;
	targetRadius?: number;
	source: ProjectionSource;
	/** Set when the source piece or element no longer exists. */
	unlinked?: boolean;
	/** The line type the link last gave its geometry: it follows the source's. */
	lineType?: string;
	/** Set when the piece changed the geometry's line type: it no longer follows the source's. */
	ownLineType?: true;

	constructor(
		id: string,
		targetId: string,
		pointIds: string[],
		source: ProjectionSource,
		circle?: { id: string; radius: number }
	) {
		super(id, 'projected', 'Projected', [...new Set([targetId, ...pointIds])], 1, false, false);
		this.targetId = targetId;
		this.pointIds = pointIds;
		this.source = source;
		if (circle) {
			this.circleId = circle.id;
			this.targetRadius = circle.radius;
		}
		this.name = this.displayName;
	}

	get displayName(): string {
		return this.unlinked
			? `Unlinked projection (was ${this.source.pieceName})`
			: `Projected from ${this.source.pieceName}`;
	}

	override getEquationsCount(): number {
		return this.circleId ? 1 : 0;
	}

	override evaluate(paramMap: Map<string, number>): number[] {
		if (!this.circleId) return [];
		const r = paramMap.get(`${this.circleId}.r`) ?? this.targetRadius!;
		return [(r - this.targetRadius!) * this.weight];
	}

	override jacobian(paramIndices: Map<string, number>, baseRow: number): JacobianEntry[] {
		const res: JacobianEntry[] = [];
		if (this.circleId) this.addJacobianEntry(res, paramIndices, `${this.circleId}.r`, baseRow, this.weight);
		return res;
	}

	override render(ctx: ConstraintRenderContext): void {
		const at = this.pointIds[0];
		if (at)
			renderPointBadge(ctx, this.id, at, this.unlinked ? 'projected_unlinked' : 'projected', { dx: -12, dy: -12 });
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: () => this.displayName,
			iconName: 'project',
			rows: [
				{ label: 'From', getValue: () => `${this.source.pieceName} · ${this.source.entityLabel}` },
				{
					label: 'Link',
					getValue: () =>
						this.unlinked ? 'Unlinked: its source was removed; it keeps its last shape' : 'Follows its source',
				},
			],
			checkboxes: [
				{
					id: `projected-line-type-${this.id}`,
					label: 'Line type follows the source',
					// A point has no line type.
					isVisible: () => !(this.pointIds.length === 1 && this.targetId === this.pointIds[0]),
					isChecked: () => !this.ownLineType,
					onChange: (follows, context) => {
						context.sketch.pushHistory(false);
						if (follows) {
							// The next refresh (model/projections) gives it the source's type again.
							delete this.ownLineType;
							delete this.lineType;
						} else this.ownLineType = true;
						context.sketch.notify();
					},
				},
			],
		});
	}
}
