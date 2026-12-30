import { ICONS } from './icons';
import {
	joinKey,
	joinMarks,
	KEY_RADIUS,
	keyPath,
	PAPERS,
	POINTS_PER_MM,
	readPrintSettings,
	SCALE_BOX_SIZES,
	scaleBoxAt,
	scaleBoxKey,
	scaleBoxSide,
	type JoinSide,
	type PageLayout,
	type PrintSettings,
	type ScaleBox,
	type ScaleBoxSize,
} from '../model/print/layout';
import { showSelectMenu, type MenuEntry } from './selectOtherMenu';
import { getDisplaySettings } from '../model/units';
import {
	fitDimensions,
	joinsNeeded,
	planLayoutPrint,
	PRINT_FONTS,
	type Drawable,
	type Matrix,
	type PrintArtwork,
	type PrintFont,
} from '../model/print/pdf';
import {
	alignPlacements,
	completePlacements,
	composeLayoutArtwork,
	distributePlacements,
	layoutBox,
	layoutMatrix,
	labelPoint,
	layoutPrintSettings,
	newCustomPageId,
	nameStyle,
	PIECE_NAME_SIZES,
	newLayout,
	pageLabel,
	pageSize,
	placedBox,
	rotatePlacement,
	STANDARD_PAGE_IDS,
	toPieceFrame,
	type LayoutAlignment,
	type LayoutPlacement,
	type PrintLayout,
	type PrintLayouts,
} from '../model/print/printLayouts';
import {
	INFO_BOX_WIDTH,
	infoBoxMarkup,
	LEGEND_ITEMS,
	placeInfoBox,
	showsInfo,
	type InfoBoxPlace,
	type LegendItem,
	type PatternInfo,
	type SizeStyle,
} from '../model/print/infoBox';

const SVG_NS = 'http://www.w3.org/2000/svg';
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MM_PER = { in: 25.4, mm: 1 } as const;

export interface LayoutPiece {
	id: string;
	name: string;
	/** The piece's print artwork in its own frame. */
	artwork: PrintArtwork;
}

export function printLayoutsDialogMarkup(): string {
	// The angle slider's step choices, in degrees (PRT-5).
	const steps = [0.1, 0.5, 1, 5, 15, 45];
	const iconButton = (attr: string, icon: string, label: string) =>
		`<button type="button" class="btn-header btn-icon" ${attr} title="${label}" aria-label="${label}">${icon}</button>`;
	return `
		<dialog class="svg-export-dialog print-layouts" id="print-layouts-dialog" aria-labelledby="print-layouts-title">
			<form method="dialog">
				<header class="print-layouts-header">
					<h2 id="print-layouts-title">Print layouts</h2>
					<label class="svg-export-row">Add page size
						<select id="layout-add-page"></select>
					</label>
					<div class="layout-tabs" id="layout-tabs" role="tablist" aria-label="Page sizes"></div>
				</header>
				<p class="layout-empty" id="layout-empty" hidden>No page sizes yet. Add one above to lay out the pieces for tiled printing; without one, Print PDF prints full size on a single page.</p>
				<div class="print-layout print-layouts-body">
					<aside class="print-options print-layouts-side">
						<fieldset class="layout-custom" id="layout-custom" hidden>
							<legend>Custom page size</legend>
							<label class="svg-export-row">Name <input type="text" name="customLabel" /></label>
							<label class="svg-export-row">Width <input type="number" name="customWidth" min="1" step="any" /></label>
							<label class="svg-export-row">Height <input type="number" name="customHeight" min="1" step="any" /></label>
						</fieldset>
						<fieldset>
							<legend>Page</legend>
							<label class="svg-export-row">Orientation
								<select name="orientation">
									<option value="auto">Fewest pages</option>
									<option value="portrait">Portrait</option>
									<option value="landscape">Landscape</option>
								</select>
							</label>
							<label class="svg-export-row">Units
								<select name="unit"><option value="in">in</option><option value="mm">mm</option></select>
							</label>
							<label class="svg-export-row">Margin <input type="number" name="margin" min="0" step="any" /></label>
							<label><input type="checkbox" id="layout-show-margins" /> Show margins on the map</label>
							<label title="Drag a dimension to move it; right-click it to put it back. Dimensions print when Print PDF's Draw › Dimensions and angles is on."><input type="checkbox" id="layout-show-dimensions" /> Show dimensions on the map</label>
						</fieldset>
						<fieldset>
							<legend>Joins</legend>
							<label><input type="radio" name="join" value="overlap" /> Overlap</label>
							<label><input type="radio" name="join" value="trim" /> Trim and butt</label>
							<label class="svg-export-row" data-overlap>Overlap <input type="number" name="overlap" min="0" step="any" /></label>
						</fieldset>
						<!-- The pattern's own text and legend, the same on every page size (PRJ-7); no names, as above. -->
						<fieldset id="layout-info">
							<legend>Pattern info</legend>
							<textarea id="layout-info-text" class="layout-info-text" rows="5" spellcheck="true" aria-label="Pattern info text" placeholder="The pattern's name, notes and instructions"></textarea>
							<p class="print-help">Markdown: # heading, **bold**, *italic*, - list. The same on every page size.</p>
							<label><input type="checkbox" data-info-legend="sizes" /> Size legend</label>
							<label><input type="checkbox" data-info-legend="pages" /> Page count</label>
							<label><input type="checkbox" data-info-legend="map" /> Overview map</label>
							<label class="svg-export-row">Box width <input type="number" id="layout-info-width" min="0" step="any" /></label>
						</fieldset>
						<fieldset>
							<legend>Selection</legend>
							<p class="layout-selected" id="layout-selected"></p>
							<div class="layout-turn">
								<button type="button" class="btn-header" data-rotate="-90" title="Turn 90° counterclockwise (Shift+R)" aria-label="Turn 90° counterclockwise">${ICONS.rotate_ccw} 90°</button>
								<button type="button" class="btn-header" data-rotate="90" title="Turn 90° clockwise (R)" aria-label="Turn 90° clockwise">${ICONS.rotate_cw} 90°</button>
							</div>
							<!-- No names: the form's change handler is for layout settings only. -->
							<label class="svg-export-row">Angle
								<span class="layout-angle">
									<input type="range" id="layout-angle" min="-180" max="180" step="1" value="0" />
									<output id="layout-angle-value" for="layout-angle">0°</output>
								</span>
							</label>
							<label class="svg-export-row">Step
								<select id="layout-angle-step">
									${steps.map(step => `<option value="${step}"${step === 1 ? ' selected' : ''}>${step}°</option>`).join('')}
								</select>
							</label>
						</fieldset>
						<fieldset id="layout-align" disabled>
							<legend>Align</legend>
							<div class="layout-align-row" role="group" aria-label="Line up across">
								${iconButton('data-align="left"', ICONS.piece_align_left, 'Align left edges')}
								${iconButton('data-align="center"', ICONS.piece_align_center, 'Align centers across')}
								${iconButton('data-align="right"', ICONS.piece_align_right, 'Align right edges')}
								${iconButton('data-distribute="x"', ICONS.piece_distribute_x, 'Space evenly across (3 or more pieces)')}
							</div>
							<div class="layout-align-row" role="group" aria-label="Line up down">
								${iconButton('data-align="top"', ICONS.piece_align_top, 'Align top edges')}
								${iconButton('data-align="middle"', ICONS.piece_align_middle, 'Align centers down')}
								${iconButton('data-align="bottom"', ICONS.piece_align_bottom, 'Align bottom edges')}
								${iconButton('data-distribute="y"', ICONS.piece_distribute_y, 'Space evenly down (3 or more pieces)')}
							</div>
						</fieldset>
						<button type="button" class="btn-header" id="btn-layout-row">Line up all pieces</button>
						<p class="print-help">Drag pieces, or select them and use the arrow keys (Shift for bigger steps) and R to turn them. Shift-click to select more than one, or press Ctrl+A (⌘A on a Mac) for all.</p>
					</aside>
					<div class="print-pages print-layouts-main">
						<div class="print-place">
							<p class="print-caption" id="layout-caption" aria-live="polite"></p>
							<button type="button" class="btn-header" id="btn-layout-fit" title="Scroll to zoom, middle-drag to pan">Fit</button>
						</div>
						<svg class="layout-map" id="layout-map" tabindex="0" role="application" aria-label="Page map: drag pieces, Shift-click to select more than one, or use the arrow keys to move the selection"></svg>
					</div>
				</div>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-close-layouts">Close</button>
					<button type="button" class="btn-header primary" id="btn-layouts-print">Print PDF…</button>
				</div>
			</form>
		</dialog>`;
}

