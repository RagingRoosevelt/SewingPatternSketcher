import { layerAxes, selectedSizedIds, sizeMenuEntries } from '../ui/panels/sizeMembership';
import { closeSelectMenu, elementLabel, showSelectMenu, type MenuEntry } from '../ui/selectOtherMenu';
import { canBeReference, setDimensionReference } from '../ui/dimensionReference';
import type { SketchDocument } from '../model/sketch';
import type { SketchSnapshot } from '../model/history';
import { DEFAULT_ZOOM } from '../constants';
import type { Viewport } from './viewport';
import type { RenderOptions, SVGRenderer } from './renderer';
import { AABB, getCurveBoundingBoxes } from '../math/aabb';
import { ORIGIN, Vec2 } from '../math/vector';
import type {
	DistanceConstraint,
	RadiusConstraint,
	AngleConstraint,
	PointToLineDistanceConstraint,
	OffsetConstraint,
} from '../solver/constraints';
import type { IConstraint } from '../solver/types';
import { SketchArc, SketchCircle, SketchLine, type ISketchPrimitive } from '../model/types';
import { isRoundCurveLineType, type AuxiliaryLineType, type EditableLineType } from '../model/lineTypes';
import { showToast } from '../ui/toast';
import { renderAlignment } from './snapPreview';
import { HighlightManager } from './highlightManager';
import {
	applyAutoOrientation,
	applySnapConstraint,
	computeAxisSnappedWorldPos,
	findSnapTarget,
	type SnapReferences,
} from './snapping';
import {
	findArcNear,
	findCircleNear,
	findAllSelectableNear,
	findConstraintNear,
	findEllipseNear,
	findEllipticalArcNear,
	findLineNear,
	findPointNear,
	findSplineNear,
	findTrimTargetNear,
} from './hitTesting';

import {
	type ToolType,
	type SnapResult,
	type ITool,
	type ToolContext,
	type ToolMouseEvent,
	type ToolRenderContext,
	isConstraintTool,
	isDrawingPrimitiveTool,
	createToolMap,
	ImageTool,
	ProjectTool,
	SymbolTool,
	ConstraintTool,
	SelectTool,
	type SelectInteractionHost,
	type ProjectionHost,
} from './tools';
export * from './tools';

const TOOL_KEY_SHORTCUTS: Readonly<Record<string, ToolType>> = {
	KeyV: 'select',
	KeyL: 'line',
	KeyR: 'rectangle',
	KeyG: 'polygon',
	KeyP: 'point',
	KeyC: 'circle',
	KeyA: 'arc',
	KeyE: 'ellipse',
	KeyS: 'slot',
	KeyT: 'trim',
	KeyB: 'break',
	KeyM: 'mirror',
	KeyO: 'offset',
	KeyH: 'horizontal_vertical',
	KeyD: 'dimension',
	KeyI: 'coincident',
	KeyF: 'fixed',
	KeyU: 'project',
};

function isEditableElement(el: HTMLElement | null | undefined): boolean {
	if (!el) return false;
	return Boolean(
		(typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement) ||
			(typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement) ||
			el.tagName === 'INPUT' ||
			el.tagName === 'TEXTAREA' ||
			el.tagName === 'SELECT' ||
			el.isContentEditable
	);
}

function supportsAuxiliaryLineType(primitive: ISketchPrimitive, type: AuxiliaryLineType): boolean {
	return (
		primitive instanceof SketchLine ||
		type === 'construction' ||
		(isRoundCurveLineType(type) && (primitive instanceof SketchArc || primitive instanceof SketchCircle))
	);
}

/** What the canvas is drawn with: the tool's own options over the spline handles and region hover. */
const renderOptionsOf = (
	tool: ToolType,
	regionHoverPoint: Vec2 | null,
	instance?: { getRenderOptions?: () => RenderOptions } | null
): RenderOptions => ({
	showSplineHandles: isConstraintTool(tool),
	regionHoverPoint,
	...(instance?.getRenderOptions?.() ?? {}),
});

export class CanvasInteraction implements SelectInteractionHost {
	svg: SVGSVGElement;
	sketch: SketchDocument;
	viewport: Viewport;
	renderer: SVGRenderer;
	readonly highlightManager: HighlightManager;

	activeTool: ToolType = 'select';
	private lineModeEnabled = false;
	private constructionLineType: AuxiliaryLineType = 'construction';
	private inactiveSelectionMode?: { type: AuxiliaryLineType; ids: Set<string> };

	private get drawingLineType(): EditableLineType {
		return this.lineModeEnabled ? this.constructionLineType : 'solid';
	}

	get isConstructionMode(): boolean {
		const type = this.drawingLineType;
		return type === 'construction' || type === 'centerline';
	}

	// Dragging point state
	isDraggingPoint = false;
	draggedPointId: string | null = null;
	dragPointStartWorld: Vec2 | null = null;

	// Dragging curve primitive state (line, circle, arc, ellipse, elliptical_arc, spline)
	curveDragState: {
		primitive: ISketchPrimitive;
		startWorld: Vec2;
		initialPoints: Map<string, Vec2>;
	} | null = null;

	// Dragging constraint state
	isDraggingConstraint = false;
	draggedConstraintId: string | null = null;
	dragConstraintStartScreen: Vec2 | null = null;

