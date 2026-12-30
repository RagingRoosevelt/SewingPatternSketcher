import { CanvasInteraction, type ToolType } from '../canvas/interaction';
import { SVGRenderer, type RenderOptions } from '../canvas/renderer';
import { Viewport } from '../canvas/viewport';
import { AABB } from '../math/aabb';
import {
	CUSTOMIZABLE_TYPES,
	importSymbolSvg,
	isLineType,
	loadSymbolLibrary,
	newCustomGraphic,
	saveSymbolLibrary,
	cleanText,
	type CustomizableSymbolType,
	type CustomSymbolGraphic,
} from '../model/customSymbols';
import { SketchDocument } from '../model/sketch';
import {
	blankDesign,
	builtInDesign,
	compileDesign,
	designFromGraphic,
	fillPaths,
	headless,
	LABEL_SIZE,
	resizes,
	SymbolSketch,
	type SymbolDesign,
	type SymbolDesignText,
} from '../model/symbolDesign';
import { addLineSymbol, addPointSymbol, DEFAULT_LABEL, SYMBOL_LABELS, symbolsMarkup } from '../model/symbols';
import { SketchArc, SketchCircle, SketchLine } from '../model/types';
import { formatLength, getDisplaySettings, lengthSuffix } from '../model/units';
import { ICONS } from './icons';
import { TOOLBAR_SECTIONS } from './toolbar';
import { DimensionModal } from './modal';

const SVG_NS = 'http://www.w3.org/2000/svg';
type Pt = [number, number];

/** The main toolbar's buttons by tool, for their icons and names. */
const MAIN_TOOLS = new Map(
	TOOLBAR_SECTIONS.flatMap(section => section.items)
		.filter(item => !item.symbol)
		.map(item => [item.key, item] as const)
);
const main = (key: ToolType): [ToolType, string, string] => {
	const item = MAIN_TOOLS.get(key)!;
	return [key, item.icon, item.title];
};
/** Drawing tools: the main canvas's own (not its symbols, darts or projections), and the editor's text. */
const DRAW_TOOLS: Array<[ToolType | 'text', string, string]> = [
	main('select'),
	main('point'),
	main('line'),
	main('rectangle'),
	main('circle'),
	main('polygon'),
	main('arc'),
	main('slot'),
	main('spline'),
	main('ellipse'),
	['text', ICONS.text, 'Text: click where its center goes, then type it in the side panel'],
];
/** The main canvas's modify tools, all but its own Delete tool (the delete command does that). */
const MODIFY_TOOLS: Array<[ToolType, string, string]> = [
	main('trim'),
	main('extend'),
	main('break'),
	main('offset'),
	main('fillet'),
	main('chamfer'),
	main('mirror'),
	main('transform'),
	main('circular_pattern'),
	main('rectangular_pattern'),
];
/** Constraint tools, as on the main canvas. With a selection, a constraint applies to it at once. */
const CONSTRAINT_TOOLS: Array<[ToolType, string, string]> = [
	main('dimension'),
	main('coincident'),
	['point_on_line', ICONS.pointOnLine, 'Point on Line, Circle or Curve'],
	main('fixed'),
	main('horizontal_vertical'),
	main('equal'),
	main('parallel'),
	main('collinear'),
	main('perpendicular'),
	main('tangent'),
	main('concentric'),
	main('midpoint'),
	main('symmetry'),
];
/** Keys the main canvas's tools take that the editor passes on: its shortcuts but Project (U). */
const PASSED_KEYS = new Set([
	'KeyV',
	'KeyL',
	'KeyR',
	'KeyG',
	'KeyP',
	'KeyC',
	'KeyA',
	'KeyE',
	'KeyS',
	'KeyT',
	'KeyB',
	'KeyM',
	'KeyO',
	'KeyH',
	'KeyD',
	'KeyI',
	'KeyF',
	'KeyX',
	'Delete',
	'Backspace',
	'Enter',
	'NumpadEnter',
	'Tab',
	'Space',
]);

const iconButton = (attrs: string, icon: string, label: string) =>
	`<button type="button" class="btn-header btn-icon" ${attrs} title="${label}" aria-label="${label.split(/[:(]/)[0].trim()}">${icon}</button>`;

export function symbolEditorDialogMarkup(): string {
	return `
		<dialog class="layout-editor symbol-editor" id="symbol-editor-dialog" aria-labelledby="symbol-editor-title">
			<form method="dialog" class="layout-editor-form">
				<header class="layout-editor-header">
					<h2 id="symbol-editor-title">Symbol graphics</h2>
					<label class="layout-add">Symbol
						<select name="symbolType">${CUSTOMIZABLE_TYPES.map(t => `<option value="${t}">${SYMBOL_LABELS[t]}</option>`).join('')}</select>
					</label>
					<span class="layout-tabs"></span>
					<button type="button" class="btn-header" id="btn-close-symbol-editor">Close</button>
				</header>
				<div class="layout-editor-body">
					<aside class="layout-editor-side">
						<fieldset id="symbol-tool-options" class="symbol-tool-options" hidden></fieldset>
						<div class="symbol-start">
							<button type="button" class="btn-header" id="btn-symbol-new" title="Start an empty drawing">New</button>
							<button type="button" class="btn-header" id="btn-symbol-template" title="Start from the built-in graphic">From built-in</button>
							<label class="btn-header symbol-import">Import SVG…
								<input type="file" accept=".svg,image/svg+xml" id="symbol-file" class="visually-hidden" />
							</label>
						</div>
						<fieldset>
							<legend>This project</legend>
							<p id="symbol-project"></p>
							<button type="button" class="btn-header" id="btn-symbol-builtin">Use built-in</button>
						</fieldset>
						<fieldset>
							<legend>My library</legend>
							<div id="symbol-library" class="symbol-library"></div>
						</fieldset>
						<fieldset id="symbol-draft" hidden>
							<legend>Editing</legend>
							<label class="svg-export-row">Name <input type="text" name="draftName" /></label>
							<label class="svg-export-row" id="symbol-size-label"><span id="symbol-size-name">Drawn length</span> <input type="text" name="draftSize" autocomplete="off" spellcheck="false" /></label>
							<label class="svg-export-row" id="symbol-width-label">Printed width <input type="text" name="draftWidth" autocomplete="off" spellcheck="false" /></label>
							<label id="symbol-label-row"><input type="checkbox" name="draftLabel" /> Label goes here</label>
							<div class="print-place">
								<button type="button" class="btn-header primary" id="btn-symbol-use">Use in this project</button>
								<button type="button" class="btn-header" id="btn-symbol-save">Save to my library</button>
							</div>
						</fieldset>
						<fieldset id="symbol-part" hidden>
							<legend id="symbol-part-legend">Selected</legend>
							<label class="svg-export-row" data-part="note">Text <input type="text" name="partText" maxlength="200" /></label>
							<label class="svg-export-row" data-part="text">Height <input type="text" name="partSize" autocomplete="off" spellcheck="false" /></label>
							<label class="svg-export-row" data-part="note">Angle (°) <input type="number" name="partAngle" step="any" /></label>
							<p class="print-help" data-part="label" id="symbol-label-help"></p>
							<label data-part="button-text"><input type="checkbox" name="partScales" /> Scales with the button</label>
							<label data-part="curve"><input type="checkbox" name="partFill" /> Filled</label>
							<label data-part="curve"><input type="checkbox" name="partStroke" /> Outlined</label>
							<label data-part="curve"><input type="checkbox" name="partDashed" /> Dashed</label>
						</fieldset>
						<p class="print-help">Only the shapes and text of an imported SVG are kept: scripts, links, images, fonts and styles are left out.</p>
					</aside>
					<div class="layout-editor-main symbol-editor-main">
						<div class="symbol-instructions" id="symbol-instructions"></div>
						<div class="symbol-tools" role="toolbar" aria-label="Drawing tools">
							${[DRAW_TOOLS, MODIFY_TOOLS, CONSTRAINT_TOOLS]
								.map(group =>
									group.map(([tool, icon, label]) => iconButton(`data-tool="${tool}"`, icon, label)).join('')
								)
								.join('<span class="symbol-tools-gap"></span>')}
							<span class="symbol-tools-gap"></span>
							${iconButton('data-command="construction" aria-pressed="false"', ICONS.construction, 'Construction (X): draw guides, or make the selection guides. They hold other parts in place and never print.')}
							${iconButton('data-command="dashed"', ICONS.stitch, 'Dashed: the selected lines print dashed')}
							${iconButton('data-command="fill"', ICONS.regions, 'Fill: the closed shape a selected part bounds prints filled')}
							${iconButton('data-command="delete"', ICONS.delete, 'Delete (Delete): the selected parts, dimensions or constraints')}
							<span class="symbol-tools-gap"></span>
							${iconButton('data-command="undo"', ICONS.undo, 'Undo (Ctrl+Z)')}
							${iconButton('data-command="redo"', ICONS.redo, 'Redo (Ctrl+Shift+Z)')}
							${iconButton('data-command="snap" aria-pressed="true"', ICONS.snap, 'Snap to points, lines and the grid; snapping to a point or line constrains to it')}
							${iconButton('data-command="fit"', ICONS.fitView, 'Fit to view (Z)')}
						</div>
						<svg class="symbol-canvas" id="symbol-canvas" tabindex="0" role="application" aria-label="Symbol drawing: draw and constrain around the fixed anchors; scroll to zoom, middle-drag or right-drag to pan"></svg>
						<p class="symbol-status" id="symbol-status" aria-live="polite"></p>
						<div>
							<p class="print-caption">Preview on a pattern</p>
							<svg class="symbol-preview" id="symbol-preview" role="img" aria-label="Symbol preview"></svg>
						</div>
					</div>
				</div>
			</form>
		</dialog>`;
}

