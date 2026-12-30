import logoSvg from './assets/logo.svg?raw';
import { Vec2, type XY } from './math/vector';
import './style.css';
import { DEFAULT_ZOOM } from './constants';
import { SketchDocument } from './model/sketch';
import { getImageBounds } from './model/image';
import { Viewport } from './canvas/viewport';
import { SVGRenderer } from './canvas/renderer';
import { SVG_EXPORT_STYLE } from './canvas/styles';
import { CanvasInteraction } from './canvas/interaction';
import type { SnapReferences } from './canvas/snapping';
import type { ProjectionHost } from './canvas/tools/types';
import { Toolbar, showToast } from './ui/toolbar';
import { Sidebar } from './ui/sidebar';
import { DimensionModal } from './ui/modal';
import { DeleteConstraintDialog, type ConfirmConstraintDelete } from './ui/delete-constraint-dialog';
import { ParametersPopup } from './ui/parameters-popup';
import { bindHeaderMenus, headerMenus } from './ui/headerMenus';
import { bindPrintDialog, printDialogMarkup } from './ui/printDialog';
import { bindPrintLayoutsDialog, printLayoutsDialogMarkup, type LayoutPiece } from './ui/printLayoutsDialog';
import { bindSizeGroupDialog, sizeGroupDialogMarkup } from './ui/sizeGroupDialog';
import { bindHelpDialog, helpDialogMarkup } from './ui/helpDialog';
import { defaultPieces, layoutElementId, layoutGroups, type SizeGroup } from './model/pieces';
import { readExportedSvg, type PrintLayers } from './model/print/pdf';
import { clearRecovery, loadRecovery, storeRecovery } from './storage/recovery';
import { readPrintSettings } from './model/print/layout';
import { defaultPrintLayouts, pageLabel, pageSize } from './model/print/printLayouts';
import { layoutSheet } from './model/print/layoutSheet';
import { loadPreferredSymbolSettings } from './model/symbols';
import { symbolSettingsSection } from './ui/symbolSettings';
import { bindSymbolEditorDialog, symbolEditorDialogMarkup } from './ui/symbolEditorDialog';
import { bindImportPiecesDialog, importPiecesDialogMarkup } from './ui/importPiecesDialog';
import { bindPdfImportWizard, pdfImportWizardMarkup } from './ui/pdfImportWizard';
import {
	bindUnitsSection,
	loadPreferredDisplaySettings,
	savePreferredDisplaySettings,
	unitsSectionMarkup,
} from './ui/unitsSettings';
import { bindProjectSettings, projectSettingsMarkup, type SettingsSection } from './ui/projectSettingsDialog';
import { seamAllowanceSection } from './ui/seamAllowanceSettings';
import { sizesSection } from './ui/sizesSettings';
import { viewsSection } from './ui/viewsSettings';
import { EMPTY_SIZE_SETTINGS } from './model/sizes';
import {
	addPiece,
	deletePiece,
	gradedArtwork,
	importPieces,
	pieceGhostMarkup,
	setSizeOffset,
	sizeLegend,
	sizeStyles,
	switchPiece,
	withPieceSketch,
} from './model/pieceOperations';
import { artworkSvg, buildSketchArtwork } from './model/io/svgIO';
import { outsideViews, readViewSettings } from './model/views';
import { bindSizeBar, sizeBarMarkup } from './ui/sizeBar';
import { ensureSeamAllowance } from './model/project';
import { getDisplaySettings, toDisplayUnit, type DisplaySettings } from './model/units';
import { downloadSvg } from './ui/svgSave';
import { GhostProjectionHost } from './canvas/ghostProjection';
import { projectionsCutBy, projectionsOfPiece, projectionWarning, refreshProjections } from './model/projections';
import { ProjectionConstraint } from './solver/constraints/projection';
import { openFiles, PDF_FILE_TYPE, projectFileTypes } from './ui/filePicker';
import { baseFileName, projectFileName } from './model/io/fileNames';
import { ICONS } from './ui/icons';
import { setupGridToggle } from './ui/gridToggle';
import { setToolIconProvider } from './ui/panels/tools/iconProvider';
import { installParameterCompletion } from './ui/parameterCompletion';
import { preloadFonts, setOnFontLoaded } from './canvas/fonts';
import { initializeGeometryKernel } from './kernel/browser';
import { cycleTheme, getNextTheme, initTheme, onThemeChange } from './theme/themeController';

const PIXELS_PER_INCH = 96;
const PIXELS_PER_MILLIMETER = PIXELS_PER_INCH / 25.4;
const SVG_EXPORT_UNITS = [
	{ id: 'px', label: 'Pixels (px)', scale: 1 },
	{ id: 'mm', label: 'Millimeters (mm)', scale: PIXELS_PER_MILLIMETER },
	{ id: 'cm', label: 'Centimeters (cm)', scale: 10 * PIXELS_PER_MILLIMETER },
	{ id: 'm', label: 'Meters (m)', scale: 1000 * PIXELS_PER_MILLIMETER },
	{ id: 'in', label: 'Inches (in)', scale: PIXELS_PER_INCH },
	{ id: 'ft', label: 'Feet (ft)', scale: 12 * PIXELS_PER_INCH },
	{ id: 'yd', label: 'Yards (yd)', scale: 36 * PIXELS_PER_INCH },
];
const LINE_TYPE_OPTIONS = [
	{ type: 'construction', label: 'Construction Line' },
	{ type: 'centerline', label: 'Centerline' },
	{ type: 'hidden', label: 'Hidden Line' },
	{ type: 'phantom', label: 'Phantom Line' },
	{ type: 'cutting_plane', label: 'Cutting Plane' },
	{ type: 'fold', label: 'Fold Line' },
	{ type: 'stitch', label: 'Stitch Line' },
] as const;

export interface SketcherApp {
	readonly sketch: SketchDocument;
	readonly canvas: SVGSVGElement;
	readonly viewport: Viewport;
	fit(): void;
	setSketchName(name: string): void;
	redraw(): void;
	setGridVisible(visible: boolean): void;
	setReferenceGeometry(references: SnapReferences): void;
	/** Highlights host geometry under the pointer of the Project tool. An empty list hides it. */
	setProjectionCandidate(points: readonly XY[]): void;
	showToast(message: string): void;
	getHoveredId(): string | null;
}

export interface SketcherOptions {
	/** Embedded editors export SVG separately from the host document. */
	svgAction?: 'save' | 'export';
	/** Use the imported or exported filename as the header title. Defaults to true. */
	useFileNameAsSketchName?: boolean;
	onReady?: (editor: SketcherApp) => void;
	/** Called when the grid button is pressed. */
	onGridVisibilityChange?: (visible: boolean) => void;
	/** Adds the Project tool, which picks geometry of the host document. */
	projectionHost?: ProjectionHost;
}