	// Box selection state
	isBoxSelecting = false;
	boxSelectStartScreen: Vec2 | null = null;
	boxSelectCurrentScreen: Vec2 | null = null;
	boxSelectShift = false;
	boxSelectImageId: string | null = null;
	pendingExclusiveSelection: {
		id: string;
		type: 'point' | 'line' | 'circle' | 'arc' | 'ellipse' | 'elliptical_arc' | 'spline' | 'text' | 'constraint';
	} | null = null;

	// Dragging history snapshot
	preDragSnapshot: SketchSnapshot | null = null;
	hasDragged = false;

	// Viewport panning state
	private isPanning = false;
	/** The canvas's place on the page, measured once rather than on every pointer event. */
	private svgRect: DOMRect | null = null;
	/** The full render due once the view stops moving (see moveView). */
	private settleTimer: ReturnType<typeof setTimeout> | null = null;
	/** Where a right press started: released in place, it opens the Select menu instead of panning. */
	private rightPressAt: Vec2 | null = null;
	private isSpacePressed = false;
	private readonly isMac =
		typeof navigator !== 'undefined' &&
		((navigator as any).userAgentData?.platform === 'macOS' ||
			/Mac|iPod|iPhone|iPad/.test(navigator.platform) ||
			/Macintosh/.test(navigator.userAgent));
	private isSnapModifierPressed = false;
	lastMouseScreen: Vec2 = ORIGIN;
	private regionHoverPoint: Vec2 | null = null;
	snapReferences?: SnapReferences;

	private isSnapModifier(e: MouseEvent | KeyboardEvent): boolean {
		return this.isMac ? e.metaKey : e.ctrlKey;
	}

	// Double click tracking
	private lastClickTime = 0;
	private lastClickPos: Vec2 = ORIGIN;
	private lastDoubleClickedTime = 0;

	// Dimension edit callback
	onEditDimension?: (
		constraint:
			| DistanceConstraint
			| RadiusConstraint
			| AngleConstraint
			| PointToLineDistanceConstraint
			| OffsetConstraint,
		screenPos: Vec2,
		isNew?: boolean
	) => boolean | void;
	onToolChange?: (tool: ToolType) => void;
	onReplaceImage?: (id: string) => void;
	onConfirmConstraintDelete?: (constraints: IConstraint[]) => Promise<'delete-geometry' | 'keep-geometry' | 'cancel'>;
	/** Asks before an edit removes elements other pieces project (PCE-15); true to go ahead. */
	confirmProjectedRemoval?: (ids: Iterable<string>) => boolean;
	onConstructionChange?: (isActive: boolean, type: AuxiliaryLineType) => void;
	isSnappingEnabled = true;
	onSnappingChange?: (active: boolean) => void;
	onViewportChange?: () => void;
	sidebar?: any;
	textRotationDragState: { textId: string; centerWorld: Vec2 } | null = null;
	textDragState: { textId: string; startWorld: Vec2; initialPoints: Map<string, Vec2> } | null = null;

	gizmoDragState: {
		axis: 1 | 2;
		startMouseWorld: Vec2;
		centroidWorld: Vec2;
		u: Vec2;
		startDistance: number;
		constraintId?: string;
	} | null = null;

	readonly tools: Map<ToolType, ITool>;
	activeToolInstance: ITool | null = null;
	private isSettingTool = false;
	private toolContext?: ToolContext;

	isDrawingSpline(): boolean {
		return this.activeTool === 'spline' && Boolean(this.activeToolInstance?.isBusy?.());
	}

	canUndoSplinePoint(): boolean {
		return this.activeToolInstance?.canUndoPoint?.() ?? false;
	}

	canRedoSplinePoint(): boolean {
		return this.activeToolInstance?.canRedoPoint?.() ?? false;
	}

	undoSplinePoint(): boolean {
		return this.activeToolInstance?.undoPoint?.() ?? false;
	}

	undoSketch(): boolean {
		if (!this.sketch.undo()) return false;
		if (this.activeToolInstance?.shouldExitOnUndo?.(this.sketch)) {
			this.setTool('select');
		} else {
			this.render();
		}
		return true;
	}

	redoSplinePoint(): boolean {
		return this.activeToolInstance?.redoPoint?.() ?? false;
	}