/** What each type's drawing is expected to be (SYM-14): what is fixed, what to attach to, what dimensions do. */
function instructionsFor(type: CustomizableSymbolType): { title: string; steps: string[] } {
	const common =
		'Construction lines (X) are guides: they hold other parts in place, show dashed here and never print; points print nothing either, so place them to constrain to. The drawing, modify and constraint tools work as on the pattern, with their options in the side panel. Double-click a dimension to change it; click a dimension or a constraint’s badge and press Delete to remove it.';
	if (type === 'notch') {
		return {
			title: 'Draw the notch on the piece side of the edge, attached to the anchor and the normal line.',
			steps: [
				'Fixed (orange): the anchor, where the notch sits on the edge; the edge, the piece’s cutting line; and the normal line, square to the edge through the anchor. The piece is the shaded side, below the edge.',
				'Draw the notch below the edge, as a notch cut into the piece, and constrain it to the anchor and the normal line: snap to them as you draw, or use Coincident, Point on line or Symmetric.',
				'A notch pointing out of the piece prints this drawing flipped across the edge; a double or triple notch repeats it side by side.',
				'A notch prints at the size you draw it: dimension it to set that size exactly.',
				common,
			],
		};
	}
	if (type === 'button') {
		return {
			title: 'Draw the button around its circle, centered on the anchor.',
			steps: [
				'Fixed (orange): the center (the anchor) and the circle, which is the button at the drawn diameter.',
				'On a bigger or smaller button the drawing scales with the circle. Dimensioned parts keep their printed size, such as a hole’s diameter, and stay where the scaling puts them.',
				'Constrain parts to the center, the circle or the two axes through the center to keep them in place.',
				common,
			],
		};
	}
	if (type === 'scissors') {
		return {
			title: 'Draw the scissors at the anchor, pointing right along the cutting line.',
			steps: [
				'Fixed (orange): the anchor on the cutting line, and the cutting line itself, running left to right the way the scissors point.',
				'A cut line symbol prints at the size you draw it: dimension it to set that size exactly. Constrain it to the anchor and the line to keep it in place.',
				common,
			],
		};
	}
	return {
		title: `Draw the ${SYMBOL_LABELS[type].toLowerCase()} along its line, from Start to End.`,
		steps: [
			'Fixed (orange): Start and End, and the line between them. On the pattern the line takes the symbol’s length.',
			'Attach the parts that belong at the ends to Start and End: snap to them as you draw, or use Coincident.',
			'Dimensioned parts keep their printed size when the line is longer or shorter, such as an arrowhead’s length and width; everything else stretches along the line.',
			`“Label goes here” places the symbol’s label, which reads along the line. Select it to set its wording: that wording prints on every ${SYMBOL_LABELS[type].toLowerCase()} that has no label of its own, and a symbol’s own label (set in its sidebar card) takes over.`,
			common,
		],
	};
}

/** The wording a line symbol's label shows in the editor: the drawing's own, else the type's, else a placeholder. */
const labelWording = (type: CustomizableSymbolType, text: string | undefined) =>
	text ?? (isLineType(type) ? DEFAULT_LABEL[type] : undefined) ?? 'Label';

/**
 * The main canvas's renderer, with the editor's own layers: the piece's side and fills under the
 * drawing, and texts, anchor names and the constraints' badges over its points. A symbol is small
 * and most of its constraints hold it to the anchors, so badges sit on or beside points far more
 * often than on a pattern; drawn over the points, a badge takes its own clicks. Dimensions stay
 * under the points, as on the main canvas, so their lines don't cover the points they measure.
 */
class SymbolRenderer extends SVGRenderer {
	readonly under: SVGGElement;
	readonly over: SVGGElement;
	readonly badges: SVGGElement;
	onDraw?: (viewport: Viewport) => void;
	private drawnAt: { panX: number; panY: number; zoom: number } | null = null;
	private readonly constraintLayer: Element | null;

	constructor(svg: SVGSVGElement) {
		super(svg);
		// Other pages' renderers already define the dimension arrows these refer to.
		const group = (cls: string) => {
			const g = document.createElementNS(SVG_NS, 'g') as SVGGElement;
			g.setAttribute('class', cls);
			return g;
		};
		this.under = group('symbol-under');
		this.over = group('symbol-over');
		this.badges = group('symbol-badges');
		this.constraintLayer = svg.querySelector('.constraint-layer');
		svg.insertBefore(this.under, svg.querySelector('.region-layer'));
		const points = svg.querySelector('.point-layer');
		svg.insertBefore(this.over, points?.nextSibling ?? null);
		svg.insertBefore(this.badges, this.over.nextSibling);
	}

