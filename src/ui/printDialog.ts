import { DEFAULT_PRINT_SETTINGS, assemblyHelp, readPrintSettings, type PrintSettings } from '../model/print/layout';
import { buildPrintPdf, planPrint } from '../model/print/pdf';
import {
	activeLayout,
	composeLayoutArtwork,
	layoutPrintSettings,
	pageLabel,
	pageSize,
	type PrintLayouts,
} from '../model/print/printLayouts';
import type { LayoutPiece } from './printLayoutsDialog';

/** What the print dialog prints from; layouts are edited in the layout editor (PRJ-5). */
export interface PrintSource {
	/** Each piece's artwork with the given sizes nested (SIZ-9). */
	getPieces(sizeIds: readonly string[]): LayoutPiece[];
	getSizes(): Array<{ id: string; name: string }>;
	/** The first page's legend naming the sizes' line styles (SIZ-5). */
	legend(sizeIds: readonly string[]): string;
	getLayouts(): PrintLayouts;
	setLayouts(layouts: PrintLayouts): void;
	getSettings(): PrintSettings;
	setSettings(settings: PrintSettings): void;
	/** Opens the layout editor on a page size; the dialog reopens its view when it closes. */
	arrange(pageId: string, done: () => void): void;
}

const MM_PER = { in: 25.4, mm: 1 } as const;

export function printDialogMarkup(): string {
	const radio = (name: string, value: string, label: string) =>
		`<label><input type="radio" name="${name}" value="${value}" /> ${label}</label>`;
	const check = (name: string, label: string, value = 'on') =>
		`<label><input type="checkbox" name="${name}" value="${value}" /> ${label}</label>`;
	return `
		<dialog class="svg-export-dialog print-dialog" id="print-dialog" aria-labelledby="print-title">
			<form method="dialog">
				<h2 id="print-title">Print PDF</h2>
				<div class="print-layout">
					<div class="print-options">
						<fieldset>
							<legend>Output</legend>
							${radio('mode', 'poster', 'Poster (tiled pages)')}
							${radio('mode', 'full', 'Full size (one page)')}
						</fieldset>
						<div data-poster>
							<label class="svg-export-row">Page size
								<select name="page"></select>
							</label>
							<label class="svg-export-row">Orientation
								<select name="orientation">
									<option value="auto">Fewest pages</option>
									<option value="portrait">Portrait</option>
									<option value="landscape">Landscape</option>
								</select>
							</label>
						</div>
						<label class="svg-export-row">Units
							<select name="unit"><option value="in">in</option><option value="mm">mm</option></select>
						</label>
						<label class="svg-export-row">Margin
							<input type="number" name="margin" min="0" step="any" required />
						</label>
						<fieldset data-poster>
							<legend>Joins</legend>
							${radio('join', 'overlap', 'Overlap')}
							${radio('join', 'trim', 'Trim and butt')}
							<label class="svg-export-row" data-overlap>Overlap
								<input type="number" name="overlap" min="0" step="any" required />
							</label>
							<span data-overlap>${check('shadeOverlap', 'Shade overlap')}</span>
							${check('cutLines', 'Cut lines')}
						</fieldset>
						<fieldset data-poster>
							<legend>Marks</legend>
							${check('marks', 'Crosshairs', 'crosshair')}
							${check('marks', 'Diamonds', 'diamond')}
							${check('marks', 'Circles', 'circle')}
							${check('joinLabels', 'Join labels')}
						</fieldset>
						${check('scaleBar', 'Scale bar on each page')}
						<fieldset id="print-sizes">
							<legend>Sizes</legend>
							<div id="print-size-list"></div>
						</fieldset>
						<fieldset id="print-pieces">
							<legend>Pieces</legend>
							<div id="print-piece-list"></div>
						</fieldset>
					</div>
					<div class="print-pages">
						<div class="print-place">
							<p class="print-caption" id="print-caption" aria-live="polite"></p>
							<button type="button" class="btn-header" id="btn-print-arrange" data-poster>Arrange pieces…</button>
						</div>
						<iframe class="print-preview" id="print-preview" title="PDF preview"></iframe>
						<p class="print-help" id="print-help"></p>
					</div>
				</div>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-cancel-print">Close</button>
					<button type="submit" class="btn-header primary" id="btn-print-download">Download PDF</button>
				</div>
			</form>
		</dialog>`;
}

