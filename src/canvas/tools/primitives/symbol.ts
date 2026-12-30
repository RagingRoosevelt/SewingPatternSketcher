import { BaseTool } from '../base';
import type { SnapResult, ToolMouseEvent, ToolRenderContext } from '../types';
import type { Vec2 } from '../../../math/vector';
import { createSvgLine } from '../../svg';
import { COLORS } from '../../styles';
import { VariationToolPanel } from '../../../ui/panels/tools';
import { showToast } from '../../../ui/toast';
import { dispatchToolModeChange } from '../modeChangeEvent';
import {
	addDart,
	addDoubleDart,
	addLineSymbol,
	addPointSymbol,
	SYMBOL_LABELS,
	type LineSymbolType,
	type PointSymbolType,
} from '../../../model/symbols';
import type { SketchDocument } from '../../../model/sketch';

export type SymbolMode = LineSymbolType | PointSymbolType;
/** The symbols the tool places, in toolbar and panel order. */
export const SYMBOL_MODES: readonly SymbolMode[] = [
	'grainline',
	'place_on_fold',
	'notch',
	'button',
	'buttonhole',
	'lengthen',
	'scissors',
];
const LINE_MODES: readonly SymbolMode[] = ['grainline', 'place_on_fold', 'buttonhole', 'lengthen'];

const CURVE_SNAPS = new Set(['line', 'circle', 'spline', 'ellipse']);
const curveOf = (snap: SnapResult | null) =>
	snap?.id && CURVE_SNAPS.has(snap.type) && !snap.id.startsWith('axis_') ? snap.id : undefined;

/** Default sizes follow the display unit: inch-friendly values for imperial units. */
const imperial = (sketch: SketchDocument) => ['in', 'ft', 'yd'].includes(sketch.displaySettings.unit);

/** Places pattern symbols (SYM-3 to SYM-8, SYM-12): two clicks for line symbols, one for point symbols. */
export class SymbolTool extends BaseTool {
	readonly id = 'symbol' as const;
	private mode: SymbolMode = 'grainline';
	private first: { pointId: string; world: Vec2 } | null = null;
	onStateChange?: () => void;

	constructor() {
		super();
		this.sidebarPanel = new VariationToolPanel<SymbolMode>({
			title: 'Pattern Symbol',
			description: 'Select a symbol:',
			dataAttribute: 'data-symbol-mode',
			cancelButtonId: 'btn-symbol-cancel-icon',
			modes: SYMBOL_MODES.map(id => ({ id, label: SYMBOL_LABELS[id], title: SYMBOL_LABELS[id], iconName: id })),
			getCurrentMode: () => this.mode,
			onSelectMode: mode => this.setMode(mode),
			onCancel: () => this.ctx?.setTool('select'),
			getHint: () => this.hint(),
			bindStateChange: cb => {
				this.onStateChange = cb;
			},
		});
	}

	get currentMode(): SymbolMode {
		return this.mode;
	}

	/** Chooses the symbol to place, from the panel or its toolbar button. */
	setMode(mode: SymbolMode): void {
		this.cancel();
		this.mode = mode;
		this.onStateChange?.();
		dispatchToolModeChange('symbol', mode);
	}

	private hint(): string {
		if (!LINE_MODES.includes(this.mode)) {
			return this.mode === 'button' ? 'Click to place a button.' : 'Click on an edge to place the symbol.';
		}
		if (this.mode === 'place_on_fold') {
			return this.first ? 'Click the other end of the fold on the edge.' : 'Click the start of the fold on an edge.';
		}
		return this.first ? 'Click the second end.' : 'Click the first end.';
	}

	/** An existing point the click landed on, or a new one attached to what it snapped to. */
	private pointAt(e: ToolMouseEvent): string {
		const { sketch } = this.ctx;
		if (e.snap?.type === 'point' && e.snap.id && sketch.points.has(e.snap.id)) return e.snap.id;
		const pt = sketch.addPoint(e.snap?.worldPos ?? e.world);
		this.ctx.applySnapConstraintIfNeeded?.(pt.id, e.snap);
		return pt.id;
	}

