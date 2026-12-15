import { BaseTool } from '../base';
import type { SnapResult, ToolContext, ToolMouseEvent, ToolRenderContext } from '../types';
import { Vec2 } from '../../../math/vector';
import { isPointAttachedToCurve } from '../../../model/constraintLinks';
import { ToolPopup } from '../../../ui/tool-popup';
import { createSvgCircle, createSvgLine, createSvgPath, getArcSvgPath } from '../../svg';
import { applyDrawingLineStyle, COLORS, getPreviewStrokeAttrs } from '../../styles';
import { findLineDirectionSnap, type LineDirectionSnap } from '../../lineDirectionSnap';
import { tangentOrigins } from '../../lineTangentSnap';
import { renderCuttingPlaneMarks } from '../../cuttingPlane';

type LineField = 'length' | 'angle';
type LinePointer = Pick<ToolMouseEvent, 'world' | 'snap' | 'client'>;

export class LineTool extends BaseTool {
	readonly id = 'line' as const;
	readonly rendersSnapIndicator = true;
	readonly popup = new ToolPopup<LineField>({
		className: 'line-popup',
		fields: [
			{ id: 'length', label: 'Length', type: 'dimension', unit: 'mm', lockable: true, defaultValue: 0 },
			{ id: 'angle', label: 'Angle', type: 'dimension', unit: '°', lockable: true, defaultValue: 0 },
		],
		onKeyDown: e => this.onKeyDown(e),
	});

	private startPointId: string | null = null;
	private startOnTarget = false;
	private origins: ReturnType<typeof tangentOrigins> = [];
	private lastPointer: LinePointer | null = null;

	override activate(ctx: ToolContext): void {
		super.activate(ctx);
		this.popup.setSketch(ctx.sketch);
		const update = () => {
			this.updateMeasurements();
			ctx.requestRender();
		};
		this.popup.onChange = update;
		this.popup.onLockChange = update;
		this.popup.onCancel = () => ctx.setTool('select');
	}

	override onMouseDown(e: ToolMouseEvent): void {
		if (this.startPointId) {
			if (this.finishSegment(e) && this.startPointId) e.raw.preventDefault();
			return;
		}

		const { sketch } = this.ctx;
		const { snap, world } = e;
		sketch.beginTransaction();
		let startId: string;
		if (snap?.type === 'point' && snap.id && sketch.points.has(snap.id)) {
			startId = snap.id;
		} else {
			startId = sketch.addPoint(snap?.worldPos ?? world).id;
			this.ctx.applySnapConstraintIfNeeded?.(startId, snap);
		}
		this.startSegment(startId, e.client, !!(snap?.reference || snap?.feature));
	}

	override onMouseMove(e: ToolMouseEvent): void {
		if (!this.startPointId) return;
		this.lastPointer = e;
		this.updateMeasurements();
		this.popup.updatePosition(e.client);
	}

	override onKeyDown(e: KeyboardEvent): boolean | void {
		if (e.key !== 'Enter' || !this.lastPointer) return;
		e.preventDefault();
		e.stopPropagation();
		this.finishSegment(this.lastPointer);
		return true;
	}

	override renderPreview(ctx: ToolRenderContext): void {
		const start = this.getStartPoint();
		const geometry = start && this.getSegmentGeometry(start, ctx.cursorWorld, ctx.snap);
		const snap = geometry ? geometry.snap : ctx.snap;
		if (snap) this.ctx.renderer.renderSnapIndicator(snap.screenPos, snap.feature?.kind ?? snap.type, false);
		if (!start || !geometry) return;
		const { end, inference } = geometry;
		const attrs = getPreviewStrokeAttrs(ctx.isConstruction, false, true);
		const s1 = ctx.viewport.worldToScreen(start);
		const s2 = ctx.viewport.worldToScreen(end);
		createSvgLine(s1, s2, applyDrawingLineStyle(attrs, this.ctx.lineType), ctx.targetGroup);
		if (this.ctx.lineType === 'cutting_plane') renderCuttingPlaneMarks(s1, s2, String(attrs.stroke), ctx.targetGroup);
		if (inference) this.renderDirection(ctx, inference, s1, s2);
	}