	createToolContext(): ToolContext {
		if (this.toolContext) return this.toolContext;
		const self = this;
		const useReferences = () => isConstraintTool(this.activeTool) && this.activeTool !== 'fixed';
		this.toolContext = {
			get sketch() {
				return self.sketch;
			},
			get viewport() {
				return self.viewport;
			},
			get renderer() {
				return self.renderer;
			},
			get svg() {
				return self.svg;
			},
			get isConstructionMode() {
				return self.isConstructionMode;
			},
			get lineType() {
				return self.drawingLineType;
			},
			requestRender: () => this.render(),
			setTool: (tool: ToolType) => this.setTool(tool),
			setCursor: (cursor: string) => {
				this.svg.style.cursor = cursor;
			},
			showToast: (msg: string) => showToast(msg),
			onEditDimension: (c, screenPos, isNew) => this.onEditDimension?.(c, screenPos, isNew),
			get onConfirmConstraintDelete() {
				return self.onConfirmConstraintDelete;
			},
			confirmProjectedRemoval: ids => self.confirmProjectedRemoval?.(ids) ?? true,
			findSnap: (screen: Vec2, excludePointId?: string, allowGrid = true) =>
				this.findSnap(screen, excludePointId, allowGrid),
			findPointNear: (screen, thresholdPx) =>
				findPointNear(
					this.sketch,
					this.viewport,
					screen,
					thresholdPx,
					undefined,
					useReferences() ? (this.snapReferences?.vertices ?? this.sketch.points.references.values()) : undefined
				),
			findLineNear: (screen, thresholdPx, includeAxes) =>
				findLineNear(
					this.sketch,
					this.viewport,
					screen,
					this.activeTool,
					thresholdPx,
					includeAxes,
					useReferences() || this.activeTool === 'mirror' || this.activeTool === 'offset'
				),
			findCircleNear: (screen, thresholdPx) =>
				findCircleNear(this.sketch, this.viewport, screen, thresholdPx, useReferences()),
			findArcNear: (screen, thresholdPx) =>
				findArcNear(this.sketch, this.viewport, screen, thresholdPx, useReferences()),
			findEllipseNear: (screen, thresholdPx) => findEllipseNear(this.sketch, this.viewport, screen, thresholdPx),
			findEllipticalArcNear: (screen, thresholdPx) =>
				findEllipticalArcNear(this.sketch, this.viewport, screen, thresholdPx),
			findSplineNear: (screen, thresholdPx) =>
				findSplineNear(this.sketch, this.viewport, screen, thresholdPx, useReferences()),
			findConstraintNear: (screen, thresholdPx) => findConstraintNear(this.sketch, this.viewport, screen, thresholdPx),
			toGeoCurve: (type, id) => this.sketch.toGeoCurve(id, type),
			findTrimTarget: (screen, thresholdPx) => findTrimTargetNear(this.sketch, this.viewport, screen, thresholdPx),
			applySnapConstraintIfNeeded: (pointId: string, snap: SnapResult | null) =>
				this.applySnapConstraintIfNeeded(pointId, snap),
			applyAutoOrientationConstraint: (p1Id: string, p2Id: string) => this.applyAutoOrientationConstraint(p1Id, p2Id),
			getAxisSnappedWorldPos: (startPos, targetPos, snap) => this.getAxisSnappedWorldPos(startPos, targetPos, snap),
			get isSnapModifierPressed() {
				return self.isSnapModifierPressed;
			},
			get isSnappingEnabled() {
				return self.isSnappingEnabled;
			},
			get highlightManager() {
				return self.highlightManager;
			},
		};
		return this.toolContext;
	}

	private computeToolSnap(screen: Vec2): SnapResult | null {
		const snapMode = this.activeToolInstance?.shouldSnap ? this.activeToolInstance.shouldSnap() : true;
		if (snapMode === false) return null;
		return this.findSnap(screen, undefined, snapMode !== 'no-grid');
	}

	createToolMouseEvent(e: MouseEvent): ToolMouseEvent {
		const screen = this.getScreenPos(e);
		const world = this.viewport.screenToWorld(screen);
		const snap = this.computeToolSnap(screen);
		return {
			raw: e,
			screen,
			client: new Vec2(e.clientX, e.clientY),
			world,
			snap,
			effectiveWorld: snap ? snap.worldPos : world,
			effectiveScreen: snap ? snap.screenPos : screen,
		};
	}

	createToolRenderContext(screen: Vec2, world: Vec2, snap: SnapResult | null): ToolRenderContext {
		return {
			viewport: this.viewport,
			sketch: this.sketch,
			targetGroup: this.renderer.previewGroup,
			cursorScreen: screen,
			cursorWorld: world,
			snap,
			isConstruction: this.isConstructionMode,
		};
	}

	updateToolPreview(): void {
		this.renderer.clearPreviews();
		if (this.activeTool !== 'select' && this.activeToolInstance) {
			const screen = this.lastMouseScreen;
			const world = this.viewport.screenToWorld(screen);
			const snap = isDrawingPrimitiveTool(this.activeTool) ? this.computeToolSnap(screen) : null;
			const ctx = this.createToolRenderContext(screen, world, snap);
			this.activeToolInstance.renderPreview?.(ctx);
			if (snap && !this.activeToolInstance.rendersSnapIndicator) {
				if (snap.alignment) renderAlignment(ctx, snap);
				else this.renderer.renderSnapIndicator(snap.screenPos, snap.feature?.kind ?? snap.type, false);
			}
		}
	}

	constructor(svg: SVGSVGElement, sketch: SketchDocument, viewport: Viewport, renderer: SVGRenderer) {
		this.svg = svg;
		this.sketch = sketch;
		this.viewport = viewport;
		this.renderer = renderer;
		this.highlightManager = new HighlightManager(this.svg, () => this.createToolContext());
		this.tools = createToolMap(id => this.onReplaceImage?.(id));

		this.bindEvents();
		this.sketch.onChange(() => {
			this.updateConstructionState();
		});
		this.setTool(this.activeTool);
	}

	get selectedImageId(): string | null {
		return this.activeToolInstance instanceof ImageTool ? this.activeToolInstance.imageId : null;
	}

	get projectTool(): ProjectTool {
		return this.tools.get('project') as ProjectTool;
	}

	get symbolTool(): SymbolTool {
		return this.tools.get('symbol') as SymbolTool;
	}

	/** Without a host there is nothing to project, so the tool stays unavailable. */
	setProjectionHost(host: ProjectionHost): void {
		this.projectTool.host = host;
	}

	selectImage(id: string): void {
		const tool = this.tools.get('image');
		if (!(tool instanceof ImageTool) || !this.sketch.images.has(id)) return;
		this.sketch.clearSelection();
		tool.imageId = id;
		this.setTool('image');
	}