function initApp(options: SketcherOptions): void {
	const app = document.getElementById('app');
	if (!app) return;

	const svgAction = options.svgAction ?? 'export';
	const svgLabel = svgAction === 'save' ? 'Save SVG' : 'Export SVG';
	const isMac =
		typeof navigator !== 'undefined' &&
		(/Mac|iPhone|iPod|iPad/.test(navigator.platform) || /Macintosh|Mac OS X/.test(navigator.userAgent));

	const settingsSections: SettingsSection[] = [
		{
			id: 'units',
			label: 'Units',
			markup: unitsSectionMarkup(),
			bind: section =>
				bindUnitsSection(
					section,
					() => ({ ...sketch.displaySettings }),
					settings => {
						applyDisplaySettings(settings);
						savePreferredDisplaySettings(settings);
					}
				),
		},
		seamAllowanceSection(() => sketch),
		symbolSettingsSection(() => sketch),
		sizesSection(() => sketch),
		viewsSection(() => sketch),
	];

	app.innerHTML = `
		<!-- TOP HEADER -->
		<header class="cad-header">
			<div class="header-start">
				<div class="brand">
					<div class="brand-icon">
						${logoSvg}
					</div>
					<div class="brand-title" title="Prunus Domestic Sewing Pattern CAD">PD S.CAD</div>
				</div>
				<div class="header-divider"></div>
				${headerMenus(isMac, svgAction)}
				<input type="file" id="file-input-image" accept="image/*" hidden />
				<input type="file" id="file-input-svg" accept=".svg,image/svg+xml" hidden />
				<input type="file" id="file-input-pieces" accept=".svg,image/svg+xml,.pdf,application/pdf" hidden />
				<input type="file" id="file-input-pdf" accept=".pdf,application/pdf" multiple hidden />
			</div>

			<div class="sketch-name" id="sketch-name">Untitled Sketch</div>

			<div class="header-actions">
				${sizeBarMarkup()}
				<button class="btn-header btn-icon active" id="btn-snap-header" title="Toggle Snapping" aria-label="Toggle Snapping">
					${ICONS.snap}
				</button>
				<div class="construction-control">
					<button class="btn-header btn-icon" id="btn-construction-header" title="Toggle Construction Line (X)" aria-label="Toggle Construction Line" aria-pressed="false">
						${ICONS.construction}
					</button>
					<button class="btn-header btn-icon construction-menu-toggle" id="btn-construction-menu" title="Choose line type" aria-label="Choose line type" aria-controls="construction-menu" aria-expanded="false">
						<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="m3 5 3 3 3-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
					</button>
					<div class="construction-menu" id="construction-menu" role="group" aria-label="Line type" hidden>
						${LINE_TYPE_OPTIONS.map(
							({ type, label }) =>
								`<button type="button" id="construction-mode-${type}" aria-pressed="false">${ICONS[type]}${label}</button>`
						).join('')}
					</div>
				</div>
				<div class="header-divider"></div>
				<button class="btn-header btn-icon" id="btn-parameters" title="Parameters (${isMac ? 'Cmd+P' : 'Ctrl+P'})" aria-label="Parameters">
					${ICONS.parameters}
				</button>
				<div class="header-divider"></div>
				<a class="btn-header btn-icon" href="https://github.com/RagingRoosevelt/SewingPatternSketcher" target="_blank" rel="noopener" title="GitHub" aria-label="GitHub">
					${ICONS.github}
				</a>
			</div>
		</header>

		<!-- MAIN WORKSPACE -->
		<div class="cad-workspace">
			<!-- LEFT TOOLBAR -->
			<aside class="cad-toolbar" id="toolbar"></aside>

			<!-- CANVAS VIEWPORT -->
			<main class="cad-canvas-container">
				<svg id="cad-svg"></svg>
			</main>

			<!-- RIGHT SIDEBAR -->
			<aside class="cad-sidebar" id="sidebar" aria-label="Inspector"></aside>
		</div>

		<!-- BOTTOM STATUS BAR -->
		<footer class="cad-footer">
			<div class="footer-coords">
				<span>X: <strong id="coord-x">0.0</strong> <span class="coord-unit">mm</span></span>
				<span>Y: <strong id="coord-y">0.0</strong> <span class="coord-unit">mm</span></span>
				<span>Zoom: <strong id="zoom-level">${Math.round(DEFAULT_ZOOM * 100)}%</strong></span>
			</div>
			<div class="footer-status">
				<span>Constraint Solver: <strong id="solver-time">0.0 ms</strong></span>
				<span>Region Solver: <strong id="region-solver-time" title="Time for the last region calculation">0.0 ms</strong></span>
				<button type="button" class="dof-badge status-fully" id="dof-status-badge" aria-pressed="false">
					<span class="dof-indicator"></span>
					<span id="dof-status-label">Fully Defined (0 DoF)</span>
					<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M8 1v14M1 8h14M5.5 3.5 8 1l2.5 2.5M5.5 12.5 8 15l2.5-2.5M3.5 5.5 1 8l2.5 2.5M12.5 5.5 15 8l-2.5 2.5"/>
					</svg>
				</button>
			</div>
		</footer>

		<dialog class="svg-export-dialog" id="svg-export-dialog" aria-labelledby="svg-export-title">
			<form method="dialog">
				<h2 id="svg-export-title">${svgLabel}</h2>
				<label class="svg-export-row">
					File name
					<input type="text" name="fileName" autocomplete="off" spellcheck="false" pattern=".*\\S.*" required />
				</label>
				<label class="svg-export-row">
					Units
					<select name="units" autofocus>
						${SVG_EXPORT_UNITS.map(
							({ id, label }) => `<option value="${id}"${id === 'mm' ? ' selected' : ''}>${label}</option>`
						).join('')}
					</select>
				</label>
				<label class="svg-export-row">
					Line width (mm)
					<input type="number" name="strokeWidth" min="0.001" step="any" value="${SVG_EXPORT_STYLE.strokeWidth}" required />
				</label>
				<label class="svg-export-row" id="svg-export-arrange-row" hidden>
					Arrange pieces
					<select name="arrange"></select>
				</label>
				<fieldset>
					<legend>Draw in the SVG</legend>
					<label><input type="checkbox" name="layers" value="solid" checked /> Solid geometry</label>
					<label><input type="checkbox" name="layers" value="engineeringLines" checked /> Engineering lines</label>
					<label><input type="checkbox" name="layers" value="regions" checked /> Region fills</label>
					<label><input type="checkbox" name="layers" value="images" checked /> Reference images</label>
					<label><input type="checkbox" name="layers" value="dimensions" /> Dimensions and angles</label>
				</fieldset>
				<p>These choose what is drawn. The whole project (every piece, layer and setting) is saved in the SVG either way, so it reopens fully editable.</p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-cancel-svg-export">Cancel</button>
					<button type="submit" class="btn-header primary">${svgLabel}</button>
				</div>
			</form>
		</dialog>
		${projectSettingsMarkup(settingsSections)}
		${printDialogMarkup()}
		${printLayoutsDialogMarkup()}
		${sizeGroupDialogMarkup()}
		${helpDialogMarkup()}
		${symbolEditorDialogMarkup()}
		${importPiecesDialogMarkup()}
		${pdfImportWizardMarkup()}
	`;

	// Elements
	const svg = document.getElementById('cad-svg') as unknown as SVGSVGElement;
	const toolbarContainer = document.getElementById('toolbar') as HTMLElement;
	const sidebarContainer = document.getElementById('sidebar') as HTMLElement;
	bindHeaderMenus(app.querySelector<HTMLElement>('.cad-header')!);
	const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
	const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
	const btnSnapHeader = document.getElementById('btn-snap-header') as HTMLButtonElement;
	const btnRegionsHeader = document.getElementById('btn-regions-header') as HTMLButtonElement;
	const btnConstraintBadgesHeader = document.getElementById('btn-constraint-badges-header') as HTMLButtonElement;
	const btnDimensionsHeader = document.getElementById('btn-dimensions-header') as HTMLButtonElement;
	const btnConstructionHeader = document.getElementById('btn-construction-header') as HTMLButtonElement;
	const btnConstructionMenu = document.querySelector<HTMLButtonElement>('#btn-construction-menu')!;
	const constructionMenu = document.querySelector<HTMLElement>('#construction-menu')!;
	const constructionControl = constructionMenu.parentElement!;
	const constructionOptions = LINE_TYPE_OPTIONS.map(mode => ({
		...mode,
		button: constructionMenu.querySelector<HTMLButtonElement>(`#construction-mode-${mode.type}`)!,
	}));
	const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement;
	const btnImport = document.getElementById('btn-import') as HTMLButtonElement;
	const fileInputSvg = document.getElementById('file-input-svg') as HTMLInputElement;
	const fileInputImage = document.getElementById('file-input-image') as HTMLInputElement;
	const btnSvg = document.getElementById(`btn-${svgAction}`) as HTMLButtonElement;
	const btnTheme = document.getElementById('btn-theme') as HTMLButtonElement;
	const canvasContainer = document.querySelector('.cad-canvas-container') as HTMLElement;

	const coordX = document.getElementById('coord-x') as HTMLElement;
	const coordY = document.getElementById('coord-y') as HTMLElement;
	const zoomLevel = document.getElementById('zoom-level') as HTMLElement;
	const solverTime = document.getElementById('solver-time') as HTMLElement;
	const regionSolverTime = document.getElementById('region-solver-time') as HTMLElement;
	const dofStatusBadge = document.getElementById('dof-status-badge') as HTMLButtonElement;
	const dofStatusLabel = document.getElementById('dof-status-label') as HTMLElement;

	// Initialization of Architecture
	const sketch = new SketchDocument();
	sketch.solverCoordinator.onConstraintRejected(() => {
		queueMicrotask(() => showToast('Failed to solve'));
	});
	sketch.solverCoordinator.onReferenceCreated(() => {
		queueMicrotask(() => showToast('Reference dimension created'));
	});
	const canvasRect = svg.getBoundingClientRect();
	const viewport = new Viewport(canvasRect.width || 800, canvasRect.height || 600);
	const renderer = new SVGRenderer(svg);
	renderer.onRegionSolve = elapsedMs => {
		regionSolverTime.textContent = `${elapsedMs.toFixed(2)} ms`;
	};
	const interaction = new CanvasInteraction(svg, sketch, viewport, renderer);
	// The Project tool picks from the edited piece's ghosts (PCE-15), else from an embedding host (DRW-14).
	const ghostProjection = new GhostProjectionHost(
		sketch,
		viewport,
		svg,
		points => {
			interaction.projectTool.setCandidate(points);
			if (interaction.activeTool === 'project') interaction.updateToolPreview();
		},
		options.projectionHost
	);
	interaction.setProjectionHost(ghostProjection);
	const toolbar = new Toolbar(toolbarContainer, sketch, interaction);
	const sidebar = new Sidebar(sidebarContainer, sketch, interaction);
	const dimModal = new DimensionModal(sketch);
	const deleteConstraintDialog = new DeleteConstraintDialog();
	const paramModal = new ParametersPopup(sketch);

	const confirmConstraintDelete: ConfirmConstraintDelete = constraints => deleteConstraintDialog.open(constraints);
	interaction.onConfirmConstraintDelete = confirmConstraintDelete;
	sidebar.onConfirmConstraintDelete = confirmConstraintDelete;
	// Removing what another piece projects asks first; its projections keep their shape, unlinked (PCE-15).
	const confirmProjectedRemoval = (ids: Iterable<string>) => {
		const warning = projectionWarning(projectionsCutBy(sketch, ids));
		return !warning || window.confirm(warning);
	};
	interaction.confirmProjectedRemoval = confirmProjectedRemoval;
	sidebar.confirmProjectedRemoval = confirmProjectedRemoval;

	const btnParameters = document.getElementById('btn-parameters') as HTMLButtonElement;
	document.getElementById('btn-edit-parameters')!.onclick = () => btnParameters.click();
	btnParameters?.addEventListener('click', () => {
		paramModal.toggle();
	});

	// Connect callbacks
	interaction.onEditDimension = (constraint, screenPos, isNew) => {
		dimModal.open(constraint, screenPos, isNew);
		return isNew && !constraint.isReference;
	};

	interaction.onToolChange = tool => {
		toolbar.setActiveButton(tool);
		sidebar.render();
	};

	interaction.onViewportChange = () => {
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
	};

	interaction.onConstructionChange = (active, lineType) => {
		toolbar.setConstructionActive(active);
		btnConstructionHeader.classList.toggle('active', active);
		btnConstructionHeader.setAttribute('aria-pressed', String(active));
		for (const { type, button } of constructionOptions) {
			button.setAttribute('aria-pressed', String(type === lineType));
		}
		if (btnConstructionHeader.dataset.lineType === lineType) return;
		const { label } = constructionOptions.find(option => option.type === lineType)!;
		btnConstructionHeader.dataset.lineType = lineType;
		btnConstructionHeader.innerHTML = ICONS[lineType];
		btnConstructionHeader.title = `Toggle ${label} (X)`;
		btnConstructionHeader.setAttribute('aria-label', `Toggle ${label}`);
	};
	interaction.updateConstructionState();

	interaction.onSnappingChange = active => {
		toolbar.setSnappingActive(active);
		btnSnapHeader?.classList.toggle('active', active);
	};
	btnSnapHeader?.classList.toggle('active', interaction.isSnappingEnabled);

	// Resize handling
	function handleResize(): void {
		const rect = svg.getBoundingClientRect();
		if (!viewport.resize(rect.width, rect.height)) return;
		interaction.cancelAnimation();
		interaction.render();
		interaction.onViewportChange?.();
	}

	new ResizeObserver(handleResize).observe(svg);

	setOnFontLoaded(() => {
		renderer.render(sketch, viewport);
	});

	// Track cursor coordinates
	svg.addEventListener('mousemove', e => {
		const rect = svg.getBoundingClientRect();
		const screen = new Vec2(e.clientX - rect.left, e.clientY - rect.top);
		const snap = interaction.isSnappingEnabled ? interaction.findSnap(screen) : null;
		const world = snap ? snap.worldPos : viewport.screenToWorld(screen);
		const { subStep } = viewport.getGridStep();
		// Coordinates are decimals in the display unit, at a precision the grid can resolve.
		const decimals = Math.max(0, Math.ceil(-Math.log10(toDisplayUnit(subStep))));
		coordX.textContent = toDisplayUnit(world.x).toFixed(decimals);
		coordY.textContent = toDisplayUnit(world.y).toFixed(decimals);
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
	});

	// Unsaved work: the sketch differs from what was last opened, saved or started (PWA-6).
	let savedSketch = '';
	// Settings saved with the file count too, not only the drawing.
	const savedState = () =>
		JSON.stringify([
			sketch.takeSnapshot(),
			sketch.sizeSettings,
			sketch.displaySettings,
			sketch.printSettings,
			sketch.printLayouts,
			sketch.symbolSettings,
			sketch.customSymbols,
			sketch.pieces,
			sketch.activePieceId,
		]);
	const markSaved = () => {
		savedSketch = savedState();
		if (svgAction === 'save') clearRecovery();
	};
	// The symbol editor's drawing, not yet used in the project, counts too (set once it is bound).
	let symbolDraftUnsaved = () => false;
	const hasUnsavedWork = () => savedState() !== savedSketch || symbolDraftUnsaved();
	const confirmDiscard = (question: string) =>
		!hasUnsavedWork() || window.confirm(`${question} Unsaved changes will be lost.`);
	// The starting state is saved, but any stored work waits to be offered back first.
	queueMicrotask(() => {
		savedSketch = savedState();
	});
	// Unsaved work is copied to storage as it changes, and offered back on the next start (PWA-7).
	let recoveryTimer = 0;
	let recoveryOff = false;
	const keepRecovery = () => {
		if (svgAction !== 'save') return;
		clearTimeout(recoveryTimer);
		recoveryTimer = window.setTimeout(() => {
			if (!hasUnsavedWork()) return clearRecovery();
			const stored = storeRecovery(
				sketch.exportSVG({ panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom }),
				sceneFileName
			);
			if (!stored && !recoveryOff) showToast('Recovery is off: browser storage is full or unavailable.');
			recoveryOff = !stored;
		}, 1000);
	};
	const offerRecovery = () => {
		const work = svgAction === 'save' ? loadRecovery() : null;
		if (!work) return;
		const when = work.savedAt ? new Date(work.savedAt).toLocaleString() : 'an earlier session';
		const name = work.fileName ? ` of ${work.fileName}` : '';
		if (!window.confirm(`Restore the unsaved work${name} from ${when}? Cancel discards it.`)) {
			clearRecovery();
			return;
		}
		// Restored work stays unsaved, and stays stored, until it is saved.
		if (!openSvgText(work.svg, work.fileName ?? 'Recovered sketch', true)) clearRecovery();
	};
	setTimeout(offerRecovery, 0);
	if (svgAction === 'save') {
		// Embedded editors leave unsaved work to their host page.
		window.addEventListener('beforeunload', e => {
			if (hasUnsavedWork()) e.preventDefault();
		});
	}

	function updateUndoRedoButtons(): void {
		if (interaction.isDrawingSpline()) {
			btnUndo.disabled = !interaction.canUndoSplinePoint();
			btnRedo.disabled = !interaction.canRedoSplinePoint();
		} else {
			btnUndo.disabled = !sketch.canUndo();
			btnRedo.disabled = !sketch.canRedo();
		}
	}

	function updateDofStatus(): void {
		const res = sketch.lastSolverResult;
		const dof = res ? res.degreesOfFreedom : 0;
		const status = res ? res.status : 'CONVERGED';

		let statusClass = 'status-under';
		let statusLabel = `Under-constrained (${dof} DoF)`;

		if (status === 'OVER_CONSTRAINED') {
			statusClass = 'status-conflict';
			statusLabel = 'Over-constrained / Conflict';
		} else if (status === 'CONVERGED' && dof === 0) {
			statusClass = 'status-fully';
			statusLabel = 'Fully Defined (0 DoF)';
		}

		dofStatusBadge.className = `dof-badge ${statusClass}`;
		dofStatusLabel.textContent = statusLabel;
		dofStatusBadge.setAttribute('aria-pressed', String(renderer.showDegreesOfFreedom));
		dofStatusBadge.setAttribute('aria-label', `${statusLabel}. Show degrees of freedom`);
		dofStatusBadge.title = renderer.showDegreesOfFreedom
			? 'Hide degrees of freedom. Purple arrows show point motion, orange arrows show radius changes. Linked points may move together.'
			: 'Show remaining degrees of freedom';
	}

	dofStatusBadge.addEventListener('click', () => {
		renderer.showDegreesOfFreedom = !renderer.showDegreesOfFreedom;
		updateDofStatus();
		interaction.render();
	});
	updateDofStatus();

	// The active piece's ghosts (PCE-10), drawn dimmed in its frame; rebuilt only when they change.
	const snapshotIds = new WeakMap<object, number>();
	let nextSnapshotId = 0;
	let backdropKey = '';
	const updatePieceBackdrop = () => {
		const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
		const ghosted = new Set(active?.ghosts?.map(g => g.pieceId));
		const key = JSON.stringify([
			sketch.activePieceId,
			active?.ghosts,
			sketch.pieces
				.filter(p => ghosted.has(p.id))
				.map(
					p =>
						p.snapshot && (snapshotIds.get(p.snapshot) ?? snapshotIds.set(p.snapshot, ++nextSnapshotId).get(p.snapshot))
				),
			sketch.getAllParameters().map(p => p.value),
		]);
		if (key === backdropKey) return;
		backdropKey = key;
		renderer.setPieceBackdrop(
			pieceGhostMarkup(sketch, pieceSketch =>
				buildSketchArtwork(pieceSketch, undefined, 1, { regions: false, dimensions: false, images: false })
			)
		);
	};
	// Projections follow their source pieces and ghosts (PCE-15): resolved again when one changes.
	let projectionKey = '';
	const updateProjections = () => {
		const links = [...sketch.constraints.values()].filter(
			(c): c is ProjectionConstraint => c instanceof ProjectionConstraint
		);
		const sources = new Set(links.map(l => l.source.pieceId));
		const key = links.length
			? JSON.stringify([
					sketch.activePieceId,
					links.map(l => [l.id, !!l.ownLineType]),
					sketch.pieces.find(p => p.id === sketch.activePieceId)?.ghosts,
					sketch.pieces
						.filter(p => sources.has(p.id))
						.map(p => [
							p.name,
							p.snapshot &&
								(snapshotIds.get(p.snapshot) ?? snapshotIds.set(p.snapshot, ++nextSnapshotId).get(p.snapshot)),
						]),
					sketch.getAllParameters().map(p => p.value),
				])
			: '';
		if (key !== projectionKey) {
			projectionKey = key;
			if (key) refreshProjections(sketch);
		}
		const available = ghostProjection.available();
		const projectButton = document.querySelector<HTMLElement>('[data-tool="project"]');
		if (projectButton) projectButton.style.display = available ? '' : 'none';
		if (interaction.activeTool === 'project' && !available) interaction.setTool('select');
	};
	updateProjections();
	const currentView = () => ({ panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom });
	const showView = (view: { panX: number; panY: number; zoom: number } | undefined) => {
		if (view) {
			viewport.panX = view.panX;
			viewport.panY = view.panY;
			viewport.zoom = view.zoom;
			interaction.render();
		} else {
			interaction.fitToView(false);
		}
	};
	const sizeGroupDialog = bindSizeGroupDialog(document.getElementById('size-group-dialog') as HTMLDialogElement);
	sidebar.pieceActions = {
		switchTo: id => {
			interaction.setTool('select');
			showView(switchPiece(sketch, id, currentView()));
			updateUndoRedoButtons();
		},
		add: copyOf => {
			const source = copyOf && sketch.pieces.find(p => p.id === copyOf);
			const piece = addPiece(sketch, source ? `${source.name} copy` : `Piece ${sketch.pieces.length + 1}`, copyOf);
			interaction.setTool('select');
			showView(switchPiece(sketch, piece.id, currentView()));
			updateUndoRedoButtons();
		},
		remove: id => {
			const piece = sketch.pieces.find(p => p.id === id);
			if (!piece) return;
			const projecting = projectionsOfPiece(sketch, id);
			const total = projecting.reduce((n, p) => n + p.count, 0);
			const unlinks = total
				? ` ${projecting.map(p => p.pieceName).join(', ')} ${projecting.length > 1 ? 'project' : 'projects'} ${total === 1 ? 'an element' : `${total} elements`} from it, which will keep their current shape, unlinked.`
				: '';
			if (!window.confirm(`Delete the piece ${piece.name}? This cannot be undone.${unlinks}`)) return;
			const wasActive = id === sketch.activePieceId;
			const view = deletePiece(sketch, id, currentView());
			if (wasActive) showView(view);
			updateUndoRedoButtons();
		},
		arrange: (pieceId, groupId) => {
			const piece = sketch.pieces.find(p => p.id === pieceId);
			const group =
				piece &&
				layoutGroups(
					piece,
					sketch.sizeSettings.sizes.map(size => size.id)
				).find(g => g.id === groupId);
			if (!piece || !group) return;
			const sizes = group.sizeIds.flatMap(id => {
				const size = sketch.sizeSettings.sizes.find(x => x.id === id);
				const artwork = size && pieceArtwork(pieceId, [id]);
				return size && artwork
					? [{ id, name: size.name, color: size.color, artwork, offset: group.offsets?.[id] ?? { x: 0, y: 0 } }]
					: [];
			});
			sizeGroupDialog.open(piece.name, sizes, (sizeId, offset) =>
				setSizeOffset(sketch, pieceId, groupId, sizeId, offset)
			);
		},
	};

	sketch.onChange(() => {
		keepRecovery();
		updatePieceBackdrop();
		updateProjections();
		solverTime.textContent = `${sketch.lastSolveTimeMs.toFixed(2)} ms`;
		if (interaction.activeTool === 'transform' || interaction.activeTool === 'image') interaction.render();
		else renderer.render(sketch, viewport);
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
		updateUndoRedoButtons();
		updateDofStatus();
	});

	// Header Actions
	function undo(): void {
		if (interaction.isDrawingSpline()) {
			if (interaction.undoSplinePoint()) {
				showToast('Spline: Undo point');
			}
			return;
		}
		if (interaction.undoSketch()) {
			showToast('Undo');
		}
	}
	btnUndo.addEventListener('click', undo);

	function redo(): void {
		if (interaction.isDrawingSpline()) {
			if (interaction.redoSplinePoint()) {
				showToast('Spline: Redo point');
			}
			return;
		}
		if (sketch.redo()) {
			renderer.render(sketch, viewport);
			showToast('Redo');
		}
	}

	btnRedo.addEventListener('click', redo);

	function fitToView(smooth = true): void {
		interaction.fitToView(smooth);
	}

	btnFitView.addEventListener('click', () => fitToView(true));

	function applyDisplaySettings(settings: DisplaySettings): void {
		sketch.setDisplaySettings(settings);
		app!.querySelectorAll('.coord-unit').forEach(el => (el.textContent = getDisplaySettings().unit));
	}
	bindSizeBar(app!, sketch, showToast);
	const projectSettings = bindProjectSettings(
		document.getElementById('project-settings-dialog') as HTMLDialogElement,
		settingsSections
	);
	document.getElementById('btn-project-settings')!.addEventListener('click', () => projectSettings.open());

	// Each piece's print artwork in its own frame (PCE-7).
	/** A piece's print artwork for the given sizes, each shifted by its offset in its size group (PCE-11). */
	const pieceArtwork = (
		pieceId: string,
		sizeIds: readonly string[],
		layers: PrintLayers = {},
		offsets?: SizeGroup['offsets'],
		viewIds?: readonly string[]
	) => {
		const strokeWidth = exportStrokeWidth.valueAsNumber || undefined;
		return withPieceSketch(sketch, pieceId, pieceSketch =>
			readExportedSvg(
				artworkSvg(
					gradedArtwork(
						pieceSketch,
						sizeIds,
						(sizeSketch, sizeHidden) => {
							// Elements in none of the chosen views are left out (VIEW-4).
							const hiddenIds = viewIds
								? new Set([
										...sizeHidden,
										...sizeSketch.hiddenIdsWhere(e => outsideViews(e, sketch.viewSettings, viewIds)),
									])
								: sizeHidden;
							return buildSketchArtwork(
								sizeSketch,
								undefined,
								1,
								{
									regions: !!layers.regions,
									images: false,
									dimensions: !!layers.dimensions,
									construction: !!layers.construction,
									drawingLineTypes: layers.lineTypes,
									hiddenIds,
									strokeWidth,
									padding: exportStrokeWidth.valueAsNumber || 0.2,
								},
								// Dimensions are drawn as on the canvas, then read back like the rest.
								layers.dimensions ? renderer.exportDimensions(sizeSketch, viewport, strokeWidth) : undefined
							);
						},
						offsets
					)
				),
				layers
			)
		);
	};
	/** Each piece's layout elements: one per size group holding a chosen size (PCE-11). */
	const printPieces = (
		sizeIds: readonly string[] = [],
		layers: PrintLayers = {},
		viewIds?: readonly string[]
	): LayoutPiece[] =>
		sketch.pieces.flatMap(piece => {
			if (viewIds && outsideViews(piece, sketch.viewSettings, viewIds)) return [];
			const all = sketch.sizeSettings.sizes;
			const groups = layoutGroups(
				piece,
				all.map(size => size.id)
			);
			return groups.flatMap(group => {
				const chosen = all.length ? group.sizeIds.filter(id => sizeIds.includes(id)) : [];
				if (all.length && !chosen.length) return [];
				const artwork = pieceArtwork(piece.id, chosen, layers, group.offsets, viewIds);
				if (!artwork) return [];
				const name =
					groups.length > 1
						? `${piece.name} (${group.sizeIds.map(id => all.find(size => size.id === id)?.name).join(', ')})`
						: piece.name;
				return [{ id: layoutElementId(piece, groups, group), name, artwork }];
			});
		});
	/** A print layout's places and printed pages for the saved SVG (FIL-4), as the layout editor has them. */
	const svgArrangement = (pageId: string) => {
		const layouts = sketch.printLayouts;
		const layout = layouts.layouts.find(l => l.pageId === pageId);
		const size = pageSize(layouts, pageId);
		if (!layout || !size) return undefined;
		const pieces = printPieces(sketch.sizeSettings.sizes.map(size => size.id));
		// The pattern info box too, with the sizes the SVG draws (PRJ-7).
		const shown = sketch.sizeSettings.sizes.filter(s => !sketch.sizeSettings.hidden.includes(s.id)).map(s => s.id);
		const info = { info: sketch.printLayouts.info, sizes: sizeStyles(sketch, shown) };
		return layoutSheet(layout, pieces, readPrintSettings(sketch.printSettings), size, info) ?? undefined;
	};
	let afterArrange: (() => void) | null = null;
	const layoutsDialogElement = document.getElementById('print-layouts-dialog') as HTMLDialogElement;
	const printLayoutsDialog = bindPrintLayoutsDialog(
		layoutsDialogElement,
		// With their dimensions, which can be shown and moved, and the construction lines that print (PRJ-5).
		() =>
			printPieces(
				sketch.sizeSettings.sizes.map(size => size.id),
				{ dimensions: true, construction: sketch.printSettings.construction }
			),
		() => sketch.printLayouts,
		() => sketch.printSettings,
		layouts => {
			sketch.printLayouts = layouts;
			// Layouts are not drawing changes, so they would not reach the recovery copy otherwise.
			keepRecovery();
		},
		() =>
			sizeStyles(
				sketch,
				sketch.sizeSettings.sizes.map(size => size.id)
			)
	);
	layoutsDialogElement.addEventListener('close', () => {
		afterArrange?.();
		afterArrange = null;
	});
	document.getElementById('btn-print-layouts')!.addEventListener('click', () => printLayoutsDialog.open());
	const helpDialog = bindHelpDialog(document.getElementById('help-dialog') as HTMLDialogElement);
	for (const page of ['about', 'changelog', 'roadmap'] as const) {
		document.getElementById(`btn-help-${page}`)!.addEventListener('click', () => helpDialog.open(page));
	}
	const symbolEditor = bindSymbolEditorDialog(
		document.getElementById('symbol-editor-dialog') as HTMLDialogElement,
		() => sketch.customSymbols,
		(type, graphic) => {
			const next = { ...sketch.customSymbols };
			if (graphic) next[type] = graphic;
			else delete next[type];
			sketch.customSymbols = next;
			sketch.notify();
		},
		showToast
	);
	symbolDraftUnsaved = symbolEditor.hasUnsavedChanges;
	document.getElementById('btn-symbol-graphics')!.addEventListener('click', () => symbolEditor.open());
	// In the Parameters dialog, names typed in rows not saved yet count too.
	installParameterCompletion(input => [
		...sketch.getAllParameters().map(p => p.name),
		...Array.from(input.closest('dialog')?.querySelectorAll<HTMLInputElement>('[data-parameter-name]') ?? [], el =>
			el.value.trim()
		).filter(Boolean),
	]);

	const printDialog = bindPrintDialog(
		document.getElementById('print-dialog') as HTMLDialogElement,
		{
			getPieces: printPieces,
			getSizes: () => sketch.sizeSettings.sizes.map(({ id, name }) => ({ id, name })),
			getViews: () => ({
				word: sketch.viewSettings.word,
				views: sketch.viewSettings.views.map(({ id, name }) => ({ id, name })),
			}),
			legend: sizeIds => sizeLegend(sketch, sizeIds),
			sizeStyles: sizeIds => sizeStyles(sketch, sizeIds),
			getLayouts: () => sketch.printLayouts,
			setLayouts: layouts => {
				sketch.printLayouts = layouts;
				keepRecovery();
			},
			getSettings: () => sketch.printSettings,
			setSettings: settings => {
				sketch.printSettings = settings;
				keepRecovery();
			},
			arrange: (pageId, done) => {
				afterArrange = done;
				printLayoutsDialog.open(pageId);
			},
		},
		pdf => {
			const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
			const link = document.createElement('a');
			link.href = url;
			link.download = `${baseFileName(sketchName.textContent ?? '') || 'sketch'}.pdf`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		},
		showToast
	);
	document.getElementById('btn-print')!.addEventListener('click', () => printDialog.open());
	// The layout editor's way to Print PDF, the reverse of its Arrange pieces… button.
	document.getElementById('btn-layouts-print')!.addEventListener('click', () => {
		// Opened from Print PDF: closing goes back there, and its close handler brings Print PDF up to date.
		const fromPrint = afterArrange !== null;
		layoutsDialogElement.close();
		// Print PDF starts on the page size the editor showed last (its saved active page).
		if (!fromPrint) printDialog.open();
	});
	applyDisplaySettings(loadPreferredDisplaySettings());
	// Every project has a seam allowance (PRJ-3); adding it is not an undoable edit.
	const prepareProject = () => {
		if (ensureSeamAllowance(sketch)) sketch.clearHistory();
	};
	prepareProject();

	const gridToggle = setupGridToggle(document.getElementById('grid-toggle') as HTMLButtonElement, visible => {
		updateGridVisibility(visible);
		options.onGridVisibilityChange?.(visible);
	});

	function setGridVisible(visible: boolean): void {
		gridToggle.setVisible(visible);
		updateGridVisibility(visible);
	}

	function updateGridVisibility(visible: boolean): void {
		renderer.setGridVisible(visible);
		interaction.render();
	}

	btnSnapHeader?.addEventListener('click', () => {
		interaction.toggleSnapping();
	});

	// The button shows the theme it switches to.
	function updateThemeButton(): void {
		const next = getNextTheme();
		const label = `Switch to ${next.label} Theme`;
		const icon = ICONS[`theme_${next.id}` as keyof typeof ICONS] ?? ICONS.theme_light;
		btnTheme.innerHTML = `<span>${icon}</span>${next.label} Theme`;
		btnTheme.title = label;
		btnTheme.setAttribute('aria-label', label);
	}
	onThemeChange(updateThemeButton);
	updateThemeButton();
	btnTheme.addEventListener('click', () => {
		cycleTheme();
	});

	for (const [btn, setVisible] of [
		[btnRegionsHeader, (v: boolean) => renderer.setRegionsVisible(v)],
		[btnConstraintBadgesHeader, (v: boolean) => renderer.setConstraintBadgesVisible(v)],
		[btnDimensionsHeader, (v: boolean) => renderer.setDimensionsVisible(v)],
	] as const) {
		btn?.addEventListener('click', () => {
			const visible = btn.getAttribute('aria-checked') !== 'true';
			btn.setAttribute('aria-checked', String(visible));
			setVisible(visible);
		});
	}

	btnConstructionHeader.addEventListener('click', () => {
		setConstructionMenuOpen(false);
		interaction.toggleConstructionMode();
	});
	function setConstructionMenuOpen(open: boolean): void {
		constructionMenu.hidden = !open;
		btnConstructionMenu.setAttribute('aria-expanded', String(open));
	}
	btnConstructionMenu.addEventListener('click', () => {
		const open = constructionMenu.hidden;
		setConstructionMenuOpen(open);
		if (open) {
			const lineType = btnConstructionHeader.dataset.lineType;
			const option = constructionOptions.find(option => option.type === lineType) ?? constructionOptions[0];
			option.button.focus();
		}
	});
	for (const { type, button } of constructionOptions) {
		button.addEventListener('click', () => {
			interaction.setConstructionLineType(type);
			setConstructionMenuOpen(false);
			btnConstructionMenu.focus();
		});
	}
	constructionControl.addEventListener('keydown', e => {
		if (constructionMenu.hidden) return;
		e.stopPropagation();
		if (e.key === 'Escape') {
			setConstructionMenuOpen(false);
			btnConstructionMenu.focus();
		}
	});
	constructionControl.addEventListener('focusout', e => {
		if (!constructionControl.contains(e.relatedTarget as Node | null)) setConstructionMenuOpen(false);
	});
	document.addEventListener('pointerdown', e => {
		if (!constructionControl.contains(e.target as Node)) setConstructionMenuOpen(false);
	});

	let imageRequest = 0;
	let replaceImageId: string | null = null;
	function pickImage(id: string | null): void {
		imageRequest++;
		replaceImageId = id;
		fileInputImage.value = '';
		fileInputImage.click();
	}

	document.getElementById('btn-add-image')?.addEventListener('click', () => pickImage(null));
	interaction.onReplaceImage = id => pickImage(id);
	fileInputImage.addEventListener('change', () => {
		const file = fileInputImage.files?.[0];
		if (!file) return;
		const request = imageRequest;
		const replacement = replaceImageId ? sketch.images.get(replaceImageId) : undefined;
		if (replaceImageId && !replacement) return;
		if (/[\\/]/.test(file.name) || file.name === '.' || file.name === '..') {
			showToast('Choose an image with a valid local file name.');
			return;
		}
		const objectUrl = URL.createObjectURL(file);
		const decoded = new Image();
		decoded.onload = () => {
			if (request !== imageRequest || (replacement && sketch.images.get(replacement.id) !== replacement)) {
				URL.revokeObjectURL(objectUrl);
				return;
			}
			const { naturalWidth, naturalHeight } = decoded;
			if (!naturalWidth || !naturalHeight) {
				URL.revokeObjectURL(objectUrl);
				showToast('The selected image has no dimensions.');
				return;
			}
			const source = { fileName: file.name, objectUrl, naturalWidth, naturalHeight };
			if (replacement) {
				const relinking = !replacement.objectUrl && file.name === replacement.fileName;
				sketch.updateImage(replacement.id, {
					...source,
					height: relinking ? replacement.height : (replacement.width * naturalHeight) / naturalWidth,
				});
				interaction.selectImage(replacement.id);
			} else {
				interaction.cancelAnimation();
				const center = viewport.screenToWorld(new Vec2(viewport.width / 2, viewport.height / 2));
				const image = sketch.addImage({
					...center,
					...source,
					width: naturalWidth / viewport.zoom,
					height: naturalHeight / viewport.zoom,
					angle: 0,
					opacity: 1,
				});
				interaction.selectImage(image.id);
				if (naturalWidth > viewport.width || naturalHeight > viewport.height) {
					const target = viewport.getTargetFit(getImageBounds(image), undefined, 0);
					interaction.animateViewportTo(target.panX, target.panY, target.zoom);
				}
			}
		};
		decoded.onerror = () => {
			URL.revokeObjectURL(objectUrl);
			if (request === imageRequest) showToast('Could not open the selected image.');
		};
		decoded.src = objectUrl;
	});

	const exportDialog = document.getElementById('svg-export-dialog') as HTMLDialogElement;
	const exportForm = exportDialog.querySelector('form')!;
	const exportSettingsKey = 'sketcher.svgExportSettings';
	const exportFileName = exportForm.querySelector<HTMLInputElement>('[name="fileName"]')!;
	const exportUnits = exportForm.querySelector<HTMLSelectElement>('[name="units"]')!;
	const exportStrokeWidth = exportForm.querySelector<HTMLInputElement>('[name="strokeWidth"]')!;
	const exportLayers = exportForm.querySelectorAll<HTMLInputElement>('[name="layers"]');
	const exportArrange = exportForm.querySelector<HTMLSelectElement>('[name="arrange"]')!;
	let sceneFileName: string | undefined;
	let loadRequest = 0;
	function setFile(name?: string): void {
		sceneFileName = name;
		if (options.useFileNameAsSketchName !== false) setSketchName(name ? baseFileName(name) : 'Untitled Sketch');
	}

	function newSketch(): void {
		if (!confirmDiscard('Start a new sketch?')) return;
		loadRequest++;
		imageRequest++;
		interaction.setTool('select');
		viewport.cancelAnimation();
		viewport.zoom = DEFAULT_ZOOM;
		viewport.centerOrigin();
		sketch.clear();
		sketch.clearHistory();
		applyDisplaySettings(loadPreferredDisplaySettings());
		sketch.printSettings = readPrintSettings(undefined);
		sketch.printLayouts = defaultPrintLayouts();
		sketch.symbolSettings = loadPreferredSymbolSettings();
		sketch.customSymbols = {};
		const fresh = defaultPieces();
		sketch.pieces = fresh.pieces;
		sketch.activePieceId = fresh.activeId;
		sketch.setSizeSettings(EMPTY_SIZE_SETTINGS);
		sketch.setViewSettings(readViewSettings(undefined));
		prepareProject();
		markSaved();
		updateUndoRedoButtons();
		setFile();
	}

	const btnNew = document.getElementById('btn-new') as HTMLButtonElement;
	btnNew.onclick = newSketch;

	const sketchName = document.getElementById('sketch-name')!;
	function setSketchName(name: string): void {
		sketchName.textContent = name;
		sketchName.title = name;
	}
	try {
		const saved = JSON.parse(localStorage.getItem(exportSettingsKey) ?? 'null');
		if (saved && typeof saved === 'object') {
			if (Number.isFinite(saved.strokeWidth) && saved.strokeWidth >= Number(exportStrokeWidth.min)) {
				exportStrokeWidth.value = String(saved.strokeWidth);
			}
			exportLayers.forEach(input => {
				if (typeof saved.layers?.[input.value] === 'boolean') input.checked = saved.layers[input.value];
			});
		}
	} catch {
		// Keep the defaults when stored settings are invalid or storage is unavailable.
	}
	function saveExportSettings(): void {
		if (!exportStrokeWidth.validity.valid) return;
		const layers: Record<string, boolean> = {};
		exportLayers.forEach(input => {
			layers[input.value] = input.checked;
		});
		try {
			localStorage.setItem(exportSettingsKey, JSON.stringify({ strokeWidth: exportStrokeWidth.valueAsNumber, layers }));
		} catch {
			// Export remains available when browser storage is unavailable.
		}
	}
	exportForm.addEventListener('change', saveExportSettings);
	btnSvg.addEventListener('click', () => {
		// A saved project is a .pdscad.svg file (FIL-5); a host's export stays a plain .svg name.
		exportFileName.value =
			svgAction === 'save'
				? projectFileName(sceneFileName ?? `sketch_${Date.now()}`)
				: (sceneFileName ?? `sketch_${Date.now()}.svg`);
		// The SVG's units start as the project's units (UNT-3).
		const unit = getDisplaySettings().unit;
		exportUnits.value = SVG_EXPORT_UNITS.some(({ id }) => id === unit) ? unit : 'mm';
		// In a row, or as one of the print layouts places them; the project's last choice (FIL-4).
		const layouts = sketch.printLayouts;
		exportArrange.replaceChildren(
			new Option('In a row', ''),
			...layouts.layouts.map(l => new Option(`On ${pageLabel(layouts, l.pageId)} pages`, l.pageId))
		);
		exportArrange.value = layouts.layouts.some(l => l.pageId === layouts.svgLayout) ? layouts.svgLayout! : '';
		exportForm.querySelector<HTMLElement>('#svg-export-arrange-row')!.hidden = !layouts.layouts.length;
		exportDialog.showModal();
	});
	exportDialog.querySelector('#btn-cancel-svg-export')?.addEventListener('click', () => exportDialog.close());
	exportDialog.addEventListener('keydown', e => e.stopPropagation());

	exportForm.addEventListener('submit', e => {
		e.preventDefault();
		const fileName = exportFileName.value.trim();
		const downloadName =
			svgAction === 'save' ? projectFileName(fileName) : /\.svg$/i.test(fileName) ? fileName : `${fileName}.svg`;
		const settings = new FormData(exportForm);
		const unit = settings.get('units');
		const scale = SVG_EXPORT_UNITS.find(({ id }) => id === unit)?.scale ?? PIXELS_PER_MILLIMETER;
		const layers = settings.getAll('layers');
		const strokeWidth = exportStrokeWidth.valueAsNumber;
		// The choice is the project's, saved in the file (FIL-4).
		const arrangeOn = String(settings.get('arrange') ?? '');
		const recorded = { ...sketch.printLayouts };
		if (arrangeOn) recorded.svgLayout = arrangeOn;
		else delete recorded.svgLayout;
		sketch.printLayouts = recorded;
		const arrangement = arrangeOn ? svgArrangement(arrangeOn) : undefined;
		if (arrangeOn && !arrangement)
			showToast('The layout’s margins leave no room on the page, so the pieces are in a row.');
		const svgData = sketch.exportSVG(
			{ panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom },
			scale,
			{
				strokeWidth,
				regions: layers.includes('regions'),
				solid: layers.includes('solid'),
				engineeringLines: layers.includes('engineeringLines'),
				images: layers.includes('images'),
				dimensions: layers.includes('dimensions'),
			},
			layers.includes('dimensions') ? renderer.exportDimensions(sketch, viewport, strokeWidth) : undefined,
			arrangement
		);
		downloadSvg(svgData, downloadName);
		markSaved();
		setFile(downloadName);
		exportDialog.close();
		showToast(svgAction === 'save' ? 'SVG download started' : 'SVG exported successfully');
	});

	function loadSvgFile(file: File): void {
		if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
			showToast('Please select a valid .svg file');
			return;
		}

		if (!confirmDiscard(`Open ${file.name}?`)) return;
		const request = ++loadRequest;
		const reader = new FileReader();
		reader.onload = e => {
			if (request !== loadRequest) return;
			const content = e.target?.result;
			if (typeof content !== 'string') return;
			openSvgText(content, file.name);
		};
		reader.onerror = () => {
			showToast('Failed to read file');
		};
		reader.readAsText(file);
	}

	/** Opens a project from SVG text; recovered work (PWA-7) stays unsaved. */
	function openSvgText(content: string, name: string, recovered = false): boolean {
		const result = sketch.importSVG(content);
		if (!result.success) {
			alert(`Failed to load SVG: ${result.error || 'Unknown error'}`);
			return false;
		}
		applyDisplaySettings({ ...sketch.displaySettings });
		prepareProject();
		if (!recovered) markSaved();
		setFile(name);
		updateUndoRedoButtons();
		if (result.exportSettings) {
			exportStrokeWidth.value = String(result.exportSettings.strokeWidth);
			saveExportSettings();
		}
		imageRequest++;
		if (interaction.activeTool === 'image') interaction.setTool('select');
		if (result.viewport) {
			viewport.panX = result.viewport.panX;
			viewport.panY = result.viewport.panY;
			viewport.zoom = result.viewport.zoom;
			renderer.render(sketch, viewport);
			zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
		} else {
			fitToView(false);
		}
		const opened = recovered ? `Restored unsaved work: ${name}` : `Opened: ${name}`;
		showToast(sketch.images.size ? `${opened}. Use Replace Image to relink local images.` : opened);
		return true;
	}

	// Pieces from another project file (PCE-9), read here and never sent anywhere.
	const fileInputPieces = document.getElementById('file-input-pieces') as HTMLInputElement;
	const importPiecesDialog = bindImportPiecesDialog(
		document.getElementById('import-pieces-dialog') as HTMLDialogElement,
		(source, ids) => {
			try {
				const result = importPieces(sketch, source, ids);
				const notes = [
					result.keptParameters.length && `kept this project's ${result.keptParameters.join(', ')}`,
					result.droppedSizes.length && `put elements on ${result.droppedSizes.join(', ')} on all sizes`,
				].filter(Boolean);
				showToast(`Imported ${result.added.map(p => p.name).join(', ')}${notes.length ? `; ${notes.join('; ')}` : ''}`);
			} catch (error) {
				showToast(error instanceof Error ? error.message : 'Could not import the pieces');
			}
		}
	);
	document.getElementById('btn-import-pieces')!.addEventListener('click', () => {
		void openFiles(
			fileInputPieces,
			[...projectFileTypes(isMac), PDF_FILE_TYPE],
			([file]) => file && void importPiecesFile(file),
			{ id: 'projects' }
		);
	});
	// A purchased pattern PDF (PCE-13), read here and never sent anywhere.
	const pdfWizard = bindPdfImportWizard(
		document.getElementById('pdf-wizard-dialog') as HTMLDialogElement,
		(source, name) => {
			// shortcut: a project without sizes takes the PDF's; otherwise sizes match by name
			// (PCE-9). Choices belong to the roadmap's import-differences item.
			if (!sketch.sizeSettings.sizes.length && source.sizeSettings.sizes.length)
				sketch.setSizeSettings(source.sizeSettings);
			importPiecesDialog.open(source, name);
		}
	);
	// Several files when a pattern's sizes are split across PDFs.
	const openPatternPdf = async (files: File[]) => {
		const names = files.map(f => f.name).join(', ');
		try {
			const io = await import('./model/io/pdfImport');
			const pattern = await io.readPdfPattern(
				await Promise.all(files.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
			);
			if (!pattern.pages.some(p => p.paths.length)) {
				showToast(`${names}: no vector drawing to import`);
				return;
			}
			pdfWizard.open(pattern, names, io);
		} catch (error) {
			showToast(`Could not read ${names}: ${error instanceof Error ? error.message : 'not a pattern PDF'}`);
		}
	};
	const fileInputPdf = document.getElementById('file-input-pdf') as HTMLInputElement;
	document.getElementById('btn-import-pdf')!.addEventListener('click', () => {
		fileInputPdf.value = '';
		fileInputPdf.click();
	});
	fileInputPdf.addEventListener('change', () => {
		const files = Array.from(fileInputPdf.files ?? []);
		if (files.length) void openPatternPdf(files);
	});
	fileInputPieces.addEventListener('change', () => {
		const file = fileInputPieces.files?.[0];
		if (file) void importPiecesFile(file);
	});
	async function importPiecesFile(file: File): Promise<void> {
		if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
			await openPatternPdf([file]);
			return;
		}
		const source = new SketchDocument();
		const result = source.importSVG(await file.text());
		// Reading another file must not change this project's units (a new sketch resets them).
		sketch.setDisplaySettings(sketch.displaySettings);
		if (!result.success) {
			showToast(`Could not read ${file.name}: ${result.error ?? 'not a Sketcher file'}`);
			return;
		}
		importPiecesDialog.open(source, file.name);
	}

	btnImport.addEventListener('click', () => {
		void openFiles(fileInputSvg, projectFileTypes(isMac), ([file]) => file && loadSvgFile(file), { id: 'projects' });
	});

	fileInputSvg.addEventListener('change', () => {
		const file = fileInputSvg.files?.[0];
		if (file) {
			loadSvgFile(file);
		}
	});

	if (canvasContainer) {
		canvasContainer.addEventListener('dragover', e => {
			e.preventDefault();
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = 'copy';
			}
			canvasContainer.classList.add('drag-over');
		});

		canvasContainer.addEventListener('dragleave', e => {
			e.preventDefault();
			canvasContainer.classList.remove('drag-over');
		});

		canvasContainer.addEventListener('drop', e => {
			e.preventDefault();
			canvasContainer.classList.remove('drag-over');
			const file = e.dataTransfer?.files?.[0];
			if (file) {
				loadSvgFile(file);
			}
		});
	}

	const fileCommands = new Map([
		['KeyN', btnNew],
		['KeyO', btnImport],
		[svgAction === 'save' ? 'KeyS' : 'KeyE', btnSvg],
	]);
	// Capture file commands before the canvas handles single-letter tool shortcuts.
	window.addEventListener(
		'keydown',
		e => {
			if (
				!(e.ctrlKey || e.metaKey) ||
				e.altKey ||
				e.isComposing ||
				e.defaultPrevented ||
				document.querySelector('dialog[open]')
			)
				return;
			if (e.shiftKey) return;
			const command = fileCommands.get(e.code);
			if (!command) return;
			e.preventDefault();
			e.stopPropagation();
			if (!e.repeat) command.click();
		},
		true
	);

	// Keyboard Shortcuts
	window.addEventListener('keydown', e => {
		const target = e.target as HTMLElement | null;
		const isCtrlOrCmd = e.ctrlKey || e.metaKey;
		const isUndo = isCtrlOrCmd && !e.shiftKey && (e.key.toLowerCase() === 'z' || e.code === 'KeyZ');
		if (
			isUndo &&
			((interaction.activeTool === 'fillet' && target?.closest?.('.fillet-popup')) ||
				(interaction.activeTool === 'chamfer' && target?.closest?.('.chamfer-popup')))
		) {
			e.preventDefault();
			undo();
			return;
		}
		const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
		const isEditable = (el: HTMLElement | null) =>
			Boolean(
				el &&
					((typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement) ||
						(typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement) ||
						el.tagName === 'INPUT' ||
						el.tagName === 'TEXTAREA' ||
						el.tagName === 'SELECT' ||
						el.isContentEditable)
			);
		if (isEditable(target) || isEditable(activeEl)) {
			return;
		}

		if (isCtrlOrCmd) {
			// Undo: Ctrl+Z / Cmd+Z (without Shift)
			if (isUndo) {
				e.preventDefault();
				undo();
				return;
			}

			// Redo: Ctrl+Y / Cmd+Y OR Ctrl+Shift+Z / Cmd+Shift+Z
			const isRedoZ = (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ') && e.shiftKey;
			const isRedoY = e.key === 'y' || e.key === 'Y' || e.code === 'KeyY';
			if (isRedoZ || isRedoY) {
				e.preventDefault();
				redo();
				return;
			}
		}

		if (e.code === 'KeyZ') {
			if (!isCtrlOrCmd) {
				fitToView();
			}
		}

		if (e.code === 'KeyP' && (isMac ? e.metaKey : e.ctrlKey)) {
			e.preventDefault();
			paramModal.toggle();
		}
	});

	updateUndoRedoButtons();
	renderer.render(sketch, viewport);
	options.onReady?.({
		sketch,
		canvas: svg,
		viewport,
		fit: () => fitToView(false),
		setSketchName,
		redraw: () => interaction.render(),
		setGridVisible,
		setReferenceGeometry: references => {
			renderer.externalRegionCurves = references.curves;
			renderer.externalReferenceVertices = references.vertices;
			interaction.snapReferences = references;
		},
		setProjectionCandidate: points => {
			interaction.projectTool.setCandidate(points);
			if (interaction.activeTool === 'project') interaction.updateToolPreview();
		},
		showToast,
		getHoveredId: () => interaction.highlightManager.getHoveredId(),
	});
}

export async function startSketcher(options: SketcherOptions = {}): Promise<void> {
	setToolIconProvider(name => ICONS[name] ?? '');
	preloadFonts();
	// Apply the saved theme before rendering the canvas.
	initTheme();
	try {
		await initializeGeometryKernel();
	} catch (error) {
		console.error('Failed to initialize Rust/WASM geometry kernel.', error);
		const app = document.getElementById('app');
		if (app) {
			app.textContent = `Failed to load Rust/WASM geometry kernel: ${error instanceof Error ? error.message : String(error)}`;
		}
		return;
	}
	initApp(options);
}