	private renderDirection(ctx: ToolRenderContext, inference: LineDirectionSnap, start: Vec2, end: Vec2): void {
		const stroke = COLORS.objectSnapStroke;
		const highlight = { stroke, fill: 'none', 'stroke-width': 3, opacity: 0.75, 'pointer-events': 'none' };
		const screen = (p: Vec2) => ctx.viewport.worldToScreen(p);
		const offset = new Vec2(14, -14);
		if (inference.kind === 'tangent') {
			const { curve } = inference;
			const center = screen(curve.center);
			const contact = inference.contact === 'start' ? start : end;
			offset.subVectors(contact, center).normalize().multiplyScalar(18);
			const radius = curve.radius * ctx.viewport.zoom;
			if (curve.type === 'circle') createSvgCircle(center, radius, highlight, ctx.targetGroup);
			else
				createSvgPath(
					getArcSvgPath(center, screen(curve.start), screen(curve.end), radius, curve.clockwise),
					highlight,
					ctx.targetGroup
				);
		} else {
			const segment = ctx.sketch.lines.get(inference.lineId)?.toGeoCurve(ctx.sketch);
			if (!segment) return;
			createSvgLine(screen(segment.p1), screen(segment.p2), highlight, ctx.targetGroup);
		}
		const shape = {
			parallel: 'M-5 5 L0 -5 M0 5 L5 -5',
			perpendicular: 'M-6 5 H6 M0 5 V-6',
			tangent: 'M-7 -5 H7 M0 -5 a5 5 0 1 0 0 10 a5 5 0 1 0 0 -10',
		}[inference.kind];
		const attrs = {
			transform: `translate(${end.x + offset.x} ${end.y + offset.y})`,
			'pointer-events': 'none',
			'stroke-linecap': 'round',
			fill: 'none',
		};
		createSvgPath(shape, { ...attrs, stroke: COLORS.background, 'stroke-width': 3.5 }, ctx.targetGroup);
		createSvgPath(shape, { ...attrs, stroke, 'stroke-width': 1.5 }, ctx.targetGroup);
	}

	override cancel(): void {
		if (!this.startPointId) return;
		this.ctx.sketch.rollbackTransaction();
		this.resetDrawing();
		this.ctx.requestRender();
	}

	private getStartPoint(): Vec2 | undefined {
		return this.startPointId ? this.ctx.sketch.getPoint(this.startPointId) : undefined;
	}

	private updateMeasurements(): void {
		const start = this.getStartPoint();
		if (!start || !this.lastPointer) return;
		const { end } = this.getSegmentGeometry(start, this.lastPointer.world, this.lastPointer.snap);
		this.popup.updateValueIfUnlocked('length', start.distanceTo(end));
		this.popup.updateValueIfUnlocked('angle', start.angleToPointDeg(end));
	}

	private getSegmentGeometry(start: Vec2, world: Vec2, snap: SnapResult | null) {
		if (this.ctx.isSnapModifierPressed) snap = null;
		const length = this.popup.isLocked('length') ? this.popup.getNumericValue('length') : undefined;
		const angle = this.popup.isLocked('angle') ? this.popup.getNumericValue('angle') : undefined;
		const inference =
			angle === undefined && this.ctx.isSnappingEnabled !== false && !this.ctx.isSnapModifierPressed
				? findLineDirectionSnap(this.ctx.sketch, this.ctx.viewport, start, world, snap, length, this.origins)
				: null;
		let end: Vec2;
		if (inference) {
			end = inference.end;
			snap = snap?.type === 'line' ? { ...snap, worldPos: end, screenPos: this.ctx.viewport.worldToScreen(end) } : null;
		} else {
			end = this.resolveEnd(start, world, snap, length, angle);
			if (snap && end.distanceTo(snap.worldPos) >= 1e-6) snap = null;
		}
		return { end, length, angle, inference, snap };
	}

	private resolveEnd(start: Vec2, world: Vec2, snap: SnapResult | null, length?: number, angle?: number) {
		const target = snap?.worldPos ?? world;
		if (angle !== undefined) {
			const radians = (angle * Math.PI) / 180;
			const direction = Vec2.fromPolar(1, radians);
			return start.clone().addScaledVector(direction, length ?? start.distanceTo(target));
		}

		const snapped = this.ctx.getAxisSnappedWorldPos?.(start, target, snap).pos ?? target;
		if (length === undefined) return snapped;
		const direction =
			new Vec2().subVectors(snapped, start).normalizeOrNull(1e-9) ??
			new Vec2().subVectors(world, start).normalizeOrNull(1e-9) ??
			new Vec2(1, 0);
		return start.clone().addScaledVector(direction, length);
	}