	setTool(tool: ToolType): void {
		if (this.isSettingTool) return;
		if (tool === 'project' && !(this.projectTool.host?.available?.() ?? !!this.projectTool.host)) return;
		if (tool === 'distance') {
			const { circleIds, arcIds, pointIds, lineIds } = this.sketch.selection;
			const radialIds = [...circleIds, ...arcIds];
			if (
				(!lineIds.size &&
					!pointIds.size &&
					radialIds.length === 2 &&
					this.sketch.canAddCircleDistanceConstraint(radialIds[0], radialIds[1])) ||
				(lineIds.size === 1 && (pointIds.size === 1 || radialIds.length === 1)) ||
				(!pointIds.size && !lineIds.size && radialIds.length === 1 && !this.sketch.hasRadiusConstraint(radialIds[0]))
			) {
				tool = 'dimension';
			}
		}
		this.isSettingTool = true;
		try {
			if (tool !== 'dimension' && this.canApplyConstraint(tool)) {
				this.applyConstraint(tool);
				// A preselected point group is a complete command. Keep its selection and current tool.
				if (tool === 'coincident' && this.sketch.selection.pointIds.size >= 2) return;
			}

			const prevTool = this.activeToolInstance;
			const dimensionSelection =
				tool === 'dimension' && prevTool instanceof ConstraintTool ? structuredClone(this.sketch.selection) : null;
			this.activeToolInstance = null;
			if (prevTool) {
				prevTool.deactivate();
			}
			this.activeTool = tool;
			this.highlightManager.clear();
			if (tool !== 'select') {
				this.regionHoverPoint = null;
				this.renderer.updateRegionHover(null);
			}
			this.cancelDrawing();
			if (dimensionSelection) Object.assign(this.sketch.selection, dimensionSelection);
			if (!isConstraintTool(tool) || tool === 'fixed') {
				for (const set of Object.values(this.sketch.selection)) {
					for (const id of set) if (this.sketch.isFixedReference(id)) set.delete(id);
				}
			}

			const nextTool = this.tools.get(tool) ?? null;
			this.activeToolInstance = nextTool;
			if (nextTool) {
				nextTool.activate(this.createToolContext());
			}

			if (isConstraintTool(tool)) {
				this.pruneIncompatibleSelection(tool);
			}
			this.svg.classList.toggle('tool-constraint', isConstraintTool(tool));
			this.svg.classList.toggle('tool-trim', tool === 'trim' || tool === 'extend' || tool === 'break');
			this.svg.classList.toggle('tool-delete', tool === 'delete');
			this.svg.classList.toggle('tool-select', tool === 'select');
			this.updateCursor();
			this.onToolChange?.(tool);
			this.updateConstructionState();
			this.render();
		} finally {
			this.isSettingTool = false;
		}
	}

	toggleConstructionMode(): void {
		const selected = this.getLineSelection();
		const { type } = this.getConstructionControlState(selected);
		this.inactiveSelectionMode =
			selected.length > 0 && selected.every(item => item.type === type)
				? { type, ids: new Set(selected.map(item => item.primitive.id)) }
				: undefined;
		this.applyConstructionMode(type, true);
	}

	setConstructionLineType(type: AuxiliaryLineType): void {
		this.inactiveSelectionMode = undefined;
		this.applyConstructionMode(type, false);
	}

	private getLineSelection() {
		if (isDrawingPrimitiveTool(this.activeTool)) return [];
		return this.sketch.getSelectedPrimitives().flatMap(primitive => {
			if (primitive.type === 'point') return [];
			const type =
				primitive instanceof SketchLine || primitive instanceof SketchArc || primitive instanceof SketchCircle
					? primitive.lineType
					: primitive.isConstruction
						? 'construction'
						: 'solid';
			if (type === 'spline_handle') return [];
			return [{ primitive, type }];
		});
	}

	private getConstructionControlState(selected = this.getLineSelection()): {
		type: AuxiliaryLineType;
		active: boolean;
	} {
		const type = selected[0]?.type;
		if (type && selected.every(item => item.type === type)) {
			if (type !== 'solid') return { type, active: true };
			const auxiliaryType = this.inactiveSelectionMode?.type ?? this.constructionLineType;
			if (selected.some(item => supportsAuxiliaryLineType(item.primitive, auxiliaryType))) {
				return { type: auxiliaryType, active: false };
			}
		}
		return { type: this.constructionLineType, active: this.lineModeEnabled };
	}

	private applyConstructionMode(type: AuxiliaryLineType, toggle: boolean): void {
		const selected = this.getLineSelection().filter(({ primitive }) => supportsAuxiliaryLineType(primitive, type));
		if (selected.length > 0) {
			const changed = toggle ? selected : selected.filter(item => item.type !== type);
			if (changed.length > 0) {
				this.sketch.beginTransaction();
				for (const item of changed) {
					const nextType = toggle && item.type === type ? 'solid' : type;
					this.sketch.setLineType(item.primitive.id, nextType);
				}
				this.sketch.commitTransaction();
			}
		} else {
			this.constructionLineType = type;
			this.lineModeEnabled = !toggle || !this.lineModeEnabled;
		}
		this.updateConstructionState();
		this.render();
	}

	getEffectiveConstructionState(): boolean {
		return this.getConstructionControlState().active;
	}

	updateConstructionState(): void {
		const selected = this.getLineSelection();
		const inactiveMode = this.inactiveSelectionMode;
		if (
			inactiveMode &&
			(inactiveMode.ids.size !== selected.length || selected.some(item => !inactiveMode.ids.has(item.primitive.id)))
		) {
			this.inactiveSelectionMode = undefined;
		}
		const { type, active } = this.getConstructionControlState(selected);
		this.onConstructionChange?.(active, type);
	}