	override render(sketch: SketchDocument, viewport: Viewport, options: RenderOptions = {}): void {
		super.render(sketch, viewport, options);
		this.badges.replaceChildren(
			...Array.from(this.constraintLayer?.querySelectorAll(':scope > .constraint-badge') ?? [])
		);
		for (const layer of [this.under, this.over, this.badges]) layer.removeAttribute('transform');
		this.drawnAt = { panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom };
		this.onDraw?.(viewport);
	}

	override moveView(sketch: SketchDocument, viewport: Viewport, options: RenderOptions = {}): void {
		super.moveView(sketch, viewport, options);
		const from = this.drawnAt;
		if (!from) return;
		const k = viewport.zoom / from.zoom;
		const transform = `translate(${viewport.panX - from.panX * k} ${viewport.panY - from.panY * k}) scale(${k})`;
		for (const layer of [this.under, this.over, this.badges]) layer.setAttribute('transform', transform);
	}
}

/** The main canvas's interaction on the editor's drawing. It takes keys only from the editor, which passes them on. */
class SymbolInteraction extends CanvasInteraction {
	private passing = false;
	/** A key the editor gives the tools, wherever it was typed (see handleKey in the dialog). */
	passKey(e: KeyboardEvent): void {
		this.passing = true;
		try {
			super.handleKeyDown(e);
		} finally {
			this.passing = false;
		}
	}
	// The window's own key listener (the main canvas's) is not the editor's.
	override handleKeyDown(e: KeyboardEvent): void {
		if (this.passing || e.currentTarget !== window) super.handleKeyDown(e);
	}
}

interface Editor {
	design: SymbolSketch;
	viewport: Viewport;
	renderer: SymbolRenderer;
	interaction: SymbolInteraction;
	dimensions: DimensionModal;
	dimensionPopup: HTMLElement;
}

/**
 * Wires the symbol editor (SYM-13, SYM-14): the app's own sketch tools on a small sketch of the
 * symbol's drawing, around its type's fixed anchors. The project's graphics change through onChange.
 */
