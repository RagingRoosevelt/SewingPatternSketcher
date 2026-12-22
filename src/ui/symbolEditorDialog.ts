import {
	CUSTOMIZABLE_TYPES,
	importSymbolSvg,
	isLineType,
	loadSymbolLibrary,
	newCustomGraphic,
	saveSymbolLibrary,
	type CustomizableSymbolType,
	type CustomSymbolGraphic,
} from '../model/customSymbols';
import { SketchDocument } from '../model/sketch';
import { addLineSymbol, addPointSymbol, SYMBOL_LABELS, symbolsMarkup } from '../model/symbols';

const SVG_NS = 'http://www.w3.org/2000/svg';
type Pt = [number, number];
type Handle = 'anchor' | 'direction' | 'start' | 'end' | 'stretch0' | 'stretch1' | 'label';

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
						<label class="btn-header symbol-import">Import SVG…
							<input type="file" accept=".svg,image/svg+xml" id="symbol-file" class="visually-hidden" />
						</label>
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
							<label class="svg-export-row" id="symbol-width-label">Printed width (mm) <input type="number" name="draftWidth" min="0.1" step="any" /></label>
							<label><input type="checkbox" name="draftLabel" /> Label goes here</label>
							<p class="print-help" id="symbol-anchor-help"></p>
							<div class="print-place">
								<button type="button" class="btn-header primary" id="btn-symbol-use">Use in this project</button>
								<button type="button" class="btn-header" id="btn-symbol-save">Save to my library</button>
							</div>
						</fieldset>
						<p class="print-help">Only the shapes of an imported SVG are kept: scripts, links, images, fonts and styles are left out.</p>
					</aside>
					<div class="layout-editor-main symbol-editor-main">
						<svg class="symbol-canvas" id="symbol-canvas" role="application" aria-label="Symbol graphic: drag the handles to set its anchors"></svg>
						<div>
							<p class="print-caption">Preview on a pattern</p>
							<svg class="symbol-preview" id="symbol-preview" role="img" aria-label="Symbol preview"></svg>
						</div>
					</div>
				</div>
			</form>
		</dialog>`;
}

/** Wires the symbol editor (SYM-13, SYM-14). The project's graphics change through onChange. */
export function bindSymbolEditorDialog(
	dialog: HTMLDialogElement,
	getProject: () => Partial<Record<CustomizableSymbolType, CustomSymbolGraphic>>,
	onChange: (type: CustomizableSymbolType, graphic: CustomSymbolGraphic | undefined) => void,
	showMessage: (message: string) => void
): { open: () => void } {
	const form = dialog.querySelector('form')!;
	const typeSelect = form.elements.namedItem('symbolType') as HTMLSelectElement;
	const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	const canvas = dialog.querySelector<SVGSVGElement>('#symbol-canvas')!;
	const preview = dialog.querySelector<SVGSVGElement>('#symbol-preview')!;
	const libraryList = dialog.querySelector<HTMLElement>('#symbol-library')!;
	const projectText = dialog.querySelector<HTMLElement>('#symbol-project')!;
	const draftFields = dialog.querySelector<HTMLFieldSetElement>('#symbol-draft')!;
	const help = dialog.querySelector<HTMLElement>('#symbol-anchor-help')!;
	const fileInput = dialog.querySelector<HTMLInputElement>('#symbol-file')!;
	let draft: CustomSymbolGraphic | null = null;

	const type = () => typeSelect.value as CustomizableSymbolType;
	const el = (name: string, attrs: Record<string, string | number>, parent: Element) => {
		const node = document.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
		parent.append(node);
		return node;
	};

	const handles = (g: CustomSymbolGraphic): Array<[Handle, Pt]> => {
		const [x, y, w, h] = g.box;
		const r = Math.max(w, h) * 0.35;
		if (isLineType(g.type)) {
			const [s, e] = [g.start!, g.end!];
			const at = (t: number): Pt => [s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t];
			return [
				['start', s],
				['end', e],
				['stretch0', at(g.stretch![0])],
				['stretch1', at(g.stretch![1])],
				...(g.label ? [['label', g.label.at] as [Handle, Pt]] : []),
			];
		}
		const a = g.anchor ?? [x + w / 2, y + h / 2];
		const d = ((g.direction ?? 0) * Math.PI) / 180;
		return [
			['anchor', a],
			['direction', [a[0] + Math.cos(d) * r, a[1] + Math.sin(d) * r]],
			...(g.label ? [['label', g.label.at] as [Handle, Pt]] : []),
		];
	};

	const renderPreview = () => {
		preview.replaceChildren();
		if (!draft) return;
		const sketch = new SketchDocument();
		sketch.customSymbols = { [draft.type]: draft };
		if (isLineType(draft.type)) {
			const a = sketch.addPoint({ x: 0, y: 0 });
			const b = sketch.addPoint({ x: 120, y: 0 });
			addLineSymbol(sketch, draft.type, a.id, b.id);
		} else {
			const p1 = sketch.addPoint({ x: -40, y: 0 });
			const p2 = sketch.addPoint({ x: 40, y: 0 });
			const edge = sketch.addLine(p1.id, p2.id);
			const p = sketch.addPoint({ x: 0, y: 0 });
			if (draft.type !== 'button') sketch.addPointOnLineConstraint(p.id, edge.id);
			addPointSymbol(sketch, draft.type, p.id, { curveId: draft.type === 'button' ? undefined : edge.id, side: 1 });
		}
		const { markup, extent } = symbolsMarkup(sketch, { buttonStyle: 'dots', stroke: 'currentColor', strokeWidth: 0.4 });
		const xs = extent.map(p => p[0]).concat([-10, 10]);
		const ys = extent.map(p => p[1]).concat([-10, 10]);
		const [minX, minY] = [Math.min(...xs) - 5, Math.min(...ys) - 5];
		preview.setAttribute('viewBox', `${minX} ${minY} ${Math.max(...xs) + 5 - minX} ${Math.max(...ys) + 5 - minY}`);
		if (!isLineType(draft.type)) {
			el('line', { x1: -40, y1: 0, x2: 40, y2: 0, class: 'symbol-preview-edge' }, preview);
		}
		const group = el('g', {}, preview);
		group.innerHTML = markup;
	};

	const render = () => {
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
		draftFields.hidden = !draft;
		canvas.replaceChildren();
		if (!draft) {
			canvas.removeAttribute('viewBox');
			preview.replaceChildren();
			return;
		}
		field('draftName').value = draft.name;
		field('draftWidth').value = String(Number((draft.box[2] * draft.mmPerUnit).toFixed(2)));
		field('draftLabel').checked = !!draft.label;
		help.textContent = isLineType(draft.type)
			? 'Drag the ends (blue) to the symbol’s two ends, and the stretch marks (orange) to the part that stretches; the parts outside them keep their size.'
			: draft.type === 'notch'
				? 'Drag the anchor (blue) to where the notch meets the edge and the arrow to the way it points out of the piece.'
				: 'Drag the anchor (blue) to the point the symbol sits on and the arrow to the way it points.';
		const [x, y, w, h] = draft.box;
		const pad = Math.max(w, h) * 0.5;
		canvas.setAttribute('viewBox', `${x - pad} ${y - pad} ${w + 2 * pad} ${h + 2 * pad}`);
		el('rect', { x, y, width: w, height: h, class: 'symbol-canvas-box' }, canvas);
		for (const p of draft.paths) {
			el('path', { d: p.d, class: p.fill ? 'symbol-canvas-fill' : 'symbol-canvas-line' }, canvas);
			if (p.fill && p.stroke) el('path', { d: p.d, class: 'symbol-canvas-line' }, canvas);
		}
		const r = Math.max(w, h) * 0.04;
		const hs = handles(draft);
		const anchor = hs.find(([k]) => k === 'anchor' || k === 'start')![1];
		const tip = hs.find(([k]) => k === 'direction' || k === 'end')![1];
		el('line', { x1: anchor[0], y1: anchor[1], x2: tip[0], y2: tip[1], class: 'symbol-canvas-axis' }, canvas);
		for (const [kind, [hx, hy]] of hs) {
			const handle = el(
				'circle',
				{ cx: hx, cy: hy, r, class: `symbol-handle symbol-handle-${kind}`, 'data-handle': kind, tabindex: 0 },
				canvas
			);
			const title = el('title', {}, handle);
			title.textContent = kind;
		}
		renderPreview();
	};

	let dragging: Handle | null = null;
	const toGraphic = (e: PointerEvent): Pt => {
		const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(canvas.getScreenCTM()!.inverse());
		return [p.x, p.y];
	};
	const moveHandle = (kind: Handle, p: Pt) => {
		if (!draft) return;
		if (kind === 'anchor') draft.anchor = p;
		else if (kind === 'direction') {
			const a = draft.anchor!;
			draft.direction = Number(((Math.atan2(p[1] - a[1], p[0] - a[0]) * 180) / Math.PI).toFixed(1));
		} else if (kind === 'start') draft.start = p;
		else if (kind === 'end') draft.end = p;
		else if (kind === 'label') draft.label = { at: p, angle: draft.label?.angle ?? 0 };
		else {
			// Stretch marks slide along the start–end axis and stay in order.
			const [s, e] = [draft.start!, draft.end!];
			const len2 = (e[0] - s[0]) ** 2 + (e[1] - s[1]) ** 2 || 1;
			const t = Math.min(1, Math.max(0, ((p[0] - s[0]) * (e[0] - s[0]) + (p[1] - s[1]) * (e[1] - s[1])) / len2));
			const st = [...draft.stretch!] as [number, number];
			if (kind === 'stretch0') st[0] = Math.min(t, st[1]);
			else st[1] = Math.max(t, st[0]);
			draft.stretch = st;
		}
	};
	canvas.addEventListener('pointerdown', e => {
		const kind = (e.target as Element).closest<SVGElement>('[data-handle]')?.dataset.handle as Handle | undefined;
		if (!kind) return;
		dragging = kind;
		canvas.setPointerCapture(e.pointerId);
	});
	canvas.addEventListener('pointermove', e => {
		if (!dragging) return;
		moveHandle(dragging, toGraphic(e));
		render();
	});
	canvas.addEventListener('pointerup', () => {
		dragging = null;
	});
	canvas.addEventListener('keydown', e => {
		// Arrow keys move a focused handle by a hundredth of the graphic.
		const kind = (e.target as Element).closest<SVGElement>('[data-handle]')?.dataset.handle as Handle | undefined;
		const moves: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
		if (!draft || !kind || !moves[e.key]) return;
		e.preventDefault();
		const step = Math.max(draft.box[2], draft.box[3]) * (e.shiftKey ? 0.1 : 0.01);
		const p = handles(draft).find(([k]) => k === kind)![1];
		moveHandle(kind, [p[0] + moves[e.key][0] * step, p[1] + moves[e.key][1] * step]);
		render();
		canvas.querySelector<SVGElement>(`[data-handle="${kind}"]`)?.focus();
	});

	typeSelect.addEventListener('change', () => {
		draft = null;
		render();
	});
	form.addEventListener('change', e => {
		const target = e.target as HTMLInputElement;
		if (!draft || !target.name.startsWith('draft')) return;
		if (target.name === 'draftName') draft.name = target.value.trim() || draft.name;
		else if (target.name === 'draftWidth') {
			const width = Number(target.value);
			if (width > 0) draft.mmPerUnit = width / draft.box[2];
		} else if (target.name === 'draftLabel') {
			const [x, y, w, h] = draft.box;
			draft.label = target.checked ? { at: [x + w / 2, y + h + h * 0.3], angle: 0 } : undefined;
		}
		render();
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
		draft = newCustomGraphic(`graphic_${Date.now().toString(36)}`, file.name.replace(/\.svg$/i, ''), type(), imported);
		render();
	});
	const saveToLibrary = (g: CustomSymbolGraphic) => {
		const library = loadSymbolLibrary().filter(x => x.id !== g.id);
		if (!saveSymbolLibrary([...library, structuredClone(g)])) {
			showMessage('Could not save to this browser’s storage; the project still keeps the graphic it uses.');
		}
	};
	dialog.querySelector('#btn-symbol-use')!.addEventListener('click', () => {
		if (!draft) return;
		saveToLibrary(draft);
		onChange(draft.type, structuredClone(draft));
		render();
	});
	dialog.querySelector('#btn-symbol-save')!.addEventListener('click', () => {
		if (!draft) return;
		saveToLibrary(draft);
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
		else if (button.dataset.action === 'edit') draft = structuredClone(g);
		else if (window.confirm(`Delete “${g.name}” from your library?`)) {
			saveSymbolLibrary(loadSymbolLibrary().filter(x => x.id !== g.id));
			if (draft?.id === g.id) draft = null;
		}
		render();
	});
	dialog.querySelector('#btn-close-symbol-editor')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: () => {
			draft = null;
			render();
			dialog.showModal();
		},
	};
}