	toggleSnapping(): void {
		this.isSnappingEnabled = !this.isSnappingEnabled;
		this.onSnappingChange?.(this.isSnappingEnabled);
		this.renderer.clearPreviews();
		this.render();
	}

	cancelDrawing(): void {
		this.activeToolInstance?.cancel?.();
		this.highlightManager.clear();
		SelectTool.resetDragState(this);
	}

	private get isDraggingPrimitive(): boolean {
		return this.isDraggingPoint || this.curveDragState !== null;
	}

	/**
	 * Shows a pan or zoom at once by moving what is drawn, and draws it properly once the view has
	 * stayed put for a moment: drawing every element again on each wheel step or pointer move lags
	 * on a big pattern. Without a browser's frames (tests), it draws at once.
	 */
	private moveView(): void {
		if (typeof requestAnimationFrame === 'undefined') {
			this.render();
			return;
		}
		this.renderer.moveView(
			this.sketch,
			this.viewport,
			renderOptionsOf(this.activeTool, this.regionHoverPoint, this.activeToolInstance)
		);
		if (this.activeToolInstance?.popup?.isOpen()) this.activeToolInstance.updatePopupPosition?.();
		if (this.settleTimer) clearTimeout(this.settleTimer);
		this.settleTimer = setTimeout(() => {
			this.settleTimer = null;
			this.render();
		}, 150);
	}

	render(): void {
		if (this.settleTimer) {
			clearTimeout(this.settleTimer);
			this.settleTimer = null;
		}
		this.renderer.render(
			this.sketch,
			this.viewport,
			renderOptionsOf(this.activeTool, this.regionHoverPoint, this.activeToolInstance)
		);
		this.highlightManager.refresh(this.activeToolInstance);

		// Update popup positions on screen during zoom / pan
		if (this.activeToolInstance?.popup?.isOpen()) {
			this.activeToolInstance.updatePopupPosition?.();
		}

		this.updateToolPreview();
	}

	cancelAnimation(): void {
		this.viewport?.cancelAnimation?.();
	}

	animateViewportTo(targetPanX: number, targetPanY: number, targetZoom: number, duration = 700): void {
		this.viewport.animateTo(targetPanX, targetPanY, targetZoom, duration, () => {
			this.moveView();
			this.onViewportChange?.();
		});
	}

	fitToView(smooth = true): void {
		const bbox = this.sketch.getSelectionBoundingBox() ?? this.getFitBounds();
		const target = bbox
			? this.viewport.getTargetFit(bbox)
			: {
					panX: this.viewport.width / 2,
					panY: this.viewport.height / 2,
					zoom: DEFAULT_ZOOM,
				};

		if (!smooth || typeof requestAnimationFrame === 'undefined') {
			this.cancelAnimation();
			this.viewport.panX = target.panX;
			this.viewport.panY = target.panY;
			this.viewport.zoom = target.zoom;
			this.render();
			this.onViewportChange?.();
			return;
		}

		this.animateViewportTo(target.panX, target.panY, target.zoom);
	}

	private getFitBounds(): AABB | null {
		let bounds = this.sketch.getBoundingBox();
		const references = this.snapReferences;
		if (!references) return bounds;

		for (const vertex of references.vertices) {
			(bounds ??= new AABB()).addPoint(vertex);
		}
		if (references.curves.length) {
			for (const curveBounds of getCurveBoundingBoxes(references.curves)) {
				if (curveBounds) (bounds ??= new AABB()).addPoint(curveBounds.min).addPoint(curveBounds.max);
			}
		}
		return bounds;
	}

	private bindEvents(): void {
		// The canvas's place on the page changes when it or the window is resized or scrolled.
		const remeasure = () => {
			this.svgRect = null;
		};
		if (typeof ResizeObserver !== 'undefined') new ResizeObserver(remeasure).observe(this.svg);
		window.addEventListener('resize', remeasure);
		window.addEventListener('scroll', remeasure, true);
		this.svg.addEventListener('mouseenter', remeasure);
		this.svg.addEventListener('mousedown', this.handleMouseDown.bind(this));
		window.addEventListener('mousemove', this.handleMouseMove.bind(this));
		window.addEventListener('mouseup', this.handleMouseUp.bind(this));
		this.svg.addEventListener('wheel', this.handleWheel.bind(this), { passive: false });
		this.svg.addEventListener('dblclick', this.handleDoubleClick.bind(this));
		this.svg.addEventListener('mouseleave', () => {
			this.highlightManager.clearCanvasHover();
			this.activeToolInstance?.onMouseLeave?.();
		});

		// Prevent default context menu for smooth right-click panning
		this.svg.addEventListener('contextmenu', e => {
			e.preventDefault();
		});

		window.addEventListener('keydown', this.handleKeyDown.bind(this));

		window.addEventListener('keyup', e => {
			if (e.code === 'Space') {
				this.isSpacePressed = false;
			}
			if (this.isSnapModifierPressed && !this.isSnapModifier(e)) {
				this.isSnapModifierPressed = false;
				if (isDrawingPrimitiveTool(this.activeTool)) this.updateToolPreview();
			}
		});

		window.addEventListener('blur', () => {
			this.isSnapModifierPressed = false;
			this.isSpacePressed = false;
			if (this.isDraggingPrimitive) this.handleMouseUp();
			this.highlightManager.clear();
		});
	}