/** Wires the print dialog: it prints the chosen pieces as the chosen page size's layout places them (PCE-7). */
export function bindPrintDialog(
	dialog: HTMLDialogElement,
	source: PrintSource,
	download: (pdf: Uint8Array) => void,
	showError: (message: string) => void
): { open: () => void } {
	const form = dialog.querySelector('form')!;
	const caption = dialog.querySelector<HTMLElement>('#print-caption')!;
	const preview = dialog.querySelector<HTMLIFrameElement>('#print-preview')!;
	const help = dialog.querySelector<HTMLElement>('#print-help')!;
	const pieceList = dialog.querySelector<HTMLElement>('#print-piece-list')!;
	const sizeList = dialog.querySelector<HTMLElement>('#print-size-list')!;
	const downloadButton = dialog.querySelector<HTMLButtonElement>('#btn-print-download')!;
	const pageSelect = form.elements.namedItem('page') as HTMLSelectElement;
	const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	let pieces: LayoutPiece[] = [];
	let chosen = new Set<string>();
	let sizes: Array<{ id: string; name: string }> = [];
	let chosenSizes = new Set<string>();
	const sizeIds = () => sizes.filter(size => chosenSizes.has(size.id)).map(size => size.id);
	let layouts: PrintLayouts = source.getLayouts();
	let base = readPrintSettings(DEFAULT_PRINT_SETTINGS);
	let previewUrl: string | null = null;
	let buildToken = 0;
	let buildTimer = 0;

	// The PDF's settings: the dialog's output mode and marks with the page size's layout.
	const settings = (): PrintSettings => ({ ...layoutPrintSettings(activeLayout(layouts), base), mode: base.mode });
	const artwork = () =>
		composeLayoutArtwork(
			activeLayout(layouts),
			pieces.filter(p => chosen.has(p.id))
		);
	const size = () => pageSize(layouts, activeLayout(layouts).pageId);
	const plan = () => (chosen.size ? planPrint(artwork(), settings(), size()) : null);

	const read = (): PrintSettings => {
		const data = new FormData(form);
		const unit = data.get('unit') === 'mm' ? 'mm' : 'in';
		const length = (name: string) => Number(data.get(name)) * MM_PER[unit];
		return readPrintSettings({
			mode: data.get('mode'),
			orientation: data.get('orientation'),
			unit,
			margin: length('margin'),
			join: data.get('join'),
			overlap: length('overlap'),
			shadeOverlap: data.has('shadeOverlap'),
			cutLines: data.has('cutLines'),
			marks: data.getAll('marks'),
			joinLabels: data.has('joinLabels'),
			scaleBar: data.has('scaleBar'),
		});
	};

	const fill = () => {
		const s = settings();
		pageSelect.innerHTML = layouts.layouts
			.map(l => `<option value="${l.pageId}">${pageLabel(layouts, l.pageId).replace(/</g, '&lt;')}</option>`)
			.join('');
		pageSelect.value = activeLayout(layouts).pageId;
		const set = (name: string, value: string) =>
			form.querySelectorAll<HTMLInputElement>(`[name="${name}"]`).forEach(el => {
				if (el.type === 'radio' || el.type === 'checkbox') el.checked = el.value === value;
				else el.value = value;
			});
		set('mode', s.mode);
		set('orientation', s.orientation);
		set('unit', s.unit);
		set('join', s.join);
		const round = (mm: number) => String(Number((mm / MM_PER[s.unit]).toFixed(s.unit === 'in' ? 3 : 1)));
		input('margin').value = round(s.margin);
		input('overlap').value = round(s.overlap);
		for (const name of ['shadeOverlap', 'cutLines', 'joinLabels', 'scaleBar'] as const) input(name).checked = s[name];
		form.querySelectorAll<HTMLInputElement>('[name="marks"]').forEach(el => {
			el.checked = s.marks.includes(el.value as PrintSettings['marks'][number]);
		});
		const checks = (items: Array<{ id: string; name: string }>, on: Set<string>, key: 'piece' | 'size') =>
			items.map(item => {
				const label = document.createElement('label');
				const box = document.createElement('input');
				box.type = 'checkbox';
				box.dataset[key] = item.id;
				box.checked = on.has(item.id);
				label.append(box, ` ${item.name}`);
				return label;
			});
		pieceList.replaceChildren(...checks(pieces, chosen, 'piece'));
		sizeList.replaceChildren(...checks(sizes, chosenSizes, 'size'));
		dialog.querySelector<HTMLElement>('#print-pieces')!.hidden = pieces.length < 2;
		dialog.querySelector<HTMLElement>('#print-sizes')!.hidden = sizes.length === 0;
	};

	const render = () => {
		const s = settings();
		form.querySelectorAll<HTMLElement>('[data-poster]').forEach(node => {
			node.hidden = s.mode !== 'poster';
		});
		form.querySelectorAll<HTMLElement>('[data-overlap]').forEach(node => {
			node.hidden = s.join !== 'overlap';
		});
		help.textContent = assemblyHelp(s);
		const p = plan();
		downloadButton.disabled = !p;
		if (!p) {
			caption.textContent = chosen.size ? 'The margins leave no room on the page.' : 'Choose a piece to print.';
			return;
		}
		const L = p.layout;
		const count = L.cols * L.rows;
		const across = count === 1 ? '1 page' : `${count} pages (${L.cols} across × ${L.rows} down)`;
		caption.textContent =
			s.mode === 'full'
				? '1 page, full size'
				: `${across}, ${L.page[0] <= L.page[1] ? 'portrait' : 'landscape'} ${pageLabel(layouts, activeLayout(layouts).pageId)}, ${s.join === 'overlap' ? 'overlapped' : 'trimmed and butted'}`;
	};

	const rebuildPreview = () => {
		clearTimeout(buildTimer);
		const token = ++buildToken;
		buildTimer = window.setTimeout(async () => {
			if (!plan()) return;
			try {
				const pdf = await buildPrintPdf(artwork(), settings(), size(), source.legend(sizeIds()));
				if (token !== buildToken) return;
				if (previewUrl) URL.revokeObjectURL(previewUrl);
				previewUrl = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
				preview.src = previewUrl;
			} catch (error) {
				showError(error instanceof Error ? error.message : 'Could not build the PDF');
			}
		}, 250);
	};

	const refresh = () => {
		fill();
		render();
		rebuildPreview();
	};

	form.addEventListener('change', e => {
		const target = e.target as HTMLInputElement | HTMLSelectElement;
		if (target.dataset.size && target instanceof HTMLInputElement) {
			if (target.checked) chosenSizes.add(target.dataset.size);
			else chosenSizes.delete(target.dataset.size);
			// shortcut: re-solves every piece per size on each change; cache per size if this gets slow.
			pieces = source.getPieces(sizeIds());
			render();
			rebuildPreview();
			return;
		}
		if (target.dataset.piece && target instanceof HTMLInputElement) {
			if (target.checked) chosen.add(target.dataset.piece);
			else chosen.delete(target.dataset.piece);
			render();
			rebuildPreview();
			return;
		}
		if (target === pageSelect) {
			layouts = { ...layouts, activePage: pageSelect.value };
			source.setLayouts(layouts);
			refresh();
			return;
		}
		if (!form.checkValidity()) return;
		const current = settings();
		const next = read();
		// Changing the unit converts the shown margin and overlap, it does not reinterpret them.
		if (next.unit !== current.unit) {
			next.margin = current.margin;
			next.overlap = current.overlap;
		}
		base = { ...base, mode: next.mode };
		source.setSettings(base);
		const { orientation, unit, margin, join, overlap, shadeOverlap, cutLines, marks, joinLabels, scaleBar } = next;
		layouts = structuredClone(layouts);
		activeLayout(layouts).settings = {
			orientation,
			unit,
			margin,
			join,
			overlap,
			shadeOverlap,
			cutLines,
			marks,
			joinLabels,
			scaleBar,
		};
		source.setLayouts(layouts);
		refresh();
	});

	dialog.querySelector('#btn-print-arrange')!.addEventListener('click', () => {
		source.arrange(activeLayout(layouts).pageId, () => {
			layouts = source.getLayouts();
			pieces = source.getPieces(sizeIds());
			refresh();
		});
	});
	dialog.querySelector('#btn-cancel-print')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());
	dialog.addEventListener('close', () => {
		buildToken++;
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = null;
		preview.removeAttribute('src');
	});
	form.addEventListener('submit', async e => {
		e.preventDefault();
		if (!plan()) return;
		try {
			download(await buildPrintPdf(artwork(), settings(), size(), source.legend(sizeIds())));
		} catch (error) {
			showError(error instanceof Error ? error.message : 'Could not build the PDF');
		}
	});

	return {
		open: () => {
			sizes = source.getSizes();
			chosenSizes = new Set(sizes.map(size => size.id));
			pieces = source.getPieces(sizeIds());
			chosen = new Set(pieces.map(p => p.id));
			layouts = source.getLayouts();
			base = readPrintSettings(source.getSettings());
			refresh();
			dialog.showModal();
		},
	};
}