/** Wires the layout editor (PRJ-4, PRJ-5). Layout changes go back through onChange. */
export function bindPrintLayoutsDialog(
	dialog: HTMLDialogElement,
	getPieces: () => LayoutPiece[],
	getLayouts: () => PrintLayouts,
	getSettings: () => PrintSettings,
	onChange: (layouts: PrintLayouts) => void,
	/** Every size's name, color and line style, for the pattern info box's legend (PRJ-7). */
	getSizeStyles: () => SizeStyle[] = () => []
): { open: (pageId?: string) => void } {
	const form = dialog.querySelector('form')!;
	const map = dialog.querySelector<SVGSVGElement>('#layout-map')!;
	const tabs = dialog.querySelector<HTMLElement>('#layout-tabs')!;
	const addPage = dialog.querySelector<HTMLSelectElement>('#layout-add-page')!;
	const showMargins = dialog.querySelector<HTMLInputElement>('#layout-show-margins')!;
	const showDimensions = dialog.querySelector<HTMLInputElement>('#layout-show-dimensions')!;
	const caption = dialog.querySelector<HTMLElement>('#layout-caption')!;
	const selectedText = dialog.querySelector<HTMLElement>('#layout-selected')!;
	const angle = dialog.querySelector<HTMLInputElement>('#layout-angle')!;
	const angleValue = dialog.querySelector<HTMLOutputElement>('#layout-angle-value')!;
	const angleStep = dialog.querySelector<HTMLSelectElement>('#layout-angle-step')!;
	const align = dialog.querySelector<HTMLFieldSetElement>('#layout-align')!;
	const custom = dialog.querySelector<HTMLFieldSetElement>('#layout-custom')!;
	const infoText = dialog.querySelector<HTMLTextAreaElement>('#layout-info-text')!;
	const infoLegend = dialog.querySelectorAll<HTMLInputElement>('[data-info-legend]');
	const infoWidth = dialog.querySelector<HTMLInputElement>('#layout-info-width')!;
	// Where the box is drawn now, kept on its page: dragging starts from it.
	let infoPlace: InfoBoxPlace | null = null;
	let infoHeight = 0;
	/** The info box as drawn: mm from the grid's corner, as a piece's place is. */
	const infoSpot = () => {
		if (!infoPlace || !frozenGrid) return null;
		const { L } = frozenGrid;
		const k = POINTS_PER_MM;
		return {
			x: (infoPlace.c * L.step[0] - L.off[0]) / k + infoPlace.x,
			y: (infoPlace.r * L.step[1] - L.off[1]) / k + infoPlace.y,
		};
	};
	/** Puts the info box at a spot (mm from the grid's corner), on the page under it, even a new one. */
	const setInfoSpot = (x: number, y: number) => {
		if (!infoPlace || !frozenGrid) return;
		const { L } = frozenGrid;
		const k = POINTS_PER_MM;
		const [gx, gy] = [x * k + L.off[0], y * k + L.off[1]];
		const c = Math.max(0, Math.floor(gx / L.step[0]));
		const r = Math.max(0, Math.floor(gy / L.step[1]));
		layout().infoBox = { r, c, x: (gx - c * L.step[0]) / k, y: (gy - r * L.step[1]) / k, width: infoPlace.width };
	};
	const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	let pieces: LayoutPiece[] = [];
	let layouts: PrintLayouts = getLayouts();
	// The pieces picked on the map: Shift-click picks more than one (PRT-5).
	let selected = new Set<string>();
	const selectedPieces = () => pieces.filter(p => selected.has(p.id));
	// The pattern info box is picked like a piece, for lining up (PRJ-7); no piece has this id.
	const INFO_ID = '\u0000info';
	const infoPicked = () => selected.has(INFO_ID) && showsInfo(layouts.info);
	// While the angle slider is dragged the pages hold still, as while a piece is dragged.
	let turning = false;

	// A project can have no page sizes yet; then the editor only offers to add one.
	const current = () => layouts.layouts.find(l => l.pageId === layouts.activePage) ?? layouts.layouts[0];
	const layout = () => current()!;
	const empty = dialog.querySelector<HTMLElement>('#layout-empty')!;
	const showEmpty = () => {
		const none = !layouts.layouts.length;
		empty.hidden = !none;
		dialog.querySelector<HTMLElement>('.print-layouts-body')!.hidden = none;
		return none;
	};
	const save = () => {
		layouts = structuredClone(layouts);
		onChange(layouts);
	};
	const placements = () =>
		completePlacements(
			layout(),
			pieces.map(p => ({ id: p.id, viewBox: layoutBox(p.artwork) }))
		);
	const toLength = (mm: number, unit: 'in' | 'mm') =>
		String(Number((mm / MM_PER[unit]).toFixed(unit === 'in' ? 3 : 1)));

	const fill = () => {
		const none = showEmpty();
		const l = current();
		if (none || !l) {
			tabs.replaceChildren();
			fillAddPage();
			return;
		}
		const s = l.settings;
		(form.elements.namedItem('orientation') as HTMLSelectElement).value = s.orientation;
		(form.elements.namedItem('unit') as HTMLSelectElement).value = s.unit;
		field('margin').value = toLength(s.margin, s.unit);
		field('overlap').value = toLength(s.overlap, s.unit);
		form.querySelectorAll<HTMLInputElement>('[name="join"]').forEach(el => {
			el.checked = el.value === s.join;
		});
		const c = layouts.customPageSizes.find(p => p.id === l.pageId);
		custom.hidden = !c;
		if (c) {
			field('customLabel').value = c.label;
			field('customWidth').value = toLength(c.width, s.unit);
			field('customHeight').value = toLength(c.height, s.unit);
		}
		infoText.value = layouts.info?.markdown ?? '';
		infoLegend.forEach(box => {
			box.checked = !!layouts.info?.legend.includes(box.dataset.infoLegend as LegendItem);
		});
		infoWidth.value = toLength(l.infoBox?.width ?? INFO_BOX_WIDTH, s.unit);
		tabs.replaceChildren(
			...layouts.layouts.map(x => {
				// A chip per page size: select it, or remove it with the trash button.
				const chip = document.createElement('span');
				chip.className = `layout-chip${x.pageId === l.pageId ? ' is-active' : ''}`;
				const tab = document.createElement('button');
				tab.type = 'button';
				tab.className = 'layout-tab';
				tab.setAttribute('role', 'tab');
				tab.setAttribute('aria-selected', String(x.pageId === l.pageId));
				tab.setAttribute('data-page', x.pageId);
				tab.textContent = pageLabel(layouts, x.pageId);
				chip.append(tab);
				{
					const remove = document.createElement('button');
					remove.type = 'button';
					remove.className = 'layout-chip-remove';
					remove.setAttribute('data-remove-page', x.pageId);
					remove.setAttribute('aria-label', `Remove the ${pageLabel(layouts, x.pageId)} layout`);
					remove.title = 'Remove';
					remove.innerHTML = ICONS.delete;
					chip.append(remove);
				}
				return chip;
			})
		);
		fillAddPage();
	};
	const fillAddPage = () => {
		const used = new Set(layouts.layouts.map(x => x.pageId));
		addPage.innerHTML = `<option value="">Choose…</option>${STANDARD_PAGE_IDS.filter(id => !used.has(id))
			.map(id => `<option value="${id}">${PAPERS[id].label}</option>`)
			.join('')}<option value="custom">Custom size…</option>`;
	};

	const el = (name: string, attrs: Record<string, string | number>, parent: Element) => {
		const node = document.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
		parent.append(node);
		return node;
	};

	/**
	 * A drag of the selected pieces, from the one under the pointer: each one's place at the start.
	 * `only` is a plain click on a selected piece, which picks just that piece if it does not move.
	 */
	let drag: {
		id: string;
		x: number;
		y: number;
		client: { x: number; y: number };
		starts: Record<string, LayoutPlacement>;
		moved: boolean;
		only: boolean;
	} | null = null;
	// The map's zoomed or panned viewBox; null shows the whole grid.
	let view: { x: number; y: number; w: number; h: number } | null = null;
	/** A dimension being dragged ("piece|constraint"): its move in the piece's frame at the start (PRJ-5). */
	let dimDrag: {
		key: string;
		piece: string;
		id: string;
		x: number;
		y: number;
		start: { x: number; y: number };
	} | null = null;
	/** How far the print moves each shown dimension onto a printed page (mm on the page). */
	let dimensionFits = new Map<string, [number, number]>();
	/** A move on the page (mm) as a move in a placed piece's own frame. */
	const inPieceFrame = (p: LayoutPlacement, dx: number, dy: number) => {
		const r = (p.rotation * Math.PI) / 180;
		return { x: Math.cos(r) * dx + Math.sin(r) * dy, y: -Math.sin(r) * dx + Math.cos(r) * dy };
	};
	const dimensionKey = (key: string) => {
		const at = key.lastIndexOf('|');
		return { piece: key.slice(0, at), id: key.slice(at + 1) };
	};
	const render = () => {
		const l = current();
		if (!l) return;
		const s = l.settings;
		dialog.querySelectorAll<HTMLElement>('[data-overlap]').forEach(node => {
			node.hidden = s.join !== 'overlap';
		});
		const picked = selectedPieces();
		const piece = picked.length === 1 ? picked[0] : undefined;
		const withInfo = infoPicked();
		// What Align works on: the pieces, and the info box when it is picked.
		const arranged = picked.length + (withInfo ? 1 : 0);
		const pieceText = piece ? piece.name : `${picked.length} pieces`;
		selectedText.textContent = withInfo
			? picked.length
				? `${pieceText} and the pattern info selected`
				: 'Pattern info'
			: piece
				? piece.name
				: picked.length
					? `${picked.length} pieces selected`
					: 'Click a piece on the map. Shift-click to pick more.';
		dialog.querySelectorAll<HTMLButtonElement>('[data-rotate]').forEach(b => {
			b.disabled = !picked.length;
		});
		// The angle is one piece's: with several picked, the 90° buttons turn each about its own center.
		const degrees = piece ? placements()[piece.id].rotation : 0;
		const signed = degrees > 180 ? degrees - 360 : degrees;
		angle.disabled = !piece;
		angle.title = piece ? '' : 'Select one piece to set its angle';
		angle.step = angleStep.value;
		if (!turning) angle.value = String(signed);
		angleValue.textContent = piece ? `${Number(signed.toFixed(1))}°` : '–';
		// Always shown; it works once two or more pieces are picked.
		align.disabled = arranged < 2;
		align.title = arranged < 2 ? 'Shift-click two or more pieces (or the pattern info) to align them' : '';
		align.querySelectorAll<HTMLButtonElement>('[data-distribute]').forEach(b => {
			b.disabled = arranged < 3;
		});
		map.replaceChildren();
		// While a piece is dragged or turned the pages and the map's scale hold still; they follow on release.
		let grid = drag || turning || infoDrag ? frozenGrid : null;
		if (!grid) {
			const size = pageSize(layouts, l.pageId);
			// With the pattern info box, whose page prints even when no piece is on it (PRJ-7).
			const { art, plan } = size
				? planLayoutPrint(
						composeLayoutArtwork(l, pieces),
						layoutPrintSettings(l, readPrintSettings(getSettings())),
						size,
						{
							info: layouts.info,
							sizes: getSizeStyles(),
						}
					)
				: { art: null, plan: null };
			if (!plan || !art) {
				caption.textContent = 'The margins leave no room on the page.';
				return;
			}
			const P = plan.layout;
			grid = {
				L: P,
				width: Math.max((P.cols - 1) * P.step[0] + P.cw, plan.width),
				height: Math.max((P.rows - 1) * P.step[1] + P.ch, plan.height),
				...(({ joined, pageNo, boxes }) => ({ joined, pageNo, boxes }))(joinsNeeded(art, P)),
				names: (art.labels ?? []).map(label => label.text),
			};
			frozenGrid = grid;
		}
		const { L, width, height } = grid;
		const k = POINTS_PER_MM;
		// With margins shown, each whole sheet is drawn behind its printable area.
		const pad = 8 + (showMargins.checked ? L.margin : 0);
		// The whole grid, unless zoomed or panned.
		const box = view ?? { x: -pad, y: -pad, w: width + 2 * pad, h: height + 2 * pad };
		map.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
		if (showMargins.checked) {
			for (let r = 0; r < L.rows; r++) {
				for (let c = 0; c < L.cols; c++) {
					// A page that is not printed is not drawn at all.
					if (!grid.pageNo(r, c)) continue;
					const [x, y] = [c * L.step[0] - L.margin, r * L.step[1] - L.margin];
					el('rect', { x, y, width: L.page[0], height: L.page[1], class: 'print-map-sheet' }, map);
				}
			}
		}
		for (let r = 0; r < L.rows; r++) {
			for (let c = 0; c < L.cols; c++) {
				const [x, y] = [c * L.step[0], r * L.step[1]];
				const n = grid.pageNo(r, c);
				if (!n) continue;
				el('rect', { x, y, width: L.cw, height: L.ch, class: 'print-map-page' }, map);
				const label = el('text', { x: x + L.cw / 2, y: y + L.ch / 2, class: 'print-map-number' }, map);
				label.textContent = String(n);
			}
		}
		const all = placements();
		// The overlap a piece will get where it crosses from one page to the next, shaded on the map.
		// shortcut: uses each piece's bounding box, so a band can show where only the box crosses.
		if (L.ov > 0) {
			const boxes = pieces.map(p => {
				const b = placedBox(layoutBox(p.artwork), all[p.id]);
				return { minX: b.minX * k, maxX: b.maxX * k, minY: b.minY * k, maxY: b.maxY * k };
			});
			const band = (x0: number, x1: number, y0: number, y1: number) => {
				for (const b of boxes) {
					const [bx0, bx1, by0, by1] = [
						Math.max(x0, b.minX),
						Math.min(x1, b.maxX),
						Math.max(y0, b.minY),
						Math.min(y1, b.maxY),
					];
					if (bx1 > bx0 && by1 > by0) {
						el('rect', { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0, class: 'print-map-overlap' }, map);
					}
				}
			};
			for (let r = 0; r < L.rows; r++) {
				for (let c = 0; c < L.cols; c++) {
					const [x, y] = [c * L.step[0], r * L.step[1]];
					// Strip shared with the page to the right, and with the page below.
					if (c + 1 < L.cols) band(x + L.step[0], x + L.cw, y, y + L.ch);
					if (r + 1 < L.rows) band(x, x + L.cw, y + L.step[1], y + L.ch);
				}
			}
		}
		const names: Element[] = [];
		for (const p of pieces) {
			const m = layoutMatrix(all[p.id]);
			const g = el(
				'g',
				{
					class: `layout-piece${selected.has(p.id) ? ' is-selected' : ''}`,
					'data-piece': p.id,
					transform: `scale(${k}) matrix(${m.join(' ')})`,
				},
				map
			);
			const [vx, vy, vw, vh] = layoutBox(p.artwork);
			el('rect', { x: vx, y: vy, width: vw, height: vh, class: 'layout-piece-box' }, g);
			for (const d of p.artwork.drawables) {
				// Dimensions are drawn on their own, where they print (below).
				if (d.kind === 'text' || d.part?.kind === 'dimension') continue;
				const cls =
					d.part?.kind === 'construction'
						? 'layout-piece-construction'
						: d.kind === 'fill'
							? 'layout-piece-fill'
							: 'layout-piece-line';
				const path = el('path', { d: d.d, class: cls }, g);
				if (d.matrix) path.setAttribute('transform', `matrix(${d.matrix.join(' ')})`);
			}
			// The name, at the size and spot it prints; drag it anywhere inside the piece's box.
			const at = labelPoint(layoutBox(p.artwork), all[p.id]);
			const style = nameStyle(all[p.id]);
			const name = el(
				'text',
				{
					x: (m[0] * at.x + m[2] * at.y + m[4]) * k,
					y: (m[1] * at.x + m[3] * at.y + m[5]) * k,
					// Map units are points, so the size is the printed one.
					'font-size': style.size,
					'font-family': PRINT_FONTS[style.font].css,
					class: 'layout-piece-name',
					'data-piece-label': p.id,
				},
				map
			);
			name.textContent = p.name;
			names.push(name);
		}
		renderDimensions(l, L, all);
		// Names above every piece, so another piece's box never hides one from the pointer.
		map.append(...names);
		// Each page's scale box, on top so it can be dragged off the artwork (PRT-7).
		if (s.scaleBar) {
			for (let r = 0; r < L.rows; r++) {
				for (let c = 0; c < L.cols; c++) {
					const b = grid.pageNo(r, c) && scaleBoxAt(l.scaleBoxes, r, c, L, s.unit);
					if (!b) continue;
					// Drawn at the size it prints; labeled with both sizes of its pair.
					const { mm } = scaleBoxSide(b.size, s.unit);
					const label = pairLabel(b.size);
					const [x, y, size] = [c * L.step[0] + b.x * k, r * L.step[1] + b.y * k, mm * k];
					const g = el('g', { class: 'print-map-scale', 'data-scale-box': scaleBoxKey(r, c) }, map);
					el('title', {}, g).textContent = `Scale box, ${label}: drag to move, right-click for its size`;
					// Both sizes of the pair, on one center: the project's units solid, the other dashed.
					const imperial = ['in', 'ft', 'yd'].includes(getDisplaySettings().unit);
					const solid = scaleBoxSide(b.size, imperial ? 'in' : 'mm').mm * k;
					const dashed = scaleBoxSide(b.size, imperial ? 'mm' : 'in').mm * k;
					const square = (side: number, cls?: string) =>
						el(
							'rect',
							{
								x: x + (size - side) / 2,
								y: y + (size - side) / 2,
								width: side,
								height: side,
								...(cls ? { class: cls } : {}),
							},
							g
						);
					square(solid);
					square(dashed, 'print-map-scale-alt');
					// The pair on two lines, so it fits the smallest box.
					const [inch, metric] = [SCALE_BOX_SIZES[b.size].in[1], SCALE_BOX_SIZES[b.size].mm[1]];
					el('text', { x: x + size / 2, y: y + size / 2 - 8 }, g).textContent = inch;
					el('text', { x: x + size / 2, y: y + size / 2 + 8 }, g).textContent = metric;
				}
			}
		}
		renderInfoBox(l, L, grid);
		// Alignment keys where pages join: drag one along its join (PRT-7).
		if (s.marks.length) {
			const kind = s.marks[0];
			for (const m of joinMarks(L, grid.joined, l.keys)) {
				const g = el('g', { class: 'print-map-key', 'data-key': `${m.join}|${m.index}` }, map);
				el('title', {}, g).textContent = 'Alignment mark: drag along the join, right-click to remove';
				el('circle', { cx: m.x, cy: m.y, r: KEY_RADIUS, class: 'print-map-key-hit' }, g);
				el('path', { d: keyPath(kind, m.x, m.y, KEY_RADIUS) }, g);
			}
		}
		const count = Math.max(
			...Array.from({ length: L.rows * L.cols }, (_, i) => grid.pageNo(Math.floor(i / L.cols), i % L.cols))
		);
		const across =
			count === 1
				? '1 page'
				: `${count} pages (${L.cols} across × ${L.rows} down${count < L.cols * L.rows ? ', empty pages left out' : ''})`;
		caption.textContent = `${across}, ${L.page[0] <= L.page[1] ? 'portrait' : 'landscape'} ${pageLabel(layouts, l.pageId)}`;
	};

	/** The pattern info box where it prints, laid out as the PDF lays it out (PRJ-7); drag to move it. */
	const renderInfoBox = (l: PrintLayout, L: PageLayout, grid: NonNullable<typeof frozenGrid>) => {
		infoPlace = null;
		infoWidth.disabled = !showsInfo(layouts.info);
		if (!showsInfo(layouts.info)) return;
		const laid = placeInfoBox(layouts.info, l.infoBox, {
			sizes: getSizeStyles(),
			L,
			pageNo: grid.pageNo,
			boxes: grid.boxes,
			names: grid.names,
		});
		infoPlace = laid.place;
		const k = POINTS_PER_MM;
		infoHeight = laid.height / k;
		const [x, y] = [laid.place.c * L.step[0] + laid.place.x * k, laid.place.r * L.step[1] + laid.place.y * k];
		const g = el(
			'g',
			{
				class: `print-map-info${selected.has(INFO_ID) ? ' is-selected' : ''}`,
				'data-info-box': '',
				transform: `translate(${x} ${y})`,
			},
			map
		);
		// The same markup the saved SVG draws; the title goes after it, as innerHTML replaces the children.
		g.innerHTML = infoBoxMarkup(laid.shapes);
		el('title', {}, g).textContent = 'Pattern info: drag it onto any page, even past the last one to add a page';
	};

	/** Writes the pattern info, dropping it when it holds nothing. */
	const setInfo = (next: PatternInfo) => {
		if (showsInfo(next)) layouts.info = next;
		else delete layouts.info;
	};
	const legendChoice = () =>
		LEGEND_ITEMS.filter(item => Array.from(infoLegend).some(box => box.checked && box.dataset.infoLegend === item));
	infoText.addEventListener('input', () => {
		setInfo({ markdown: infoText.value, legend: legendChoice() });
		render();
	});
	infoText.addEventListener('change', () => save());
	infoLegend.forEach(box =>
		box.addEventListener('change', () => {
			setInfo({ markdown: infoText.value, legend: legendChoice() });
			save();
			render();
		})
	);
	infoWidth.addEventListener('change', () => {
		const l = layout();
		const width = Number(infoWidth.value) * MM_PER[l.settings.unit];
		if (!(width > 0) || !infoPlace) return;
		l.infoBox = { ...infoPlace, width };
		save();
		render();
		fill();
	});

	/**
	 * Each dimension where it prints, when shown (PRJ-5): moved onto a printed page if it would be off
	 * them, except the one being dragged, which follows the pointer until it is let go.
	 */
	const renderDimensions = (l: PrintLayout, L: PageLayout, all: Record<string, LayoutPlacement>) => {
		dimensionFits = new Map();
		if (!showDimensions.checked) return;
		const composed = composeLayoutArtwork(l, pieces);
		const fitted = fitDimensions(composed, L);
		// The print moves every piece in from left of or above the grid's corner; the map does not.
		const corner = { x: 0, y: 0 };
		for (const p of pieces) {
			const b = placedBox(layoutBox(p.artwork), all[p.id]);
			corner.x = Math.min(corner.x, b.minX);
			corner.y = Math.min(corner.y, b.minY);
		}
		const k = POINTS_PER_MM;
		const groups = new Map<string, Element>();
		fitted.drawables.forEach((fit, i) => {
			if (fit.part?.kind !== 'dimension') return;
			const key = `${fit.part.piece}|${fit.part.id}`;
			const before = composed.drawables[i];
			const dragged = dimDrag?.key === key;
			const d: Drawable = dragged ? before : fit;
			const [m, m0] = [fit.matrix ?? IDENTITY, before.matrix ?? IDENTITY];
			if (!dragged) dimensionFits.set(key, [m[4] - m0[4], m[5] - m0[5]]);
			let g = groups.get(key);
			if (!g) {
				g = el(
					'g',
					{
						class: 'layout-dimension',
						transform: `scale(${k}) translate(${corner.x} ${corner.y})`,
						// One without its constraint's id cannot be told apart, so it stays where it prints.
						...(fit.part.id ? { 'data-dimension': key } : {}),
					},
					map
				);
				if (fit.part.id) el('title', {}, g).textContent = 'Dimension: drag to move, right-click to put it back';
				groups.set(key, g);
			}
			const transform = `matrix(${(d.matrix ?? IDENTITY).join(' ')})`;
			if (d.kind === 'text') {
				el('text', { x: d.x, y: d.y, 'font-size': d.size, transform, class: 'layout-dimension-text' }, g).textContent =
					d.text;
				return;
			}
			if (d.kind === 'stroke') el('path', { d: d.d, transform, class: 'layout-dimension-hit' }, g);
			const cls = d.kind === 'fill' ? 'layout-dimension-fill' : 'layout-dimension-line';
			el('path', { d: d.d, transform, class: cls }, g);
		});
	};

	/** Writes placements, moved so no piece is left of or above the grid's corner. */
	const setPlacements = (next: Record<string, LayoutPlacement>) => {
		let minX = Infinity;
		let minY = Infinity;
		for (const p of pieces) {
			const box = placedBox(layoutBox(p.artwork), next[p.id]);
			minX = Math.min(minX, box.minX);
			minY = Math.min(minY, box.minY);
		}
		const dx = Number.isFinite(minX) ? -Math.min(0, minX) : 0;
		const dy = Number.isFinite(minY) ? -Math.min(0, minY) : 0;
		const l = layout();
		l.pieces = Object.fromEntries(Object.entries(next).map(([id, p]) => [id, { ...p, x: p.x + dx, y: p.y + dy }]));
	};

	/** Writes changed placements and saves them (one step for the whole change). */
	const commit = (next: Record<string, LayoutPlacement>) => {
		setPlacements(next);
		save();
		render();
	};

	const moveSelected = (dx: number, dy: number) => {
		if (!selected.size) return;
		const spot = infoPicked() && infoSpot();
		if (spot) setInfoSpot(spot.x + dx, spot.y + dy);
		const all = placements();
		for (const p of selectedPieces()) all[p.id] = { ...all[p.id], x: all[p.id].x + dx, y: all[p.id].y + dy };
		commit(all);
	};

	// Turns each selected piece about its own box's center, so it stays where it is.
	const rotateSelected = (by: number) => {
		const picked = selectedPieces();
		if (!picked.length) return;
		const all = placements();
		for (const p of picked) all[p.id] = rotatePlacement(layoutBox(p.artwork), all[p.id], all[p.id].rotation + by);
		commit(all);
	};

	// The angle slider sets the one selected piece's angle; the pages follow when it is let go.
	angle.addEventListener('input', () => {
		const [piece] = selectedPieces();
		if (!piece || selected.size !== 1) return;
		turning = true;
		const all = placements();
		all[piece.id] = rotatePlacement(layoutBox(piece.artwork), all[piece.id], Number(angle.value));
		layout().pieces = all;
		render();
	});
	angle.addEventListener('change', () => {
		if (!turning) return;
		turning = false;
		commit(placements());
	});
	angleStep.addEventListener('change', () => render());

	// Lining up or spacing the selected pieces' boxes (PRT-5).
	const arrangeSelected = (
		arrange: (
			items: { id: string; viewBox: PrintArtwork['viewBox'] }[],
			all: Record<string, LayoutPlacement>
		) => Record<string, LayoutPlacement>
	) => {
		const items = selectedPieces().map(p => ({ id: p.id, viewBox: layoutBox(p.artwork) }));
		const all = placements();
		// The info box as one more box, placed where it is drawn, unturned (PRJ-7).
		const spot = infoPicked() && infoPlace ? infoSpot() : null;
		if (spot && infoPlace) {
			items.push({ id: INFO_ID, viewBox: [0, 0, infoPlace.width, infoHeight] });
			all[INFO_ID] = { x: spot.x, y: spot.y, rotation: 0 };
		}
		const next = arrange(items, all);
		if (spot) {
			setInfoSpot(next[INFO_ID].x, next[INFO_ID].y);
			delete next[INFO_ID];
		}
		commit(next);
	};
	align.querySelectorAll<HTMLButtonElement>('[data-align]').forEach(b => {
		b.addEventListener('click', () =>
			arrangeSelected((items, all) => alignPlacements(items, all, b.dataset.align as LayoutAlignment))
		);
	});
	align.querySelectorAll<HTMLButtonElement>('[data-distribute]').forEach(b => {
		b.addEventListener('click', () =>
			arrangeSelected((items, all) => distributePlacements(items, all, b.dataset.distribute === 'y' ? 'y' : 'x'))
		);
	});

	form.addEventListener('change', e => {
		const target = e.target as HTMLInputElement | HTMLSelectElement;
		if (target === addPage || !target.name) return;
		const l = layout();
		const s = l.settings;
		const unit = (form.elements.namedItem('unit') as HTMLSelectElement).value === 'mm' ? 'mm' : 'in';
		const length = (name: string, fallback: number) => {
			const v = Number(field(name).value);
			return Number.isFinite(v) && v >= 0 && field(name).value !== '' ? v * MM_PER[s.unit] : fallback;
		};
		if (target.name === 'unit') {
			s.unit = unit;
		} else {
			s.orientation = (form.elements.namedItem('orientation') as HTMLSelectElement).value as typeof s.orientation;
			s.margin = length('margin', s.margin);
			s.overlap = length('overlap', s.overlap);
			s.join = form.querySelector<HTMLInputElement>('[name="join"]:checked')?.value === 'trim' ? 'trim' : 'overlap';
			const c = layouts.customPageSizes.find(p => p.id === l.pageId);
			if (c) {
				c.label = field('customLabel').value.trim() || c.label;
				const w = length('customWidth', c.width);
				const h = length('customHeight', c.height);
				if (w > 0) c.width = w;
				if (h > 0) c.height = h;
			}
		}
		save();
		fill();
		render();
	});

	// View choices, not layout settings: they have no name, so the form's change handler skips them.
	showMargins.addEventListener('change', () => render());
	showDimensions.addEventListener('change', () => render());
	tabs.addEventListener('click', e => {
		const target = e.target as HTMLElement;
		const remove = target.closest<HTMLElement>('[data-remove-page]')?.getAttribute('data-remove-page');
		if (remove) return removeLayout(remove);
		const page = target.closest<HTMLElement>('[data-page]')?.getAttribute('data-page');
		if (!page) return;
		layouts.activePage = page;
		view = null;
		save();
		fill();
		render();
	});
	addPage.addEventListener('change', () => {
		let id = addPage.value;
		if (!id) return;
		if (id === 'custom') {
			id = newCustomPageId(layouts);
			layouts.customPageSizes.push({
				id,
				label: `Custom ${layouts.customPageSizes.length + 1}`,
				width: 600,
				height: 900,
			});
		}
		const added = newLayout(id);
		// A new page size starts from the current one's arrangement.
		if (current()) {
			added.pieces = structuredClone(placements());
			added.settings = { ...structuredClone(layout().settings) };
		}
		layouts.layouts.push(added);
		layouts.activePage = id;
		save();
		fill();
		render();
	});
	const removeLayout = (id: string) => {
		if (!window.confirm(`Remove the ${pageLabel(layouts, id)} layout?`)) return;
		layouts.layouts = layouts.layouts.filter(l => l.pageId !== id);
		layouts.customPageSizes = layouts.customPageSizes.filter(p => p.id !== id);
		if (!layouts.layouts.some(l => l.pageId === layouts.activePage))
			layouts.activePage = layouts.layouts[0]?.pageId ?? '';
		save();
		fill();
		render();
	};
	dialog.querySelector('#btn-layout-row')!.addEventListener('click', () => {
		layout().pieces = {};
		setPlacements(placements());
		save();
		render();
	});
	dialog.querySelectorAll<HTMLButtonElement>('[data-rotate]').forEach(b => {
		b.addEventListener('click', () => rotateSelected(Number(b.dataset.rotate)));
	});

	let frozenGrid: {
		L: PageLayout;
		width: number;
		height: number;
		joined: (r: number, c: number, side: JoinSide) => boolean;
		/** 0 for a page no piece touches, which is not printed. */
		pageNo: (r: number, c: number) => number;
		/** Each piece's box, grid points, and its name (the info box's has none): the overview map's (PRJ-7). */
		boxes: number[][];
		names: string[];
	} | null = null;
	const toMap = (e: PointerEvent) => {
		const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM()!.inverse());
		return { x: point.x, y: point.y };
	};
	const pairLabel = (size: ScaleBoxSize) => `${SCALE_BOX_SIZES[size].in[1]} / ${SCALE_BOX_SIZES[size].mm[1]}`;
	let boxDrag: { key: string; x: number; y: number; start: ScaleBox } | null = null;
	let infoDrag: { x: number; y: number; start: InfoBoxPlace } | null = null;
	let nameDrag: string | null = null;
	let markDrag: { join: string; index: number } | null = null;
	let pan: { x: number; y: number; start: { x: number; y: number; w: number; h: number }; scale: number } | null = null;
	/** A join's saved key positions (mm along it), its defaults until first changed. */
	const joinPositions = (join: string) => {
		const L = frozenGrid!.L;
		const length = (join.endsWith('right') ? L.ch : L.cw) / POINTS_PER_MM;
		return [...(layout().keys?.[join] ?? [length * 0.25, length * 0.75])];
	};
	const setJoinPositions = (join: string, positions: number[]) => {
		layout().keys = { ...layout().keys, [join]: positions };
	};
	/** mm along a join for a map point, kept on the join. */
	const alongJoin = (join: string, p: { x: number; y: number }) => {
		const L = frozenGrid!.L;
		const [r, c, side] = join.split(',');
		const t = side === 'right' ? p.y - Number(r) * L.step[1] : p.x - Number(c) * L.step[0];
		return Math.min(side === 'right' ? L.ch : L.cw, Math.max(0, t)) / POINTS_PER_MM;
	};
	const scaleBoxOf = (target: EventTarget | null) => {
		const key = (target as Element | null)?.closest?.('[data-scale-box]')?.getAttribute('data-scale-box');
		if (!key || !frozenGrid) return null;
		const [r, c] = key.split(',').map(Number);
		return { key, box: scaleBoxAt(layout().scaleBoxes, r, c, frozenGrid.L, layout().settings.unit) };
	};
	const setScaleBox = (key: string, box: ScaleBox) => {
		const [r, c] = key.split(',').map(Number);
		const l = layout();
		// Stored as clamped, so a box dragged past the page edge stays on it.
		l.scaleBoxes = { ...l.scaleBoxes, [key]: scaleBoxAt({ [key]: box }, r, c, frozenGrid!.L, l.settings.unit) };
	};
	map.addEventListener(
		'pointerdown',
		e => {
			if (e.button === 1) {
				// Middle button pans the map.
				e.preventDefault();
				e.stopImmediatePropagation();
				const vb = map.viewBox.baseVal;
				pan = {
					x: e.clientX,
					y: e.clientY,
					start: { x: vb.x, y: vb.y, w: vb.width, h: vb.height },
					scale: map.getScreenCTM()!.a,
				};
				map.setPointerCapture(e.pointerId);
				return;
			}
			if (e.button !== 0) return;
			const mark = (e.target as Element).closest?.('[data-key]')?.getAttribute('data-key');
			if (mark) {
				const [join, index] = mark.split('|');
				markDrag = { join, index: Number(index) };
				e.stopImmediatePropagation();
				map.setPointerCapture(e.pointerId);
				return;
			}
			const dimension = (e.target as Element).closest?.('[data-dimension]')?.getAttribute('data-dimension');
			if (dimension) {
				// From where it prints: a dimension the print moved onto a page starts from there.
				const { piece, id } = dimensionKey(dimension);
				const placement = placements()[piece];
				const [fx, fy] = dimensionFits.get(dimension) ?? [0, 0];
				const fit = inPieceFrame(placement, fx, fy);
				const saved = placement.dimensions?.[id] ?? { x: 0, y: 0 };
				dimDrag = { key: dimension, piece, id, ...toMap(e), start: { x: saved.x + fit.x, y: saved.y + fit.y } };
				e.stopImmediatePropagation();
				map.setPointerCapture(e.pointerId);
				return;
			}
			const nameOf = (e.target as Element).closest?.('[data-piece-label]')?.getAttribute('data-piece-label');
			const hit = scaleBoxOf(e.target);
			const onInfo = !!(e.target as Element).closest?.('[data-info-box]') && infoPlace;
			if (nameOf) nameDrag = nameOf;
			else if (hit?.box) boxDrag = { key: hit.key, ...toMap(e), start: hit.box };
			else if (onInfo) {
				// Picked like a piece: Shift adds it to the selection or takes it out (PRJ-7).
				map.focus();
				e.stopImmediatePropagation();
				if (e.shiftKey && selected.has(INFO_ID)) {
					selected.delete(INFO_ID);
					render();
					return;
				}
				if (e.shiftKey) selected.add(INFO_ID);
				else if (!selected.has(INFO_ID)) selected = new Set([INFO_ID]);
				infoDrag = { ...toMap(e), start: infoPlace! };
				render();
			} else return;
			e.stopImmediatePropagation();
			map.setPointerCapture(e.pointerId);
		},
		true
	);
	const changed = () => {
		save();
		render();
	};
	map.addEventListener('contextmenu', e => {
		e.preventDefault();
		// A dimension moved in the editor: put it back where the piece draws it.
		const dimension = (e.target as Element).closest?.('[data-dimension]')?.getAttribute('data-dimension');
		if (dimension) {
			const { piece, id } = dimensionKey(dimension);
			if (!placements()[piece]?.dimensions?.[id]) return;
			showSelectMenu(
				[
					{
						title: 'Dimension',
						entries: [
							{
								label: 'Put back',
								run: () => {
									const all = placements();
									const { [id]: _, ...rest } = all[piece].dimensions ?? {};
									const { dimensions: __, ...placement } = all[piece];
									all[piece] = Object.keys(rest).length ? { ...placement, dimensions: rest } : placement;
									layout().pieces = all;
									changed();
								},
							},
						],
					},
				],
				e.clientX,
				e.clientY,
				dialog
			);
			return;
		}
		// A piece's name: its font and size.
		const named = (e.target as Element).closest?.('[data-piece-label]')?.getAttribute('data-piece-label');
		if (named) {
			const style = nameStyle(placements()[named]);
			const restyle = (change: { font?: PrintFont; size?: number }) => {
				const all = placements();
				all[named] = { ...all[named], nameStyle: { ...all[named].nameStyle, ...change } };
				layout().pieces = all;
				changed();
			};
			showSelectMenu(
				[
					{
						title: 'Font',
						entries: (Object.keys(PRINT_FONTS) as PrintFont[]).map(font => ({
							label: PRINT_FONTS[font].label,
							checked: font === style.font,
							run: () => restyle({ font }),
						})),
					},
					{
						title: 'Size',
						entries: PIECE_NAME_SIZES.map(size => ({
							label: `${size} pt`,
							checked: size === style.size,
							run: () => restyle({ size }),
						})),
					},
				],
				e.clientX,
				e.clientY,
				dialog
			);
			return;
		}
		const mark = (e.target as Element).closest?.('[data-key]')?.getAttribute('data-key');
		if (mark) {
			const [join, index] = mark.split('|');
			showSelectMenu(
				[
					{
						title: 'Alignment mark',
						entries: [
							{
								label: 'Remove',
								run: () => {
									setJoinPositions(
										join,
										joinPositions(join).filter((_, i) => i !== Number(index))
									);
									changed();
								},
							},
						],
					},
				],
				e.clientX,
				e.clientY,
				dialog
			);
			return;
		}
		const hit = scaleBoxOf(e.target);
		if (hit?.box) {
			const box = hit.box;
			showSelectMenu(
				[
					{
						title: 'Scale box size',
						entries: (Object.keys(SCALE_BOX_SIZES) as ScaleBoxSize[]).map(size => ({
							label: pairLabel(size),
							checked: size === box.size,
							run: () => {
								setScaleBox(hit.key, { ...box, size });
								changed();
							},
						})),
					},
					{
						title: 'Scale box',
						entries: [
							{
								label: 'Remove from this page',
								run: () => {
									layout().scaleBoxes = { ...layout().scaleBoxes, [hit.key]: null };
									changed();
								},
							},
						],
					},
				],
				e.clientX,
				e.clientY,
				dialog
			);
			return;
		}
		// Space on a page: add a scale box if it has none, or an alignment mark on its nearest join.
		if (!frozenGrid) return;
		const { L, joined } = frozenGrid;
		const p = toMap(e);
		const [c, r] = [Math.floor(p.x / L.step[0]), Math.floor(p.y / L.step[1])];
		if (c < 0 || r < 0 || c >= L.cols || r >= L.rows || !frozenGrid.pageNo(r, c)) return;
		const entries: MenuEntry[] = [];
		const s = layout().settings;
		const key = scaleBoxKey(r, c);
		const size = '2in';
		const side = scaleBoxSide(size, layout().settings.unit).mm;
		// Centered on the click, in the page's own millimeters.
		const at = {
			x: (p.x - c * L.step[0]) / POINTS_PER_MM - side / 2,
			y: (p.y - r * L.step[1]) / POINTS_PER_MM - side / 2,
		};
		if (s.scaleBar && !scaleBoxAt(layout().scaleBoxes, r, c, L, s.unit)) {
			entries.push({
				label: 'Add scale box here',
				run: () => {
					setScaleBox(key, { ...at, size });
					changed();
				},
			});
		}
		// The page's joins that need joining: right, left, below and above, nearest first.
		const near = (
			[
				[r, c, 'right', Math.abs(p.x - (c + 1) * L.step[0])],
				[r, c - 1, 'right', Math.abs(p.x - c * L.step[0])],
				[r, c, 'down', Math.abs(p.y - (r + 1) * L.step[1])],
				[r - 1, c, 'down', Math.abs(p.y - r * L.step[1])],
			] as const
		)
			.filter(
				([jr, jc, side]) =>
					jr >= 0 && jc >= 0 && (side === 'right' ? jc + 1 < L.cols : jr + 1 < L.rows) && joined(jr, jc, side)
			)
			.sort((a, b) => a[3] - b[3])[0];
		if (s.marks.length && near) {
			const join = joinKey(near[0], near[1], near[2]);
			entries.push({
				label: 'Add alignment mark here',
				run: () => {
					setJoinPositions(
						join,
						[...joinPositions(join), alongJoin(join, p)].sort((a, b) => a - b)
					);
					changed();
				},
			});
		}
		if (!entries.length) return;
		showSelectMenu([{ title: `Page ${frozenGrid.pageNo(r, c)}`, entries }], e.clientX, e.clientY, dialog);
	});
	map.addEventListener('pointerdown', e => {
		// Right-click is for menus: it leaves the selection as it is.
		if (e.button !== 0) return;
		const id = (e.target as Element).closest<SVGGElement>('[data-piece]')?.dataset.piece;
		map.focus();
		if (e.shiftKey && id && selected.has(id)) {
			// Shift-click on a picked piece takes it out of the selection.
			selected.delete(id);
			render();
			return;
		}
		if (e.shiftKey) {
			if (id) selected.add(id);
		} else if (!id) selected.clear();
		// A plain click on a picked piece keeps the selection, so the group can be dragged together.
		else if (!selected.has(id)) selected = new Set([id]);
		if (id) {
			const all = placements();
			drag = {
				id,
				...toMap(e),
				client: { x: e.clientX, y: e.clientY },
				starts: Object.fromEntries(selectedPieces().map(p => [p.id, all[p.id]])),
				moved: false,
				only: !e.shiftKey,
			};
			map.setPointerCapture(e.pointerId);
		}
		render();
	});
	map.addEventListener('pointermove', e => {
		if (pan) {
			view = {
				...pan.start,
				x: pan.start.x - (e.clientX - pan.x) / pan.scale,
				y: pan.start.y - (e.clientY - pan.y) / pan.scale,
			};
			map.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
			return;
		}
		if (dimDrag) {
			const p = toMap(e);
			const all = placements();
			const placement = all[dimDrag.piece];
			const by = inPieceFrame(placement, (p.x - dimDrag.x) / POINTS_PER_MM, (p.y - dimDrag.y) / POINTS_PER_MM);
			all[dimDrag.piece] = {
				...placement,
				dimensions: { ...placement.dimensions, [dimDrag.id]: { x: dimDrag.start.x + by.x, y: dimDrag.start.y + by.y } },
			};
			layout().pieces = all;
			render();
			return;
		}
		if (markDrag) {
			const positions = joinPositions(markDrag.join);
			positions[markDrag.index] = alongJoin(markDrag.join, toMap(e));
			setJoinPositions(markDrag.join, positions);
			render();
			return;
		}
		if (nameDrag) {
			const piece = pieces.find(q => q.id === nameDrag);
			if (!piece) return;
			const p = toMap(e);
			const all = placements();
			const frame = toPieceFrame(all[piece.id], p.x / POINTS_PER_MM, p.y / POINTS_PER_MM);
			all[piece.id] = {
				...all[piece.id],
				label: labelPoint(layoutBox(piece.artwork), { ...all[piece.id], label: frame }),
			};
			layout().pieces = all;
			render();
			return;
		}
		if (infoDrag && frozenGrid) {
			// Onto whichever page the box's corner is over; kept inside it when drawn.
			const { L } = frozenGrid;
			const k = POINTS_PER_MM;
			const p = toMap(e);
			const { start } = infoDrag;
			const ax = start.c * L.step[0] + start.x * k + (p.x - infoDrag.x);
			const ay = start.r * L.step[1] + start.y * k + (p.y - infoDrag.y);
			// Any page, even one no piece is on or past the grid: it prints once the box is let go there.
			const r = Math.max(0, Math.floor(ay / L.step[1]));
			const c = Math.max(0, Math.floor(ax / L.step[0]));
			layout().infoBox = { r, c, x: (ax - c * L.step[0]) / k, y: (ay - r * L.step[1]) / k, width: start.width };
			render();
			return;
		}
		if (boxDrag) {
			const p = toMap(e);
			setScaleBox(boxDrag.key, {
				...boxDrag.start,
				x: boxDrag.start.x + (p.x - boxDrag.x) / POINTS_PER_MM,
				y: boxDrag.start.y + (p.y - boxDrag.y) / POINTS_PER_MM,
			});
			render();
			return;
		}
		if (!drag) return;
		// A click that wobbles a pixel or two is still a click.
		if (!drag.moved && Math.hypot(e.clientX - drag.client.x, e.clientY - drag.client.y) < 3) return;
		const p = toMap(e);
		const [dx, dy] = [(p.x - drag.x) / POINTS_PER_MM, (p.y - drag.y) / POINTS_PER_MM];
		const all = placements();
		for (const [id, start] of Object.entries(drag.starts)) all[id] = { ...start, x: start.x + dx, y: start.y + dy };
		layout().pieces = all;
		drag.moved = true;
		render();
	});
	map.addEventListener('pointerup', () => {
		if (pan) {
			pan = null;
			return;
		}
		if (dimDrag) {
			// Let go off the printed pages, it is moved back onto one, as it prints.
			dimDrag = null;
			changed();
			return;
		}
		if (infoDrag) {
			// Saved where it was drawn: on its page.
			if (infoPlace) layout().infoBox = infoPlace;
			infoDrag = null;
			save();
			render();
			return;
		}
		if (boxDrag || nameDrag || markDrag) {
			boxDrag = null;
			nameDrag = null;
			markDrag = null;
			save();
			return;
		}
		if (!drag) return;
		const { moved, only, id } = drag;
		drag = null;
		if (moved) return commit(placements());
		// A plain click on one of several picked pieces, without a drag, picks just that piece.
		if (only && selected.size > 1) {
			selected = new Set([id]);
			render();
		}
	});
	map.addEventListener('keydown', e => {
		const step = (e.shiftKey ? 10 : 1) * (layout().settings.unit === 'in' ? 25.4 / 16 : 1);
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step],
		};
		if (moves[e.key]) {
			e.preventDefault();
			moveSelected(...moves[e.key]);
		} else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			selected = new Set([...pieces.map(p => p.id), ...(showsInfo(layouts.info) ? [INFO_ID] : [])]);
			render();
		} else if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey) {
			e.preventDefault();
			rotateSelected(e.shiftKey ? -90 : 90);
		} else if (e.key === 'Tab' && !e.shiftKey && pieces.length && !selected.size) {
			selected = new Set([pieces[0].id]);
			render();
		}
	});
	// Scroll zooms about the pointer; Fit shows the whole grid again.
	map.addEventListener(
		'wheel',
		e => {
			e.preventDefault();
			const vb = map.viewBox.baseVal;
			const p = toMap(e as unknown as PointerEvent);
			const f = Math.exp(Math.sign(e.deltaY) * 0.15);
			view = { x: p.x - (p.x - vb.x) * f, y: p.y - (p.y - vb.y) * f, w: vb.width * f, h: vb.height * f };
			map.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
		},
		{ passive: false }
	);
	dialog.querySelector('#btn-layout-fit')!.addEventListener('click', () => {
		view = null;
		render();
	});
	dialog.querySelector('#btn-close-layouts')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: pageId => {
			pieces = getPieces();
			layouts = structuredClone(getLayouts());
			if (pageId && layouts.layouts.some(l => l.pageId === pageId)) layouts.activePage = pageId;
			selected = new Set();
			turning = false;
			dimDrag = null;
			// Dimensions show when they print; the toggle is a view choice, not saved.
			showDimensions.checked = readPrintSettings(getSettings()).dimensions;
			view = null;
			fill();
			render();
			dialog.showModal();
		},
	};
}