	public handleKeyDown(e: KeyboardEvent): void {
		const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
		if (isEditableElement(e.target as HTMLElement | null) || isEditableElement(activeEl)) {
			// The drawing popup keeps focus while the user temporarily bypasses guides.
			if (
				isDrawingPrimitiveTool(this.activeTool) &&
				this.activeToolInstance?.popup?.isOpen() &&
				e.key === (this.isMac ? 'Meta' : 'Control')
			) {
				this.isSnapModifierPressed = true;
				this.updateToolPreview();
			}
			return;
		}

		if (
			this.isMac
				? e.code === 'MetaLeft' || e.code === 'MetaRight' || e.metaKey
				: e.code === 'ControlLeft' || e.code === 'ControlRight' || e.ctrlKey
		) {
			this.isSnapModifierPressed = true;
			this.renderer.clearPreviews();
			this.render();
		}
		if (e.code === 'Space') {
			this.isSpacePressed = true;
		}
		if (e.code === 'Tab') {
			if (this.activeToolInstance?.onKeyDown) {
				const handled = this.activeToolInstance.onKeyDown(e);
				if (handled) return;
			}
		}

		const tool = this.activeToolInstance ?? this.tools?.get(this.activeTool);
		if (tool?.sidebarPanel?.handleKeyDown?.(e)) {
			return;
		}

		switch (e.code) {
			case 'Escape':
				if (this.activeToolInstance?.isBusy?.()) {
					this.activeToolInstance.cancel?.();
					this.render();
					return;
				}
				if (this.activeTool !== 'select') {
					this.setTool('select');
					this.render();
					return;
				}
				this.cancelDrawing();
				this.sketch.clearSelection();
				this.render();
				return;
			case 'Enter':
			case 'NumpadEnter':
				if (tool?.onKeyDown?.(e)) {
					return;
				}
				if (this.activeToolInstance?.isBusy?.()) {
					this.activeToolInstance.commit?.();
				}
				return;
			case 'Delete':
			case 'Backspace': {
				if (this.selectedImageId) {
					this.sketch.removeImage(this.selectedImageId);
					this.setTool('select');
					return;
				}
				const selected = Object.values(this.sketch.selection).flatMap(ids => [...ids]);
				if (this.confirmProjectedRemoval && !this.confirmProjectedRemoval(selected)) return;
				const affected = this.sketch.getCreatedGeometryConstraintsForSelection();
				if (affected.length > 0 && this.onConfirmConstraintDelete) {
					void this.onConfirmConstraintDelete(affected).then(choice => {
						if (choice === 'cancel') return;
						this.sketch.deleteSelected({ deleteConstraintGeometry: choice === 'delete-geometry' });
						this.render();
					});
					return;
				}
				this.sketch.deleteSelected();
				this.render();
				return;
			}
			case 'KeyX':
				this.toggleConstructionMode();
				return;
			default: {
				const shortcutTool = TOOL_KEY_SHORTCUTS[e.code];
				if (shortcutTool) {
					this.setTool(shortcutTool);
				}
				return;
			}
		}
	}

	getScreenPos(e: MouseEvent): Vec2 {
		// Measuring the canvas makes the browser lay out what was last drawn, at once; it is measured
		// again only when it may have moved (see bindEvents).
		const rect = (this.svgRect ??= this.svg.getBoundingClientRect());
		return new Vec2(e.clientX - rect.left, e.clientY - rect.top);
	}

	findSnap(screenPos: Vec2, excludePointId?: string, allowGrid = true): SnapResult | null {
		return findSnapTarget(this.sketch, this.viewport, screenPos, {
			activeTool: this.activeTool,
			isSnapModifierPressed: this.isSnapModifierPressed,
			isSnappingEnabled: this.isSnappingEnabled,
			excludePointId,
			allowGrid,
			references: this.snapReferences,
			alignment: this.activeToolInstance?.getAlignmentMode?.(),
		});
	}

	applySnapConstraintIfNeeded(pointId: string, snap: SnapResult | null): void {
		applySnapConstraint(this.sketch, pointId, snap);
	}

	private applyAutoOrientationConstraint(p1Id: string, p2Id: string): void {
		applyAutoOrientation(this.sketch, p1Id, p2Id);
	}

	private getAxisSnappedWorldPos(
		startPos: Vec2,
		targetPos: Vec2,
		snap: SnapResult | null
	): { pos: Vec2; axis: 'horizontal' | 'vertical' | null } {
		return computeAxisSnappedWorldPos(startPos, targetPos, snap, this.isSnapModifierPressed);
	}