	private startSegment(pointId: string, client: Vec2, onTarget = false): void {
		this.startPointId = pointId;
		this.startOnTarget = onTarget;
		this.lastPointer = { world: this.getStartPoint()!, snap: null, client };
		this.origins = tangentOrigins(this.ctx.sketch, this.lastPointer.world);
		this.popup.resetField('length', 0);
		this.popup.resetField('angle', 0);
		if (this.popup.isOpen()) {
			this.popup.updatePosition(client);
			this.popup.focus('length');
		} else {
			this.popup.show(client);
		}
	}

	private finishSegment(pointer: LinePointer): boolean {
		const start = this.getStartPoint();
		const startId = this.startPointId;
		if (!start || !startId) return false;

		const { end, length, angle, inference, snap } = this.getSegmentGeometry(start, pointer.world, pointer.snap);
		if (length !== undefined && length <= 0) return false;
		if (start.distanceTo(end) < 1e-9) return false;

		const { sketch } = this.ctx;
		const hitAxis = snap?.type === 'line' && (snap.id === 'axis_x' || snap.id === 'axis_y');
		const hitPrimitive =
			snap?.type === 'point'
				? !!snap.reference ||
					(!!snap.id && snap.id !== 'origin' && snap.id !== startId && isPointAttachedToCurve(sketch, snap.id))
				: !!snap && !hitAxis && snap.type !== 'grid';
		let endId: string;
		if (snap?.type === 'point' && snap.id && snap.id !== startId && sketch.points.has(snap.id)) {
			endId = snap.id;
		} else {
			endId = sketch.addPoint(end).id;
			this.ctx.applySnapConstraintIfNeeded?.(endId, snap);
		}

		const line = sketch.addLine(startId, endId, this.ctx.lineType);
		if (angle !== undefined) {
			this.constrainAngle(line.id, angle);
		} else if (inference) {
			if (inference.kind === 'tangent') {
				const contact = inference.contact === 'start' ? startId : endId;
				sketch.withDeferredSolve(() => {
					sketch.addPointOnCircleConstraint(contact, inference.curve.id);
					sketch.addTangentConstraint(line.id, inference.curve.id);
				});
			} else if (inference.kind === 'parallel') sketch.addParallelConstraint(inference.lineId, line.id);
			else sketch.addPerpendicularConstraint(inference.lineId, line.id);
		} else if (!this.ctx.isSnapModifierPressed) {
			// Inferring a near-axis direction must not move a snapped feature.
			const alreadyAligned = Math.abs(end.x - start.x) < 1e-9 || Math.abs(end.y - start.y) < 1e-9;
			if (alreadyAligned || (!this.startOnTarget && !snap?.reference && !snap?.feature && snap?.type !== 'point')) {
				this.ctx.applyAutoOrientationConstraint?.(startId, endId);
			}
		}
		if (length !== undefined) {
			const constraint = sketch.addDistanceConstraint(startId, endId, length);
			const expression = this.popup.getExpression('length');
			if (constraint && expression) constraint.expression = expression;
		}
		sketch.commitTransaction();

		if (hitPrimitive || (inference?.kind === 'tangent' && inference.contact === 'end')) {
			this.resetDrawing();
		} else {
			sketch.beginTransaction();
			this.startSegment(endId, pointer.client);
		}
		this.ctx.requestRender();
		return true;
	}

	private constrainAngle(lineId: string, angle: number): void {
		// The angle dimension stores the magnitude and rotation direction separately.
		const turns = Math.round(angle / 360);
		const heading = angle - turns * 360;
		const sign = heading < 0 ? -1 : 1;
		const constraint = this.ctx.sketch.addAngleConstraint('axis_x', lineId, Math.abs(heading), undefined, 1, 1, sign);
		const expression = this.popup.getExpression('angle');
		if (!constraint || !expression) return;
		const wrapped = turns ? `(${expression}) - (${turns * 360})` : expression;
		constraint.expression = sign < 0 ? `-(${wrapped})` : wrapped;
	}

	private resetDrawing(): void {
		this.startPointId = null;
		this.origins = [];
		this.lastPointer = null;
		this.popup.hide();
		this.ctx.renderer.clearPreviews();
	}
}