export function bindSymbolEditorDialog(
	dialog: HTMLDialogElement,
	getProject: () => Partial<Record<CustomizableSymbolType, CustomSymbolGraphic>>,
	onChange: (type: CustomizableSymbolType, graphic: CustomSymbolGraphic | undefined) => void,
	showMessage: (message: string) => void
): { open: () => void; hasUnsavedChanges: () => boolean } {
	const form = dialog.querySelector('form')!;
	const typeSelect = form.elements.namedItem('symbolType') as HTMLSelectElement;
	const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	const canvas = dialog.querySelector<SVGSVGElement>('#symbol-canvas')!;
	const preview = dialog.querySelector<SVGSVGElement>('#symbol-preview')!;
	const libraryList = dialog.querySelector<HTMLElement>('#symbol-library')!;
	const projectText = dialog.querySelector<HTMLElement>('#symbol-project')!;
	const draftFields = dialog.querySelector<HTMLFieldSetElement>('#symbol-draft')!;
	const partFields = dialog.querySelector<HTMLFieldSetElement>('#symbol-part')!;
	const instructions = dialog.querySelector<HTMLElement>('#symbol-instructions')!;
	const status = dialog.querySelector<HTMLElement>('#symbol-status')!;
	const fileInput = dialog.querySelector<HTMLInputElement>('#symbol-file')!;
	const toolOptions = dialog.querySelector<HTMLFieldSetElement>('#symbol-tool-options')!;
	// The tools' own option cards have buttons that are not form buttons: nothing here submits.
	form.addEventListener('submit', e => e.preventDefault());

	let ed: Editor | null = null;
	/** The graphic being edited: its id and name (kept when it is saved again). */
	let draftId = '';
	let draftName = '';
	let editing = false;
	// The drawing as last loaded or saved, to tell whether closing loses work.
	let saved = '';
	// Undo: the drawing after each finished change.
	let committed = '';
	let undoStack: string[] = [];
	let redoStack: string[] = [];
	let checkpointDue = false;
	let pointerDown = false;
	let textTool = false;
	let pointsBeforeClick: Set<string> | null = null;
	let focusTextNext = false;
	let textDrag: { pointId: string } | null = null;
	let previewTimer: ReturnType<typeof setTimeout> | null = null;
	let compileWarning = '';
	let shownType = typeSelect.value;

	const type = () => typeSelect.value as CustomizableSymbolType;
	const newId = () => `graphic_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const el = (name: string, attrs: Record<string, string | number>, parent: Element) => {
		const node = document.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
		parent.append(node);
		return node;
	};
	const lengthText = (mm: number) => `${formatLength(mm)} ${lengthSuffix()}`.trim();
	const readLength = (text: string): number | null => {
		const value = ed?.design.resolveEntry(text, 'length').value;
		return value !== undefined && Number.isFinite(value) && value > 0 ? value : null;
	};
	const serialize = () => (ed ? JSON.stringify(ed.design.toDesign()) : '');

	// --- The editor: the app's renderer and tools on the dialog's own canvas, made when first opened. ---
	const editor = (): Editor => {
		if (ed) return ed;
		const design = headless(() => new SymbolSketch(type()));
		const rect = canvas.getBoundingClientRect();
		const viewport = new Viewport(rect.width || 600, rect.height || 400);
		const renderer = new SymbolRenderer(canvas);
		// Closed regions would show shaded on hover, which here reads as filled; fills are the editor's own.
		renderer.setRegionsVisible(false);
		const interaction = new SymbolInteraction(canvas, design, viewport, renderer);
		// The tools' typed-value popups and the dimension editor live in the dialog, where they show.
		for (const tool of interaction.tools.values()) {
			const popup = (tool as { popup?: { getContainer?: () => HTMLElement } }).popup?.getContainer?.();
			if (popup) dialog.append(popup);
		}
		const dimensions = new DimensionModal(design, dialog);
		const dimensionPopup = dialog.querySelector<HTMLElement>(':scope > .dimension-popup')!;
		interaction.onEditDimension = (constraint, screenPos, isNew) => {
			dimensions.open(constraint, screenPos, isNew);
			return isNew && !constraint.isReference;
		};
		interaction.onToolChange = () => {
			renderToolOptions();
			renderTools();
		};
		interaction.onConstructionChange = active => {
			const button = command('construction');
			button.classList.toggle('active', active);
			button.setAttribute('aria-pressed', String(active));
		};
		interaction.onSnappingChange = () => renderTools();
		renderer.onDraw = drawOverlay;
		design.onChange(() => {
			// As the main canvas does, the drawing is drawn again after each change (with the transform
			// tool's preview, by the tool).
			if (interaction.activeTool === 'transform') interaction.render();
			else renderer.render(design, viewport);
			scheduleCheckpoint();
			renderPanel();
			renderTools();
			schedulePreview();
		});
		new ResizeObserver(() => {
			const r = canvas.getBoundingClientRect();
			if (viewport.resize(r.width, r.height)) interaction.render();
		}).observe(canvas);
		// A press on the canvas ends with the change it made: one undo step. Text goes on the point
		// the press placed, after the tools have had it.
		canvas.addEventListener('mousedown', () => {
			pointerDown = true;
			placeText();
		});
		window.addEventListener('mouseup', () => {
			if (!pointerDown) return;
			pointerDown = false;
			textDrag = null;
			if (focusTextNext) {
				focusTextNext = false;
				field('partText').focus();
				field('partText').select();
			}
			scheduleCheckpoint();
		});
		window.addEventListener('mousemove', e => {
			if (!textDrag || !ed) return;
			const r = canvas.getBoundingClientRect();
			const world = ed.viewport.screenToWorld({ x: e.clientX - r.left, y: e.clientY - r.top });
			ed.design.dragPoint(textDrag.pointId, world.x, world.y);
			ed.interaction.render();
		});
		ed = { design, viewport, renderer, interaction, dimensions, dimensionPopup };
		return ed;
	};

	/** The design's fixed points and curves for snapping and drawing; they change with its size. */
	const applyAnchors = () => {
		if (!ed) return;
		const vertices = ed.design.anchorPoints;
		ed.renderer.externalReferenceVertices = vertices;
		ed.interaction.snapReferences = { vertices, curves: ed.design.snapCurves() };
	};

	// --- Undo: a snapshot of the drawing after each finished change. ---
	const checkpoint = () => {
		if (!ed || pointerDown || ed.design.isInTransaction() || !editing) return;
		const now = serialize();
		if (now === committed) return;
		undoStack.push(committed);
		if (undoStack.length > 200) undoStack.shift();
		redoStack = [];
		committed = now;
		renderTools();
	};
	const scheduleCheckpoint = () => {
		if (checkpointDue) return;
		checkpointDue = true;
		queueMicrotask(() => {
			checkpointDue = false;
			checkpoint();
		});
	};
	const restore = (json: string) => {
		if (!ed) return;
		committed = json;
		ed.interaction.cancelDrawing();
		ed.design.load(ed.design.symbolType, JSON.parse(json) as SymbolDesign);
		// As it reads back after solving, so the step itself is not a change.
		committed = serialize();
		applyAnchors();
		ed.interaction.render();
		render();
	};
	const step = (from: string[], to: string[]) => {
		const snapshot = from.pop();
		if (!snapshot || !ed) return;
		to.push(committed);
		restore(snapshot);
	};

	const confirmDiscard = () =>
		!editing || serialize() === saved || window.confirm(`Discard your changes to “${draftName}”?`);

	/** Fits the drawing and the anchors in view. */
	const fit = () => {
		if (!ed) return;
		const { design, viewport } = ed;
		const box = design.getBoundingBox() ?? new AABB({ x: 0, y: 0 });
		box.addPoint({ x: 0, y: 0 });
		if (isLineType(design.symbolType)) box.addPoint({ x: design.size, y: 0 });
		const r = design.symbolType === 'button' ? design.size : 4;
		box.addPoint({ x: -r, y: -r }).addPoint({ x: r, y: r });
		const pad = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) * 0.15;
		box.addPoint({ x: box.min.x - pad, y: box.min.y - pad }).addPoint({ x: box.max.x + pad, y: box.max.y + pad });
		const r2 = canvas.getBoundingClientRect();
		viewport.resize(r2.width, r2.height);
		// A symbol is a few mm across: closer than the main canvas's fit goes.
		const [w, h] = [box.max.x - box.min.x, box.max.y - box.min.y];
		viewport.zoom = Math.min(200, (viewport.width - 48) / w, (viewport.height - 48) / h);
		viewport.panX = viewport.width / 2 - ((box.min.x + box.max.x) / 2) * viewport.zoom;
		viewport.panY = viewport.height / 2 + ((box.min.y + box.max.y) / 2) * viewport.zoom;
		ed.interaction.render();
	};

	/** Starts editing a design. */
	const load = (design: SymbolDesign, id: string, name: string) => {
		const e = editor();
		e.design.setDisplaySettings({ ...getDisplaySettings() });
		e.interaction.cancelDrawing();
		textTool = false;
		e.interaction.setTool('select');
		e.design.load(type(), design);
		applyAnchors();
		draftId = id;
		draftName = name;
		editing = true;
		undoStack = [];
		redoStack = [];
		committed = saved = serialize();
		compileWarning = '';
		fit();
		render();
		updatePreview();
	};
	/** The project's graphic for the type, or else the built-in one to start from. */
	const loadCurrent = () => {
		const current = getProject()[type()];
		if (current) load(designFromGraphic(current), current.id, current.name);
		else load(builtInDesign(type()), newId(), `My ${SYMBOL_LABELS[type()].toLowerCase()}`);
	};

	const setTool = (tool: ToolType | 'text') => {
		if (!ed) return;
		textTool = tool === 'text';
		// Text is placed on a point, which snaps and constrains as the point tool's does.
		ed.interaction.setTool(textTool ? 'point' : tool);
		renderTools();
	};

	// --- Texts and the label: drawn by the editor on their points, picked and dragged by them. ---
	canvas.addEventListener(
		'mousedown',
		e => {
			if (!ed || e.button !== 0) return;
			pointsBeforeClick = textTool ? new Set(ed.design.points.keys()) : null;
			const hit = (e.target as Element).closest<SVGElement>('[data-point]');
			if (!hit || textTool || ed.interaction.activeTool !== 'select') return;
			e.preventDefault();
			e.stopImmediatePropagation();
			canvas.focus({ preventScroll: true });
			const pointId = hit.dataset.point!;
			if (!e.shiftKey) ed.design.clearSelection();
			ed.design.selection.pointIds.add(pointId);
			textDrag = { pointId };
			pointerDown = true;
			ed.interaction.render();
			renderPanel();
		},
		true
	);
	/** After the point tool's click: the point it placed takes a new text. */
	const placeText = () => {
		if (!ed || !textTool || !pointsBeforeClick) return;
		const added = [...ed.design.points.keys()].filter(id => !pointsBeforeClick!.has(id));
		pointsBeforeClick = null;
		const pointId = added.at(-1);
		if (!pointId) return;
		ed.design.symbolTexts.push({ id: ed.design.nextTextId(), pointId, text: 'Text', size: 3, angle: 0 });
		setTool('select');
		ed.design.clearSelection();
		ed.design.selection.pointIds.add(pointId);
		ed.design.notify();
		ed.interaction.render();
		// The text field takes the typing once the click is over.
		focusTextNext = true;
	};

	// --- Drawing what the sketch renderer does not: the piece's side, fills, texts, anchor names. ---
	const drawOverlay = (viewport: Viewport) => {
		if (!ed) return;
		const { design } = ed;
		const { under, over } = ed.renderer;
		under.replaceChildren();
		over.replaceChildren();
		const screen = (x: number, y: number): Pt => {
			const p = viewport.worldToScreen({ x, y });
			return [p.x, p.y];
		};
		const note = (at: Pt, text: string, cls = 'symbol-anchor-label', anchor = 'start') => {
			const t = el('text', { x: at[0], y: at[1], class: cls, 'text-anchor': anchor }, over);
			t.textContent = text;
		};
		const kind = design.symbolType;
		const o = screen(0, 0);
		if (kind === 'notch') {
			const w = viewport.width * 4;
			const [, edgeY] = o;
			el('rect', { x: -w, y: edgeY, width: 3 * w, height: viewport.height * 4, class: 'symbol-piece-side' }, under);
			note([o[0] + 6, o[1] - 30], 'Anchor');
			note([viewport.width - 8, o[1] - 6], 'Edge (cutting line)', 'symbol-anchor-label', 'end');
			note([o[0] + 6, 16], 'Normal');
			note([16, Math.min(viewport.height - 10, o[1] + 22)], 'Piece', 'symbol-anchor-label symbol-piece-label');
		} else if (kind === 'scissors') {
			note([o[0] + 6, o[1] - 30], 'Anchor');
			note([viewport.width - 8, o[1] - 6], 'Cutting line →', 'symbol-anchor-label', 'end');
		} else if (kind === 'button') {
			const top = screen(0, design.size);
			note([o[0] + 6, o[1] - 30], 'Center');
			note([top[0], top[1] - 6], `Button ${lengthText(2 * design.size)}`, 'symbol-anchor-label', 'middle');
		} else {
			const end = screen(design.size, 0);
			note([o[0], o[1] + 18], 'Start', 'symbol-anchor-label', 'middle');
			note([end[0], end[1] + 18], 'End', 'symbol-anchor-label', 'middle');
		}

		// Filled shapes as they print.
		for (const segs of fillPaths(design)) {
			const d = segs
				.map(s => {
					if (s[0] === 'Z') return 'Z';
					const v = s.slice(1) as number[];
					const out: string[] = [];
					for (let i = 0; i + 1 < v.length; i += 2) out.push(screen(v[i], -v[i + 1]).join(' '));
					return `${s[0]}${out.join(' ')}`;
				})
				.join(' ');
			el('path', { d, class: 'symbol-fill' }, under);
		}

		// Texts and the label, at their printed size, on their points.
		const selected = design.selection.pointIds;
		const drawText = (pointId: string, text: string, sizeMm: number, angle: number, cls: string) => {
			const p = design.points.get(pointId);
			if (!p) return;
			const [x, y] = screen(p.x, p.y);
			const node = el(
				'text',
				{
					x,
					y,
					'font-size': Math.max(1, sizeMm * viewport.zoom),
					'text-anchor': 'middle',
					'dominant-baseline': 'central',
					transform: `rotate(${angle} ${x} ${y})`,
					class: `${cls}${selected.has(pointId) ? ' is-selected' : ''}`,
					'data-point': pointId,
				},
				over
			);
			node.textContent = text;
			// The whole of its box takes a click, not only its letters. (Not measurable while hidden.)
			let box: DOMRect;
			try {
				box = (node as SVGTextElement).getBBox();
			} catch {
				return;
			}
			const hit = el(
				'rect',
				{
					x: box.x,
					y: box.y,
					width: box.width,
					height: box.height,
					transform: `rotate(${angle} ${x} ${y})`,
					class: 'symbol-text-hit',
					'data-point': pointId,
				},
				over
			);
			over.insertBefore(hit, node);
		};
		for (const t of design.symbolTexts) drawText(t.pointId, t.text, t.size, t.angle, 'symbol-text');
		if (design.label) {
			let angle = design.label.angle;
			if (angle > 90 || angle <= -90) angle += 180;
			drawText(
				design.label.pointId,
				labelWording(kind, design.label.text),
				LABEL_SIZE,
				angle,
				'symbol-text symbol-label'
			);
		}
		// The tools change the selection without telling the sketch's listeners: follow it here.
		const selection = JSON.stringify(Object.values(design.selection).map(set => [...(set as Set<string>)]));
		if (selection !== shownSelection) {
			shownSelection = selection;
			queueMicrotask(() => {
				renderPanel();
				renderTools();
			});
		}
	};
	let shownSelection = '';

	// --- The preview on sample geometry, from the graphic as it would be saved. ---
	const updatePreview = () => {
		previewTimer = null;
		preview.replaceChildren();
		if (!ed || !editing) return;
		const compiled = compileDesign(ed.design, draftId, draftName);
		compileWarning = compiled.warning ?? '';
		renderStatus();
		const g = compiled.graphic;
		if (!g) return;
		const sketch = headless(() => new SketchDocument());
		sketch.customSymbols = { [g.type]: g };
		if (isLineType(g.type)) {
			// A short and a long one, to show what stretches. Without a label of their own they print the
			// graphic's wording, or else the type's; with neither, the label's place shows as "Label".
			const own = g.label && !(g.label.text ?? DEFAULT_LABEL[g.type]) ? { label: 'Label' } : {};
			for (const [i, length] of [30, 90].entries()) {
				const a = sketch.addPoint({ x: 0, y: -i * 25 });
				const b = sketch.addPoint({ x: length, y: -i * 25 });
				addLineSymbol(sketch, g.type, a.id, b.id, own);
			}
		} else if (g.type === 'button') {
			// Three sizes, to show what scales with the button.
			let x = 0;
			for (const diameter of [10, 15, 25]) {
				x += diameter / 2;
				addPointSymbol(sketch, 'button', sketch.addPoint({ x, y: 0 }).id, { diameter });
				x += diameter / 2 + 8;
			}
		} else {
			// A notch into the piece and one out of it, and a double notch; a cut line.
			const edgeY = 0;
			const p1 = sketch.addPoint({ x: -40, y: edgeY });
			const p2 = sketch.addPoint({ x: 40, y: edgeY });
			const edge = sketch.addLine(p1.id, p2.id);
			const spots = g.type === 'notch' ? [-25, 0, 25] : [0];
			spots.forEach((x, i) => {
				const p = sketch.addPoint({ x, y: edgeY });
				sketch.addPointOnLineConstraint(p.id, edge.id);
				addPointSymbol(sketch, g.type as 'notch' | 'scissors', p.id, {
					curveId: edge.id,
					side: 1,
					...(g.type === 'notch' && { notchDirection: i === 1 ? 'out' : 'in', count: i === 2 ? 2 : 1 }),
				});
			});
			el('line', { x1: -40, y1: 0, x2: 40, y2: 0, class: 'symbol-preview-edge' }, preview);
			if (g.type === 'notch') {
				el('rect', { x: -40, y: 0, width: 80, height: 12, class: 'symbol-preview-piece' }, preview);
			}
		}
		const { markup, extent } = symbolsMarkup(sketch, { buttonStyle: 'dots', stroke: 'currentColor', strokeWidth: 0.4 });
		const xs = extent.map(p => p[0]).concat([-10, 10]);
		const ys = extent.map(p => p[1]).concat([-10, 10]);
		const [minX, minY] = [Math.min(...xs) - 5, Math.min(...ys) - 5];
		preview.setAttribute('viewBox', `${minX} ${minY} ${Math.max(...xs) + 5 - minX} ${Math.max(...ys) + 5 - minY}`);
		const group = el('g', {}, preview);
		group.innerHTML = markup;
	};
	const schedulePreview = () => {
		if (previewTimer) clearTimeout(previewTimer);
		previewTimer = setTimeout(updatePreview, 200);
	};

	// --- Side panel and toolbar ---
	const renderLibrary = () => {
		const current = getProject()[type()];
		projectText.textContent = current ? `Uses “${current.name}”.` : 'Uses the built-in graphic.';
		dialog.querySelector<HTMLButtonElement>('#btn-symbol-builtin')!.disabled = !current;
		const library = loadSymbolLibrary().filter(g => g.type === type());
		libraryList.replaceChildren(
			...(library.length
				? library.map(g => {
						const row = document.createElement('div');
						row.className = 'symbol-library-item';
						row.dataset.graphic = g.id;
						const name = document.createElement('span');
						name.textContent = g.name;
						row.append(name);
						for (const [action, label] of [
							['use', 'Use'],
							['edit', 'Edit'],
							['delete', 'Delete'],
						]) {
							const b = document.createElement('button');
							b.type = 'button';
							b.className = 'btn-header';
							b.dataset.action = action;
							b.textContent = label;
							b.setAttribute('aria-label', `${label} ${g.name}`);
							row.append(b);
						}
						return row;
					})
				: [Object.assign(document.createElement('p'), { textContent: 'No saved graphics for this symbol.' })])
		);
	};

	/** The printed width of the drawing in mm: its points' extent left to right. */
	const drawingWidth = () => {
		if (!ed) return 0;
		const box = ed.design.getBoundingBox();
		return box ? box.max.x - box.min.x : 0;
	};

	const selectedCurves = () => {
		if (!ed) return [];
		const { selection, lines, circles, arcs, splines, ellipses, ellipticalArcs } = ed.design;
		return [
			...[...selection.lineIds].map(id => lines.get(id)).filter(l => l && l.lineType !== 'spline_handle'),
			...[...selection.circleIds].map(id => circles.get(id)),
			...[...selection.arcIds].map(id => arcs.get(id)),
			...[...selection.splineIds].map(id => splines.get(id)),
			...[...selection.ellipseIds].map(id => ellipses.get(id)),
			...[...selection.ellipticalArcIds].map(id => ellipticalArcs.get(id)),
		].filter((c): c is NonNullable<typeof c> => !!c);
	};
	/** The text or the label whose point is the one point selected. */
	const selectedNote = ():
		| { kind: 'text'; text: SymbolDesignText }
		| { kind: 'label'; label: NonNullable<SymbolSketch['label']> }
		| undefined => {
		const points = ed?.design.selection.pointIds;
		if (!ed || points?.size !== 1) return undefined;
		const [pointId] = points;
		const text = ed.design.symbolTexts.find(t => t.pointId === pointId);
		if (text) return { kind: 'text', text };
		return ed.design.label?.pointId === pointId ? { kind: 'label', label: ed.design.label } : undefined;
	};
	const selectedText = () => {
		const note = selectedNote();
		return note?.kind === 'text' ? note.text : undefined;
	};
	/** The selected lines, circles and arcs, which can be dashed. */
	const dashable = () =>
		selectedCurves().filter(
			(c): c is SketchLine | SketchCircle | SketchArc =>
				c instanceof SketchLine || c instanceof SketchCircle || c instanceof SketchArc
		);

	const renderPanel = () => {
		draftFields.hidden = !editing;
		if (!ed || !editing) {
			partFields.hidden = true;
			return;
		}
		const design = ed.design;
		design.prune();
		const focused = document.activeElement;
		if (focused !== field('draftName')) field('draftName').value = draftName;
		const sizeRow = dialog.querySelector<HTMLElement>('#symbol-size-label')!;
		sizeRow.hidden = !resizes(design.symbolType);
		dialog.querySelector('#symbol-size-name')!.textContent =
			design.symbolType === 'button' ? 'Drawn diameter' : 'Drawn length';
		if (focused !== field('draftSize')) {
			field('draftSize').value = lengthText(design.symbolType === 'button' ? 2 * design.size : design.size);
		}
		dialog.querySelector<HTMLElement>('#symbol-width-label')!.hidden = design.symbolType === 'button';
		if (focused !== field('draftWidth')) field('draftWidth').value = lengthText(drawingWidth());
		dialog.querySelector<HTMLElement>('#symbol-label-row')!.hidden = !isLineType(design.symbolType);
		field('draftLabel').checked = !!design.label;

		const note = selectedNote();
		const text = note?.kind === 'text' ? note.text : undefined;
		const label = note?.kind === 'label' ? note.label : undefined;
		const curves = selectedCurves();
		partFields.hidden = !note && !curves.length;
		dialog.querySelector('#symbol-part-legend')!.textContent = text
			? 'Selected text'
			: label
				? 'Selected label'
				: curves.length > 1
					? `${curves.length} selected`
					: 'Selected shape';
		const shown: Record<string, boolean> = {
			note: !!note,
			text: !!text,
			label: !!label,
			'button-text': !!text && design.symbolType === 'button',
			curve: !note && curves.length > 0,
		};
		for (const row of Array.from(partFields.querySelectorAll<HTMLElement>('[data-part]'))) {
			row.hidden = !shown[row.dataset.part ?? ''];
		}
		field('partText').placeholder = label ? labelWording(design.symbolType, undefined) : '';
		if (note && focused !== field('partText')) field('partText').value = text ? text.text : (label!.text ?? '');
		if (note && focused !== field('partAngle')) {
			field('partAngle').value = String(Number((text ?? label!).angle.toFixed(1)));
		}
		if (text) {
			if (focused !== field('partSize')) field('partSize').value = lengthText(text.size);
			field('partScales').checked = !!text.scales;
		}
		if (label) {
			const type = SYMBOL_LABELS[design.symbolType].toLowerCase();
			dialog.querySelector('#symbol-label-help')!.textContent =
				`Printed on every ${type} without a label of its own; a symbol’s own label, set in its sidebar card, takes over. Left empty, the ${type} prints ${DEFAULT_LABEL[design.symbolType as keyof typeof DEFAULT_LABEL] ? `“${DEFAULT_LABEL[design.symbolType as keyof typeof DEFAULT_LABEL]}”` : 'no label'}. The angle is from the symbol’s line.`;
		}
		const check = (name: string, has: (id: string) => boolean) => {
			const count = curves.filter(c => has(c.id)).length;
			field(name).checked = count > 0 && count === curves.length;
			field(name).indeterminate = count > 0 && count < curves.length;
		};
		check('partFill', id => design.fill.has(id));
		check('partStroke', id => !design.bare.has(id));
		check('partDashed', id => {
			const c = curves.find(x => x.id === id);
			return !!c && 'lineType' in c && c.lineType !== 'solid' && c.lineType !== 'construction';
		});
		renderStatus();
	};

	/** Whether the drawing holds together: the solver's state in plain words. */
	const renderStatus = () => {
		if (!ed || !editing) {
			status.textContent = '';
			return;
		}
		const result = ed.design.lastSolverResult;
		const parts: string[] = [];
		if (textTool) parts.push(DRAW_TOOLS.find(([t]) => t === 'text')![2]);
		if (result?.status === 'OVER_CONSTRAINED' || result?.status === 'MAX_ITERATIONS') {
			parts.push(
				'Over-constrained: some constraints or dimensions contradict each other (shown red). Undo the last one, or select a dimension or badge and press Delete.'
			);
		} else if (result && result.degreesOfFreedom > 0) {
			parts.push(
				resizes(ed.design.symbolType)
					? `${result.degreesOfFreedom} degrees of freedom left: what is free stretches or scales with the symbol.`
					: `${result.degreesOfFreedom} degrees of freedom left: what is free prints where you drew it.`
			);
		} else if (result) parts.push('Fully constrained.');
		if (compileWarning) parts.push(compileWarning);
		status.textContent = parts.join(' ');
		status.classList.toggle('is-error', result?.status === 'OVER_CONSTRAINED' || !!compileWarning);
	};

	/** The active tool's own options, its card from the main sidebar (a tool's modes, a pattern's count). */
	let optionsTool: unknown = null;
	const renderToolOptions = () => {
		const tool = textTool ? null : ed?.interaction.activeToolInstance;
		const panel = tool?.sidebarPanel;
		if (tool === optionsTool && !toolOptions.hidden === !!panel) return;
		optionsTool = tool;
		toolOptions.hidden = !panel;
		toolOptions.replaceChildren();
		if (!panel) return;
		toolOptions.innerHTML = panel.render();
		panel.bindEvents(toolOptions);
	};

	const command = (name: string) => dialog.querySelector<HTMLButtonElement>(`[data-command="${name}"]`)!;
	const renderTools = () => {
		const active = textTool ? 'text' : (ed?.interaction.activeTool ?? 'select');
		for (const b of Array.from(dialog.querySelectorAll<HTMLButtonElement>('.symbol-tools [data-tool]'))) {
			b.classList.toggle('active', b.dataset.tool === active);
			b.setAttribute('aria-pressed', String(b.dataset.tool === active));
			b.disabled = !editing;
		}
		command('dashed').disabled = !dashable().length;
		command('fill').disabled = !selectedCurves().length;
		command('delete').disabled = !ed || !Object.values(ed.design.selection).some(set => (set as Set<string>).size > 0);
		command('undo').disabled = !undoStack.length;
		command('redo').disabled = !redoStack.length;
		command('construction').disabled = !editing;
		const snap = ed?.interaction.isSnappingEnabled ?? true;
		command('snap').classList.toggle('active', snap);
		command('snap').setAttribute('aria-pressed', String(snap));
		command('fit').disabled = !editing;
		renderStatus();
	};

	const render = () => {
		renderLibrary();
		const steps = instructionsFor(type());
		instructions.replaceChildren();
		const title = document.createElement('p');
		title.className = 'symbol-instructions-title';
		title.textContent = steps.title;
		const list = document.createElement('ul');
		for (const s of steps.steps) {
			const item = document.createElement('li');
			item.textContent = s;
			list.append(item);
		}
		instructions.append(title, list);
		renderPanel();
		renderTools();
	};

	// --- Commands ---
	const toggleFill = () => {
		if (!ed) return;
		const curves = selectedCurves();
		if (!curves.length) return;
		const on = !curves.every(c => ed!.design.fill.has(c.id));
		for (const c of curves) {
			if (on) ed.design.fill.add(c.id);
			else ed.design.fill.delete(c.id);
		}
		ed.design.notify();
		ed.interaction.render();
	};
	const setDashed = (on?: boolean) => {
		if (!ed) return;
		const curves = dashable();
		if (!curves.length) return;
		const dashed = (c: SketchLine | SketchCircle | SketchArc) =>
			c.lineType !== 'solid' && c.lineType !== 'construction';
		const value = on ?? !curves.every(dashed);
		ed.design.beginTransaction();
		for (const c of curves) ed.design.setLineType(c.id, value ? 'stitch' : 'solid');
		ed.design.commitTransaction();
		ed.interaction.render();
	};
	const commands: Record<string, () => void> = {
		construction: () => ed?.interaction.toggleConstructionMode(),
		dashed: () => setDashed(),
		fill: toggleFill,
		delete: () => {
			if (!ed) return;
			ed.design.deleteSelected();
			ed.interaction.render();
		},
		undo: () => step(undoStack, redoStack),
		redo: () => step(redoStack, undoStack),
		snap: () => ed?.interaction.toggleSnapping(),
		fit,
	};
	dialog.querySelector('.symbol-tools')!.addEventListener('click', e => {
		const button = (e.target as Element).closest<HTMLButtonElement>('button');
		if (!button || !ed) return;
		if (button.dataset.tool) setTool(button.dataset.tool as ToolType | 'text');
		else commands[button.dataset.command ?? '']?.();
		renderTools();
	});

	/**
	 * The editor's keys, wherever focus is in the dialog (or outside it while it is open, see below).
	 * Typing in a text or number field is the field's; a checkbox, button or select still passes
	 * Delete, Backspace, Escape and undo to the drawing, so a key works after clicking the side panel.
	 */
	const handleKey = (e: KeyboardEvent) => {
		// The app's own shortcuts stay out of the editor; the editor passes its keys to its tools.
		e.stopPropagation();
		// Escape never closes the editor (its buttons do): it is the tools' key, as on the main canvas.
		if (e.key === 'Escape') e.preventDefault();
		const target = (e.target instanceof Element ? e.target : canvas) as HTMLElement;
		const popupOpen = !!ed && !ed.dimensionPopup.classList.contains('hidden');
		// A popup in the dialog closes on its own Escape.
		if (target.closest('.dimension-popup, .tool-popup') || popupOpen) return;
		if (target.matches('input[type="text"], input[type="number"]')) {
			if (e.key === 'Enter') {
				// Enter sets the field (leaving it fires its change) and goes back to the drawing.
				e.preventDefault();
				canvas.focus({ preventScroll: true });
			}
			return;
		}
		if (!ed || !editing || target.matches('textarea, input:not([type="checkbox"]):not([type="radio"])')) return;
		const control = target.matches('input, button, select');
		const { interaction } = ed;
		if (e.ctrlKey || e.metaKey) {
			const key = e.key.toLowerCase();
			if (key === 'z') commands[e.shiftKey ? 'redo' : 'undo']();
			else if (key === 'y') commands.redo();
			else return;
			e.preventDefault();
			return;
		}
		if (e.key === 'Escape') {
			// Any other tool ends what it was doing and gives way to Select; on Select, the selection clears.
			if (textTool || interaction.activeTool !== 'select') setTool('select');
			else interaction.passKey(e);
			renderTools();
			return;
		}
		// On a control, only Delete and Backspace go to the drawing: Space and Enter press the control.
		const deleting = e.code === 'Delete' || e.code === 'Backspace';
		if (control && !deleting) return;
		// Typed off the drawing (on a control, or with focus left on the page), Delete deletes the
		// selection as the Delete button does: the tools take keys only from a drawing in focus.
		if (deleting && interaction.activeTool === 'select' && !canvas.contains(target)) {
			e.preventDefault();
			commands.delete();
			renderTools();
			return;
		}
		if (e.code === 'KeyZ' && !e.altKey) return fit();
		// Alt and a digit pick a way of drawing in the tool's options card, as on the main canvas.
		const mode = e.altKey && /^Digit[1-9]$/.test(e.code);
		if (!PASSED_KEYS.has(e.code) && !mode) return;
		if (e.code === 'Space' || e.code === 'Tab' || deleting) e.preventDefault();
		if (textTool && e.code !== 'Space') textTool = false;
		interaction.passKey(e);
		renderTools();
	};
	dialog.addEventListener('keydown', handleKey);

	// --- Side panel ---
	typeSelect.addEventListener('change', () => {
		if (!confirmDiscard()) {
			typeSelect.value = shownType;
			return;
		}
		shownType = typeSelect.value;
		loadCurrent();
	});
	const onField = (e: Event) => {
		const target = e.target as HTMLInputElement;
		if (!ed || !editing || !(target.name.startsWith('draft') || target.name.startsWith('part'))) return;
		const design = ed.design;
		const live = e.type === 'input';
		const text = selectedText();
		const label = selectedNote()?.kind === 'label' ? design.label : undefined;
		if (target.name === 'partText') {
			const value = cleanText(target.value);
			if (label) {
				// Empty, the label prints the type's own wording.
				if (value) label.text = value;
				else delete label.text;
			} else if (text && value) text.text = value;
			else return;
			if (live) ed.interaction.render();
			else design.notify();
			return;
		}
		if (live) return;
		if (target.name === 'draftName') {
			draftName = target.value.trim() || draftName;
		} else if (target.name === 'draftSize') {
			const value = readLength(target.value);
			if (value) design.resize(design.symbolType === 'button' ? value / 2 : value);
			applyAnchors();
			fit();
		} else if (target.name === 'draftWidth') {
			const value = readLength(target.value);
			const width = drawingWidth();
			if (value && width > 1e-9) design.scaleDrawing(value / width);
			applyAnchors();
			fit();
		} else if (target.name === 'draftLabel') {
			if (target.checked && !design.label) {
				const p = design.addPoint({ x: design.size / 2, y: LABEL_SIZE * 0.6 });
				design.label = { pointId: p.id, angle: 0 };
			} else if (!target.checked && design.label) {
				const id = design.label.pointId;
				design.label = undefined;
				design.removeEntity(id);
			}
		} else if (target.name === 'partSize') {
			const value = readLength(target.value);
			if (text && value) text.size = value;
		} else if (target.name === 'partAngle') {
			const value = Number(target.value);
			const note = text ?? label;
			if (note && Number.isFinite(value)) note.angle = value;
		} else if (target.name === 'partScales') {
			if (text) {
				if (target.checked) text.scales = true;
				else delete text.scales;
			}
		} else if (target.name === 'partFill' || target.name === 'partStroke') {
			for (const c of selectedCurves()) {
				const set = target.name === 'partFill' ? design.fill : design.bare;
				const add = target.name === 'partFill' ? target.checked : !target.checked;
				if (add) set.add(c.id);
				else set.delete(c.id);
				// A curve is always filled, outlined or both.
				if (!design.fill.has(c.id)) design.bare.delete(c.id);
			}
		} else if (target.name === 'partDashed') {
			setDashed(target.checked);
		}
		design.notify();
		ed.interaction.render();
		render();
	};
	form.addEventListener('change', onField);
	form.addEventListener('input', onField);

	const start = (design: SymbolDesign, id: string, name: string) => {
		if (!confirmDiscard()) return;
		load(design, id, name);
	};
	const myName = () => `My ${SYMBOL_LABELS[type()].toLowerCase()}`;
	dialog
		.querySelector('#btn-symbol-new')!
		.addEventListener('click', () => start(blankDesign(type()), newId(), myName()));
	dialog
		.querySelector('#btn-symbol-template')!
		.addEventListener('click', () => start(builtInDesign(type()), newId(), myName()));
	fileInput.addEventListener('click', e => {
		if (!confirmDiscard()) e.preventDefault();
	});
	fileInput.addEventListener('change', async () => {
		const file = fileInput.files?.[0];
		fileInput.value = '';
		if (!file) return;
		// Read locally: nothing is sent anywhere.
		const imported = importSymbolSvg(await file.text());
		if ('error' in imported) {
			showMessage(imported.error);
			return;
		}
		const name = file.name.replace(/\.svg$/i, '');
		const id = newId();
		load(designFromGraphic(newCustomGraphic(id, name, type(), imported)), id, name);
	});

	/** The graphic as saved; null, with a message, when nothing prints. */
	const finished = (): CustomSymbolGraphic | null => {
		if (!ed || !editing) return null;
		const compiled = compileDesign(ed.design, draftId, draftName);
		if (!compiled.graphic) {
			showMessage(compiled.error ?? 'Nothing to save.');
			return null;
		}
		return compiled.graphic;
	};
	const saveToLibrary = (g: CustomSymbolGraphic) => {
		const library = loadSymbolLibrary().filter(x => x.id !== g.id);
		if (!saveSymbolLibrary([...library, structuredClone(g)])) {
			showMessage('Could not save to this browser’s storage; the project still keeps the graphic it uses.');
		}
	};
	dialog.querySelector('#btn-symbol-use')!.addEventListener('click', () => {
		const g = finished();
		if (!g) return;
		saveToLibrary(g);
		onChange(g.type, structuredClone(g));
		saved = serialize();
		render();
	});
	dialog.querySelector('#btn-symbol-save')!.addEventListener('click', () => {
		const g = finished();
		if (!g) return;
		saveToLibrary(g);
		saved = serialize();
		render();
	});
	dialog.querySelector('#btn-symbol-builtin')!.addEventListener('click', () => {
		onChange(type(), undefined);
		render();
	});
	libraryList.addEventListener('click', e => {
		const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
		const id = button?.closest<HTMLElement>('[data-graphic]')?.dataset.graphic;
		const g = id && loadSymbolLibrary().find(x => x.id === id);
		if (!button || !g) return;
		if (button.dataset.action === 'use') onChange(g.type, g);
		else if (button.dataset.action === 'edit') return start(designFromGraphic(g), g.id, g.name);
		else if (window.confirm(`Delete “${g.name}” from your library?`)) {
			saveSymbolLibrary(loadSymbolLibrary().filter(x => x.id !== g.id));
		}
		render();
	});
	dialog.querySelector('#btn-close-symbol-editor')!.addEventListener('click', () => {
		if (confirmDiscard()) dialog.close();
	});
	// The browser's own close on Escape is the tools' Escape here (see the keys above). Escape is
	// held back before anything sees it, wherever focus is: a control that stops the key on its way
	// to the dialog, or focus outside it, would otherwise let the browser close the dialog, and a
	// second Escape in a row closes a dialog even if its cancel event is prevented.
	window.addEventListener(
		'keydown',
		e => {
			if (!dialog.open) return;
			const target = e.target instanceof Element ? e.target : null;
			// Another dialog opened over the editor (a confirmation) keeps its own keys.
			if (target?.closest('dialog') && !dialog.contains(target)) return;
			if (e.key === 'Escape') e.preventDefault();
			// Focus can leave the dialog (a closed popup or menu leaves it on the page): keys typed
			// then are still the editor's, and never reach the pattern behind it.
			if (!target || !dialog.contains(target)) handleKey(e);
		},
		true
	);
	dialog.addEventListener('cancel', e => e.preventDefault());
	dialog.addEventListener('close', () => {
		ed?.interaction.cancelDrawing();
		ed?.dimensions.close();
	});

	return {
		open: () => {
			shownType = typeSelect.value;
			dialog.showModal();
			// Laid out first, so the drawing fits the canvas.
			loadCurrent();
		},
		// A drawing changed since it was last used in the project or saved to the library is
		// unsaved work too, so leaving the page warns about it (PWA-6, SYM-14).
		hasUnsavedChanges: () => dialog.open && editing && serialize() !== saved,
	};
}