	private handleMouseDown(e: MouseEvent): void {
		this.cancelAnimation();
		this.highlightManager.clear();
		this.isSnapModifierPressed = this.isSnapModifier(e);
		const screen = this.getScreenPos(e);
		const clientPos = new Vec2(e.clientX, e.clientY);
		this.lastMouseScreen = screen;

		// Pan with Middle Click (1), Right Click (2), Pan Tool, or Space/Alt Key
		closeSelectMenu();
		this.rightPressAt = e.button === 2 ? clientPos : null;
		if (e.button === 1 || e.button === 2 || this.activeTool === 'pan' || this.isSpacePressed || e.altKey) {
			this.isPanning = true;
			this.svg.style.cursor = 'grabbing';
			return;
		}

		if (e.button !== 0) return; // Only primary button for drawing/selection

		const imageId =
			this.activeTool === 'select' || this.activeTool === 'image'
				? (e.target as SVGElement | null)?.closest('[data-image-id]')?.getAttribute('data-image-id')
				: null;

		// Robust double-click detection (works even when DOM nodes are re-rendered)
		const now = performance.now();
		const timeDelta = now - this.lastClickTime;
		const distanceDelta = screen.distanceTo(this.lastClickPos);

		if (this.activeTool === 'select' && !imageId && timeDelta >= 50 && timeDelta <= 400 && distanceDelta < 30) {
			this.lastClickTime = 0;
			if (this.tryHandleDoubleClickAt(e, screen, clientPos, now)) {
				return;
			}
		} else {
			this.lastClickTime = now;
			this.lastClickPos = screen;
		}

		// Delegate to active tool if not select
		if (this.activeTool !== 'select' && this.activeToolInstance?.onMouseDown) {
			const focusDocument = this.svg.ownerDocument;
			const previousFocus = focusDocument?.activeElement;
			const toolEvent = this.createToolMouseEvent(e);
			const handled = this.activeToolInstance.onMouseDown(toolEvent);
			if (handled !== false) {
				this.updateToolPreview();
				// Keep the focus a tool popup took during this canvas click.
				const focus = focusDocument?.activeElement;
				if (focus !== previousFocus && focus?.closest?.('.tool-popup')) e.preventDefault();
				return;
			}
		}

		SelectTool.handleMouseDown(this, e, screen, imageId ?? null);
	}

	private handleMouseMove(e: MouseEvent): void {
		this.isSnapModifierPressed = this.isSnapModifier(e);
		const screen = this.getScreenPos(e);
		const world = this.viewport.screenToWorld(screen);

		// Pan handling
		if (this.isPanning) {
			this.regionHoverPoint = null;
			this.renderer.updateRegionHover(null);
			const dir = new Vec2().subVectors(screen, this.lastMouseScreen);
			this.viewport.pan(dir.x, dir.y);
			this.lastMouseScreen = screen;
			this.moveView();
			return;
		}

		this.lastMouseScreen = screen;

		if (SelectTool.handleDragMouseMove(this, e, screen, world)) {
			return;
		}

		if (this.activeToolInstance?.keepPreviewOutsideCanvas && this.activeToolInstance.isBusy?.()) {
			this.activeToolInstance.onMouseMove?.(this.createToolMouseEvent(e));
			this.updateToolPreview();
			return;
		}

		// If mouse is outside the canvas SVG (e.g. over modals, dialogs, header, toolbar, sidebar),
		// clear hover highlights and tool previews, and do not process hover under overlays.
		const isOverCanvas = e.target === this.svg || (e.target instanceof Node && this.svg.contains(e.target));
		if (!isOverCanvas) {
			this.regionHoverPoint = null;
			this.renderer.updateRegionHover(null);
			this.highlightManager.clearCanvasHover();
			if (!this.activeToolInstance?.keepPreviewOutsideCanvas) this.renderer.clearPreviews();
			return;
		}

		// Centralized hover highlight
		const isDraggingOrSelecting = this.isPanning || SelectTool.isInteracting(this);
		const hoveredTarget = isDraggingOrSelecting
			? (this.highlightManager.clear(), null)
			: this.highlightManager.update(this.activeToolInstance, screen, e.target as SVGElement);

		this.regionHoverPoint = this.activeTool === 'select' && !hoveredTarget && !isDraggingOrSelecting ? world : null;
		this.renderer.updateRegionHover(this.regionHoverPoint);

		// Delegate to active tool if not select
		if (this.activeTool !== 'select' && this.activeToolInstance) {
			this.activeToolInstance.onMouseMove?.(this.createToolMouseEvent(e));
			this.updateToolPreview();
			return;
		}

		if (this.activeTool === 'select' && this.activeToolInstance) {
			this.activeToolInstance.onMouseMove?.(this.createToolMouseEvent(e));
		}

		this.svg.style.cursor = 'default';
	}

	private handleMouseUp(e?: MouseEvent): void {
		const rightPress = this.rightPressAt;
		this.rightPressAt = null;
		if (e?.button === 2 && rightPress && rightPress.distanceTo(new Vec2(e.clientX, e.clientY)) < 4) {
			this.openSelectMenu(e);
		}
		if (e) {
			this.isSnapModifierPressed = this.isSnapModifier(e);
			if (this.activeTool !== 'select' && this.activeToolInstance?.onMouseUp) {
				this.activeToolInstance.onMouseUp(this.createToolMouseEvent(e));
				this.updateToolPreview();
			}
		}
		if (this.activeTool === 'select' && this.activeToolInstance && !this.isPanning && !this.isBoxSelecting) {
			const toolEvent = this.createToolMouseEvent(
				e ?? ({ clientX: this.lastMouseScreen.x, clientY: this.lastMouseScreen.y } as any)
			);
			this.activeToolInstance.onMouseMove?.(toolEvent);
		}
		if (this.isPanning) {
			this.isPanning = false;
			this.updateCursor();
			// The pan is over: draw it properly now rather than after the pause.
			if (this.settleTimer) this.render();
		}
		SelectTool.handleMouseUp(this, e);
		this.highlightManager?.update(this.activeToolInstance, this.lastMouseScreen);
	}

