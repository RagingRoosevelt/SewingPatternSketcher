import { BaseTool } from '../base';
import type { SnapResult, ToolContext, ToolMouseEvent, ToolRenderContext } from '../types';
import { Vec2 } from '../../../math/vector';
import { isPointAttachedToCurve } from '../../../model/constraintLinks';
import { ToolPopup } from '../../../ui/tool-popup';
import { createSvgCircle, createSvgLine, createSvgPath, getArcSvgPath } from '../../svg';
import { applyDrawingLineStyle, COLORS, getPreviewStrokeAttrs } from '../../styles';
import { findLineDirectionSnap, type LineDirectionSnap } from '../../lineDirectionSnap';
import { findCommonTangent, tangentOrigins, type CommonTangentSnap, type TangentSnap } from '../../lineTangentSnap';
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

	// A new point picked on a round curve can slide to a common contact.
	// Keep its snap provisional until the second click. Existing points stay put.
	private start: string | SnapResult | null = null;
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
		if (this.start) {
			if (this.finishSegment(e) && this.start) e.raw.preventDefault();
			return;
		}

		const { sketch } = this.ctx;
		const { snap, world } = e;
		sketch.beginTransaction();
		if (snap?.type === 'circle' && snap.id && (!snap.feature || snap.feature.kind === 'quadrant')) {
			this.startSegment(snap, e.client, !!(snap.reference || snap.feature));
			return;
		}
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
		if (!this.start) return;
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
		const s1 = ctx.viewport.worldToScreen(geometry.start);
		const s2 = ctx.viewport.worldToScreen(end);
		if (typeof this.start !== 'string') {
			createSvgCircle(s1, 3, { fill: attrs.stroke, 'pointer-events': 'none' }, ctx.targetGroup);
		}
		createSvgLine(s1, s2, applyDrawingLineStyle(attrs, this.ctx.lineType), ctx.targetGroup);
		if (this.ctx.lineType === 'cutting_plane') renderCuttingPlaneMarks(s1, s2, String(attrs.stroke), ctx.targetGroup);
		if (inference) this.renderDirection(ctx, inference, s1, s2);
	}

	private renderDirection(
		ctx: ToolRenderContext,
		inference: LineDirectionSnap | CommonTangentSnap,
		start: Vec2,
		end: Vec2
	): void {
		const stroke = COLORS.objectSnapStroke;
		const highlight = { stroke, fill: 'none', 'stroke-width': 3, opacity: 0.75, 'pointer-events': 'none' };
		const screen = (p: Vec2) => ctx.viewport.worldToScreen(p);
		const highlightRound = (curve: TangentSnap['curve'], contact: Vec2) => {
			const center = screen(curve.center);
			const radius = curve.radius * ctx.viewport.zoom;
			if (curve.type === 'circle') createSvgCircle(center, radius, highlight, ctx.targetGroup);
			else
				createSvgPath(
					getArcSvgPath(center, screen(curve.start), screen(curve.end), radius, curve.clockwise),
					highlight,
					ctx.targetGroup
				);
			return contact.clone().sub(center).normalize().multiplyScalar(18);
		};
		if (inference.kind === 'commonTangent') {
			for (const [curve, contact] of [
				[inference.startCurve, start],
				[inference.endCurve, end],
			] as const) {
				const offset = highlightRound(curve, contact);
				createSvgCircle(
					contact,
					3,
					{ fill: COLORS.background, stroke, 'stroke-width': 1.5, 'pointer-events': 'none' },
					ctx.targetGroup
				);
				this.renderDirectionMarker(ctx, 'tangent', contact.clone().add(offset));
			}
			return;
		}
		let offset: Vec2;
		if (inference.kind === 'tangent') {
			offset = highlightRound(inference.curve, inference.contact === 'start' ? start : end);
		} else {
			const segment = ctx.sketch.lines.get(inference.lineId)?.toGeoCurve(ctx.sketch);
			if (!segment) return;
			createSvgLine(screen(segment.p1), screen(segment.p2), highlight, ctx.targetGroup);
			offset = new Vec2(14, -14);
		}
		this.renderDirectionMarker(ctx, inference.kind, end.clone().add(offset));
	}

	private renderDirectionMarker(ctx: ToolRenderContext, kind: LineDirectionSnap['kind'], pos: Vec2): void {
		const shape = {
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

	override cancel(): void {
		if (!this.start) return;
		this.ctx.sketch.rollbackTransaction();
		this.resetDrawing();
		this.ctx.requestRender();
	}

	private getStartPoint(): Vec2 | undefined {
		return typeof this.start === 'string' ? this.ctx.sketch.getPoint(this.start) : this.start?.worldPos;
	}

	private updateMeasurements(): void {
		const start = this.getStartPoint();
		if (!start || !this.lastPointer) return;
		const { start: from, end } = this.getSegmentGeometry(start, this.lastPointer.world, this.lastPointer.snap);
		this.popup.updateValueIfUnlocked('length', from.distanceTo(end));
		this.popup.updateValueIfUnlocked('angle', from.angleToPointDeg(end));
	}

	private getSegmentGeometry(start: Vec2, world: Vec2, snap: SnapResult | null) {
		if (this.ctx.isSnapModifierPressed) snap = null;
		const length = this.popup.isLocked('length') ? this.popup.getNumericValue('length') : undefined;
		const angle = this.popup.isLocked('angle') ? this.popup.getNumericValue('angle') : undefined;
		const canInfer = angle === undefined && this.ctx.isSnappingEnabled !== false && !this.ctx.isSnapModifierPressed;
		if (canInfer && length === undefined && this.start && typeof this.start !== 'string' && snap) {
			const common = findCommonTangent(this.ctx.sketch, this.start, snap, world, this.ctx.viewport.zoom);
			if (common) return { start: common.start, end: common.end, length, angle, inference: common, snap: null };
		}
		const inference = canInfer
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
		return { start, end, length, angle, inference, snap };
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

	private startSegment(point: string | SnapResult, client: Vec2, onTarget = false): void {
		this.start = point;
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
		const initial = this.getStartPoint();
		if (!initial || !this.start) return false;

		const { start, end, length, angle, inference, snap } = this.getSegmentGeometry(
			initial,
			pointer.world,
			pointer.snap
		);
		if (length !== undefined && length <= 0) return false;
		if (start.distanceTo(end) < 1e-9) return false;

		const { sketch } = this.ctx;
		if (inference?.kind === 'commonTangent') {
			sketch.withDeferredSolve(() => {
				const a = sketch.addPoint(start);
				const b = sketch.addPoint(end);
				const line = sketch.addLine(a.id, b.id, this.ctx.lineType);
				for (const [point, curve] of [
					[a, inference.startCurve],
					[b, inference.endCurve],
				] as const) {
					sketch.addPointOnCircleConstraint(point.id, curve.id);
					sketch.addTangentConstraint(line.id, curve.id);
				}
			});
			sketch.commitTransaction();
			this.resetDrawing();
			this.ctx.requestRender();
			return true;
		}
		const startId = typeof this.start === 'string' ? this.start : sketch.addPoint(start).id;
		if (typeof this.start !== 'string') this.ctx.applySnapConstraintIfNeeded?.(startId, this.start);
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
		this.start = null;
		this.origins = [];
		this.lastPointer = null;
		this.popup.hide();
		this.ctx.renderer.clearPreviews();
	}
}
