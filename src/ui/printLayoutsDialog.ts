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
import { joinsNeeded, planPrint, PRINT_FONTS, type PrintArtwork, type PrintFont } from '../model/print/pdf';
import {
	completePlacements,
	composeLayoutArtwork,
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
	STANDARD_PAGE_IDS,
	toPieceFrame,
	type LayoutPlacement,
	type PrintLayouts,
} from '../model/print/printLayouts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MM_PER = { in: 25.4, mm: 1 } as const;

export interface LayoutPiece {
	id: string;
	name: string;
	/** The piece's print artwork in its own frame. */
	artwork: PrintArtwork;
}

export function printLayoutsDialogMarkup(): string {
	return `
		<dialog class="layout-editor" id="print-layouts-dialog" aria-labelledby="print-layouts-title">
			<form method="dialog" class="layout-editor-form">
				<header class="layout-editor-header">
					<h2 id="print-layouts-title">Print layouts</h2>
					<label class="layout-add">Add page size
						<select id="layout-add-page"></select>
					</label>
					<div class="layout-tabs" id="layout-tabs" role="tablist" aria-label="Page sizes"></div>
					<button type="button" class="btn-header" id="btn-close-layouts">Close</button>
				</header>
				<div class="layout-editor-body">
					<p class="layout-empty" id="layout-empty" hidden>No page sizes yet. Add one above to lay out the pieces for tiled printing; without one, Print PDF prints full size on a single page.</p>
					<aside class="layout-editor-side">
						<fieldset class="layout-custom" id="layout-custom" hidden>
							<legend>Custom page size</legend>
							<label class="svg-export-row">Name <input type="text" name="customLabel" /></label>
							<label class="svg-export-row">Width <input type="number" name="customWidth" min="1" step="any" /></label>
							<label class="svg-export-row">Height <input type="number" name="customHeight" min="1" step="any" /></label>
						</fieldset>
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
						<fieldset>
							<legend>Joins</legend>
							<label><input type="radio" name="join" value="overlap" /> Overlap</label>
							<label><input type="radio" name="join" value="trim" /> Trim and butt</label>
							<label class="svg-export-row" data-overlap>Overlap <input type="number" name="overlap" min="0" step="any" /></label>
						</fieldset>
						<fieldset>
							<legend>Selected piece</legend>
							<p class="layout-selected" id="layout-selected">Click a piece on the map.</p>
							<div class="print-place">
								<button type="button" class="btn-header" data-rotate="-90" aria-label="Rotate 90° counterclockwise">⟲ 90°</button>
								<button type="button" class="btn-header" data-rotate="90" aria-label="Rotate 90° clockwise">⟳ 90°</button>
							</div>
						</fieldset>
						<button type="button" class="btn-header" id="btn-layout-row">Line up all pieces</button>
						<p class="print-help">Drag pieces, or select one and use the arrow keys (Shift for bigger steps) and R to rotate.</p>
					</aside>
					<div class="layout-editor-main">
						<svg class="layout-map" id="layout-map" tabindex="0" role="application" aria-label="Page map: drag pieces or use the arrow keys to move the selected piece"></svg>
						<div class="print-place">
							<p class="print-caption" id="layout-caption" aria-live="polite"></p>
							<button type="button" class="btn-header" id="btn-layout-fit" title="Scroll to zoom, middle-drag to pan">Fit</button>
						</div>
					</div>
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
	onChange: (layouts: PrintLayouts) => void
): { open: (pageId?: string) => void } {
	const form = dialog.querySelector('form')!;
	const map = dialog.querySelector<SVGSVGElement>('#layout-map')!;
	const tabs = dialog.querySelector<HTMLElement>('#layout-tabs')!;
	const addPage = dialog.querySelector<HTMLSelectElement>('#layout-add-page')!;
	const showMargins = dialog.querySelector<HTMLInputElement>('#layout-show-margins')!;
	const caption = dialog.querySelector<HTMLElement>('#layout-caption')!;
	const selectedText = dialog.querySelector<HTMLElement>('#layout-selected')!;
	const custom = dialog.querySelector<HTMLFieldSetElement>('#layout-custom')!;
	const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	let pieces: LayoutPiece[] = [];
	let layouts: PrintLayouts = getLayouts();
	let selected: string | null = null;

	// A project can have no page sizes yet; then the editor only offers to add one.
	const current = () => layouts.layouts.find(l => l.pageId === layouts.activePage) ?? layouts.layouts[0];
	const layout = () => current()!;
	const empty = dialog.querySelector<HTMLElement>('#layout-empty')!;
	const showEmpty = () => {
		const none = !layouts.layouts.length;
		empty.hidden = !none;
		dialog.querySelector<HTMLElement>('.layout-editor-side')!.hidden = none;
		dialog.querySelector<HTMLElement>('.layout-editor-main')!.hidden = none;
		return none;
	};
	const save = () => {
		layouts = structuredClone(layouts);
		onChange(layouts);
	};
	const placements = () =>
		completePlacements(
			layout(),
			pieces.map(p => ({ id: p.id, viewBox: p.artwork.viewBox }))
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

	let drag: { id: string; x: number; y: number; start: LayoutPlacement; moved: boolean } | null = null;
	// The map's zoomed or panned viewBox; null shows the whole grid.
	let view: { x: number; y: number; w: number; h: number } | null = null;
	const render = () => {
		const l = current();
		if (!l) return;
		const s = l.settings;
		dialog.querySelectorAll<HTMLElement>('[data-overlap]').forEach(node => {
			node.hidden = s.join !== 'overlap';
		});
		const piece = pieces.find(p => p.id === selected);
		selectedText.textContent = piece
			? `${piece.name}, ${Number((placements()[piece.id].rotation % 360).toFixed(1))}°`
			: 'Click a piece on the map.';
		dialog.querySelectorAll<HTMLButtonElement>('[data-rotate]').forEach(b => {
			b.disabled = !piece;
		});
		map.replaceChildren();
		// While a piece is dragged the pages and the map's scale hold still; they follow on release.
		let grid = drag ? frozenGrid : null;
		if (!grid) {
			const size = pageSize(layouts, l.pageId);
			const art = composeLayoutArtwork(l, pieces);
			const plan = size && planPrint(art, layoutPrintSettings(l, readPrintSettings(getSettings())), size);
			if (!plan) {
				caption.textContent = 'The margins leave no room on the page.';
				return;
			}
			const P = plan.layout;
			grid = {
				L: P,
				width: Math.max((P.cols - 1) * P.step[0] + P.cw, plan.width),
				height: Math.max((P.rows - 1) * P.step[1] + P.ch, plan.height),
				...(({ joined, pageNo }) => ({ joined, pageNo }))(joinsNeeded(art, P)),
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
				const b = placedBox(p.artwork.viewBox, all[p.id]);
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
					class: `layout-piece${p.id === selected ? ' is-selected' : ''}`,
					'data-piece': p.id,
					transform: `scale(${k}) matrix(${m.join(' ')})`,
				},
				map
			);
			const [vx, vy, vw, vh] = p.artwork.viewBox;
			el('rect', { x: vx, y: vy, width: vw, height: vh, class: 'layout-piece-box' }, g);
			for (const d of p.artwork.drawables) {
				if (d.kind === 'text') continue;
				const path = el('path', { d: d.d, class: d.kind === 'fill' ? 'layout-piece-fill' : 'layout-piece-line' }, g);
				if (d.matrix) path.setAttribute('transform', `matrix(${d.matrix.join(' ')})`);
			}
			// The name, at the size and spot it prints; drag it anywhere inside the piece's box.
			const at = labelPoint(p.artwork.viewBox, all[p.id]);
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

	/** Writes placements, moved so no piece is left of or above the grid's corner. */
	const setPlacements = (next: Record<string, LayoutPlacement>) => {
		let minX = Infinity;
		let minY = Infinity;
		for (const p of pieces) {
			const box = placedBox(p.artwork.viewBox, next[p.id]);
			minX = Math.min(minX, box.minX);
			minY = Math.min(minY, box.minY);
		}
		const dx = Number.isFinite(minX) ? -Math.min(0, minX) : 0;
		const dy = Number.isFinite(minY) ? -Math.min(0, minY) : 0;
		const l = layout();
		l.pieces = Object.fromEntries(Object.entries(next).map(([id, p]) => [id, { ...p, x: p.x + dx, y: p.y + dy }]));
	};

	const moveSelected = (dx: number, dy: number) => {
		if (!selected) return;
		const all = placements();
		all[selected] = { ...all[selected], x: all[selected].x + dx, y: all[selected].y + dy };
		setPlacements(all);
		save();
		render();
	};

	// Turns the selected piece about its box's center, so it stays where it is.
	const rotateSelected = (by: number) => {
		const piece = pieces.find(p => p.id === selected);
		if (!piece) return;
		const all = placements();
		const before = placedBox(piece.artwork.viewBox, all[piece.id]);
		const turned = { ...all[piece.id], rotation: (((all[piece.id].rotation + by) % 360) + 360) % 360 };
		const after = placedBox(piece.artwork.viewBox, turned);
		turned.x += (before.minX + before.maxX - after.minX - after.maxX) / 2;
		turned.y += (before.minY + before.maxY - after.minY - after.maxY) / 2;
		all[piece.id] = turned;
		setPlacements(all);
		save();
		render();
	};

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

	// A view choice, not a layout setting: it has no name, so the form's change handler skips it.
	showMargins.addEventListener('change', () => render());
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
	} | null = null;
	const toMap = (e: PointerEvent) => {
		const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM()!.inverse());
		return { x: point.x, y: point.y };
	};
	const pairLabel = (size: ScaleBoxSize) => `${SCALE_BOX_SIZES[size].in[1]} / ${SCALE_BOX_SIZES[size].mm[1]}`;
	let boxDrag: { key: string; x: number; y: number; start: ScaleBox } | null = null;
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
			const nameOf = (e.target as Element).closest?.('[data-piece-label]')?.getAttribute('data-piece-label');
			const hit = scaleBoxOf(e.target);
			if (nameOf) nameDrag = nameOf;
			else if (hit?.box) boxDrag = { key: hit.key, ...toMap(e), start: hit.box };
			else return;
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
		const id = (e.target as Element).closest<SVGGElement>('[data-piece]')?.dataset.piece;
		selected = id ?? null;
		map.focus();
		if (id) {
			drag = { id, ...toMap(e), start: placements()[id], moved: false };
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
				label: labelPoint(piece.artwork.viewBox, { ...all[piece.id], label: frame }),
			};
			layout().pieces = all;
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
		const p = toMap(e);
		const all = placements();
		all[drag.id] = {
			...drag.start,
			x: drag.start.x + (p.x - drag.x) / POINTS_PER_MM,
			y: drag.start.y + (p.y - drag.y) / POINTS_PER_MM,
		};
		layout().pieces = all;
		drag.moved = true;
		render();
	});
	map.addEventListener('pointerup', () => {
		if (pan) {
			pan = null;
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
		const moved = drag.moved;
		drag = null;
		if (!moved) return;
		setPlacements(placements());
		save();
		render();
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
		} else if (e.key === 'r' || e.key === 'R') {
			e.preventDefault();
			rotateSelected(e.shiftKey ? -90 : 90);
		} else if (e.key === 'Tab' && !e.shiftKey && pieces.length && !selected) {
			selected = pieces[0].id;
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
			selected = null;
			view = null;
			fill();
			render();
			dialog.showModal();
		},
	};
}