	/** Right click in place: lists everything under the pointer to pick one (stacked points, a dart). */
	private openSelectMenu(e: MouseEvent): void {
		if (this.activeTool !== 'select') return;
		const hits = findAllSelectableNear(this.sketch, this.viewport, this.getScreenPos(e));
		// A dimension's label is picked by the element under the pointer, as a left click picks it:
		// the distance test only reaches the dimension line.
		const label = e.target instanceof Element ? e.target.closest('[data-type="constraint"][data-id]') : null;
		const labelId = label?.getAttribute('data-id');
		if (labelId && this.sketch.constraints.has(labelId) && !hits.some(h => h.id === labelId)) {
			const firstElement = hits.findIndex(h => h.type !== 'point');
			hits.splice(firstElement < 0 ? hits.length : firstElement, 0, { id: labelId, type: 'constraint' });
		}
		if (!hits.length) return;
		// Sizes apply to the selection when the click is on it, else to the element under the pointer.
		const elements = hits.filter(h => h.type !== 'constraint');
		const onSelection = elements.some(h => this.sketch.isEntitySelected(h.id, h.type));
		const sizeTargets = onSelection ? selectedSizedIds(this.sketch) : elements.slice(0, 1).map(h => h.id);
		// The constraint under the pointer: a dimension's imposed/reference switch (CON-4), and Delete.
		const constraintId = hits.find(h => h.type === 'constraint')?.id;
		const constraint = constraintId ? this.sketch.constraints.get(constraintId) : undefined;
		const constraintEntries: MenuEntry[] = constraint
			? [
					...(canBeReference(constraint)
						? [
								{
									label: 'Reference dimension',
									checked: !!constraint.isReference,
									run: () => {
										setDimensionReference(this.sketch, constraint.id, !constraint.isReference);
										this.render();
									},
								},
							]
						: []),
					{ label: 'Delete', run: () => this.deleteConstraint(constraint.id) },
				]
			: [];
		showSelectMenu(
			[
				{
					title: 'Select',
					entries: hits.map(h => ({
						label: elementLabel(this.sketch, h.id, h.type),
						run: () => {
							this.sketch.selectEntity(h.id, h.type, false);
							this.render();
						},
					})),
				},
				{ title: constraint?.name ?? 'Constraint', entries: constraintEntries },
				...layerAxes(this.sketch).map(axis => ({
					title: onSelection && sizeTargets.length > 1 ? `${axis.title} (${sizeTargets.length} selected)` : axis.title,
					entries: sizeMenuEntries(axis, sizeTargets),
				})),
			],
			e.clientX,
			e.clientY,
			// On a canvas inside a modal dialog (the symbol editor), the menu shows in the dialog, above it.
			this.svg.closest<HTMLElement>('dialog[open]') ?? undefined
		);
	}

	/** Deletes a constraint, asking first when it created geometry (as the sidebar's delete does). */
	private deleteConstraint(id: string): void {
		const affected = this.sketch.getCreatedGeometryConstraintsForIds([id]);
		if (affected.length > 0 && this.onConfirmConstraintDelete) {
			void this.onConfirmConstraintDelete(affected).then(choice => {
				if (choice === 'cancel') return;
				this.sketch.removeConstraint(id, { deleteCreatedGeometry: choice === 'delete-geometry' });
				this.render();
			});
			return;
		}
		this.sketch.removeConstraint(id);
		this.render();
	}

	private handleWheel(e: WheelEvent): void {
		this.cancelAnimation();
		e.preventDefault();
		const screen = this.getScreenPos(e);
		// Smooth continuous zoom factor depending exponentially on deltaY via Math.pow
		const zoomFactor = Math.pow(2, -e.deltaY * 0.0015);
		this.viewport.zoomAt(screen, zoomFactor);
		this.moveView();
		this.onViewportChange?.();
	}

	private tryHandleDoubleClickAt(e: MouseEvent, screen: Vec2, clientPos: Vec2, now: number): boolean {
		if (!SelectTool.tryHandleDoubleClickAt(this, e, screen, clientPos)) return false;
		this.lastDoubleClickedTime = now;
		return true;
	}

	private handleDoubleClick(e: MouseEvent): void {
		if (this.activeTool !== 'select') return;
		const now = performance.now();
		if (now - this.lastDoubleClickedTime < 600) {
			return;
		}
		this.isSnapModifierPressed = this.isSnapModifier(e);
		const screen = this.getScreenPos(e);
		const clientPos = new Vec2(e.clientX, e.clientY);
		this.tryHandleDoubleClickAt(e, screen, clientPos, now);
	}

	updateCursor(): void {
		if (this.activeToolInstance) {
			this.svg.style.cursor = this.activeToolInstance.defaultCursor;
		} else if (this.activeTool === 'select') {
			this.svg.style.cursor = 'default';
		} else if (this.activeTool === 'pan') {
			this.svg.style.cursor = 'grab';
		} else {
			this.svg.style.cursor = 'crosshair';
		}
	}

	pruneIncompatibleSelection(type: string): void {
		ConstraintTool.pruneIncompatibleSelection(this.sketch, type);
	}

	canApplyConstraint(type: string): boolean {
		return ConstraintTool.canApplyConstraint(this.sketch, type);
	}

	applyConstraint(type: string): boolean {
		return ConstraintTool.applyConstraintToSelection(type, {
			sketch: this.sketch,
			viewport: this.viewport,
			svg: this.svg,
			onEditDimension: this.onEditDimension,
			setTool: (tool: ToolType) => this.setTool(tool),
			requestRender: () => this.render(),
			showToast,
		});
	}

	finishBoxSelection(s1: Vec2, s2: Vec2, shiftKey: boolean): void {
		const tool = this.activeToolInstance ?? this.tools?.get(this.activeTool);
		SelectTool.performBoxSelection(this.sketch, this.viewport, s1, s2, shiftKey, this.activeTool, tool);
	}
}