	override onMouseDown(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		if (!LINE_MODES.includes(this.mode)) {
			sketch.beginTransaction();
			const pointId = this.pointAt(e);
			const diameter = imperial(sketch) ? 15.875 : 15;
			addPointSymbol(sketch, this.mode as PointSymbolType, pointId, {
				curveId: curveOf(e.snap),
				...(this.mode === 'button' && { diameter }),
			});
			sketch.commitTransaction();
			this.ctx.requestRender();
			return;
		}
		if (!this.first) {
			sketch.beginTransaction();
			this.first = { pointId: this.pointAt(e), world: e.effectiveWorld };
			sketch.commitTransaction();
			this.onStateChange?.();
			this.ctx.requestRender();
			return;
		}
		sketch.beginTransaction();
		const p2 = this.pointAt(e);
		if (p2 === this.first.pointId) {
			sketch.commitTransaction();
			return;
		}
		const symbol = addLineSymbol(sketch, this.mode as LineSymbolType, this.first.pointId, p2);
		if (symbol.type === 'place_on_fold') {
			// The bracket stands inside the piece: on the side of the sketch's middle.
			const box = sketch.getBoundingBox();
			const a = sketch.points.get(this.first.pointId)!;
			const b = sketch.points.get(p2)!;
			if (box) {
				const [cx, cy] = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2];
				const left = -(b.y - a.y) * (cx - a.x) + (b.x - a.x) * (cy - a.y);
				symbol.side = left >= 0 ? 1 : -1;
			}
		}
		sketch.commitTransaction();
		this.first = null;
		this.onStateChange?.();
		this.ctx.requestRender();
	}

	override renderPreview(ctx: ToolRenderContext): void {
		if (ctx.snap)
			this.ctx.renderer.renderSnapIndicator(ctx.snap.screenPos, ctx.snap.feature?.kind ?? ctx.snap.type, false);
		if (!this.first) return;
		const start = ctx.viewport.worldToScreen(this.first.world);
		createSvgLine(
			start,
			ctx.snap?.screenPos ?? ctx.cursorScreen,
			{ stroke: COLORS.objectSnapStroke, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'pointer-events': 'none' },
			ctx.targetGroup
		);
	}

	override isBusy(): boolean {
		return this.first !== null;
	}

	override cancel(): void {
		this.first = null;
		this.onStateChange?.();
	}
}

/** Places darts (SYM-9, SYM-9c). One tool class, two toolbar buttons. */
export class DartTool extends BaseTool {
	readonly id: 'dart' | 'dart_double';
	private first: { world: Vec2; edgeId?: string } | null = null;

	readonly double: boolean;

	constructor(double: boolean) {
		super();
		this.double = double;
		this.id = double ? 'dart_double' : 'dart';
	}

	private intake(): number {
		return imperial(this.ctx.sketch) ? 25.4 : 25;
	}

	override onMouseDown(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		const world = e.snap?.worldPos ?? e.world;
		if (!this.first) {
			const edgeId = e.snap?.type === 'line' ? curveOf(e.snap) : undefined;
			this.first = { world, edgeId };
			this.ctx.requestRender();
			return;
		}
		const dart = this.double
			? addDoubleDart(sketch, this.first.world, world, this.intake())
			: addDart(sketch, this.first.world, world, this.intake(), this.first.edgeId);
		if (!dart) {
			showToast(
				this.first.edgeId
					? 'The dart does not fit on that edge: put its apex over the edge, away from the ends.'
					: 'Click the apex away from the first point.'
			);
		}
		this.first = null;
		this.ctx.requestRender();
	}

	override renderPreview(ctx: ToolRenderContext): void {
		if (ctx.snap)
			this.ctx.renderer.renderSnapIndicator(ctx.snap.screenPos, ctx.snap.feature?.kind ?? ctx.snap.type, false);
		if (!this.first) return;
		createSvgLine(
			ctx.viewport.worldToScreen(this.first.world),
			ctx.snap?.screenPos ?? ctx.cursorScreen,
			{ stroke: COLORS.objectSnapStroke, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'pointer-events': 'none' },
			ctx.targetGroup
		);
	}

	override isBusy(): boolean {
		return this.first !== null;
	}

	override cancel(): void {
		this.first = null;
	}
}
