import { DEFAULT_PRINT_SETTINGS, assemblyHelp, readPrintSettings, type PrintSettings } from '../model/print/layout';
import {
	buildPrintPdf,
	constructionOffPages,
	drawnViewBox,
	joinsNeeded,
	planLayoutPrint,
	type PrintLayers,
} from '../model/print/pdf';
import {
	activeLayout,
	composeLayoutArtwork,
	layoutPrintSettings,
	newLayout,
	pageLabel,
	pageSize,
	type PrintLayouts,
} from '../model/print/printLayouts';
import type { LayoutPiece } from './printLayoutsDialog';
import type { SizeStyle } from '../model/print/infoBox';

/** What the print dialog prints from; layouts are edited in the layout editor (PRJ-5). */
export interface PrintSource {
	/** Each piece's artwork with the given sizes nested (SIZ-9), and the optional layers (PRT-1). */
	getPieces(sizeIds: readonly string[], layers?: PrintLayers, viewIds?: readonly string[]): LayoutPiece[];
	getSizes(): Array<{ id: string; name: string }>;
	/** The project's views and their word (VIEW-4, VIEW-5). */
	getViews(): { word: string; views: Array<{ id: string; name: string }> };
	/** The first page's legend naming the sizes' line styles (SIZ-5). */
	legend(sizeIds: readonly string[]): string;
	/** The chosen sizes' names, colors and line styles, for the pattern info box (PRJ-7). */
	sizeStyles(sizeIds: readonly string[]): SizeStyle[];
	getLayouts(): PrintLayouts;
	setLayouts(layouts: PrintLayouts): void;
	getSettings(): PrintSettings;
	setSettings(settings: PrintSettings): void;
	/** Opens the layout editor on a page size; the dialog reopens its view when it closes. */
	arrange(pageId: string, done: () => void): void;
}

/** The page size choice that prints full size, whatever layouts exist. */
const FULL = '__full__';

/** The drawing line types Draw offers (PRT-1), sewing lines first. */
const PRINT_LINE_TYPES: ReadonlyArray<[PrintSettings['lineTypes'][number], string]> = [
	['fold', 'Fold lines'],
	['stitch', 'Stitch lines'],
	['centerline', 'Centerlines'],
	['hidden', 'Hidden lines'],
	['phantom', 'Phantom lines'],
	['cutting_plane', 'Cutting plane lines'],
];

export function printDialogMarkup(): string {
	const check = (name: string, label: string, value = 'on') =>
		`<label><input type="checkbox" name="${name}" value="${value}" /> ${label}</label>`;
	return `
		<dialog class="svg-export-dialog print-dialog" id="print-dialog" aria-labelledby="print-title">
			<form method="dialog">
				<h2 id="print-title">Print PDF</h2>
				<div class="print-layout">
					<div class="print-options">
						<label class="svg-export-row">Page size
							<select name="page"></select>
						</label>
						<p class="print-help" id="print-no-layouts" hidden>Only full size so far: add page sizes for tiled
							printing in Project → Print Layouts… (or below), where their orientation, margins and joins are set.</p>
						<fieldset>
							<legend>Draw</legend>
							${check('regions', 'Region fills')}
							${check('dimensions', 'Dimensions and angles')}
							${check('construction', 'Construction lines')}
							${PRINT_LINE_TYPES.map(([type, label]) => check('lineTypes', label, type)).join('')}
						</fieldset>
						<fieldset data-poster>
							<legend>On the pages</legend>
							<span data-overlap>${check('shadeOverlap', 'Shade overlap')}</span>
							${check('cutLines', 'Cut lines')}
							${check('marks', 'Crosshairs', 'crosshair')}
							${check('marks', 'Diamonds', 'diamond')}
							${check('marks', 'Circles', 'circle')}
							${check('joinLabels', 'Join labels')}
						</fieldset>
						${check('scaleBar', 'Scale box on each page')}
						<fieldset id="print-views">
							<legend id="print-views-legend">Views</legend>
							<div id="print-view-list"></div>
						</fieldset>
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
							<button type="button" class="btn-header" id="btn-print-arrange">Arrange pieces…</button>
						</div>
						<div class="trace-warning-banner" id="print-warning" role="alert" hidden></div>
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
	const noLayouts = dialog.querySelector<HTMLElement>('#print-no-layouts')!;
	const arrangeButton = dialog.querySelector<HTMLButtonElement>('#btn-print-arrange')!;
	const warning = dialog.querySelector<HTMLElement>('#print-warning')!;
	let pieces: LayoutPiece[] = [];
	let chosen = new Set<string>();
	let sizes: Array<{ id: string; name: string }> = [];
	let chosenSizes = new Set<string>();
	const sizeIds = () => sizes.filter(size => chosenSizes.has(size.id)).map(size => size.id);
	const viewList = dialog.querySelector<HTMLElement>('#print-view-list')!;
	let views: Array<{ id: string; name: string }> = [];
	let chosenViews = new Set<string>();
	// With no views, nothing is filtered by view.
	const viewIds = () => (views.length ? views.filter(v => chosenViews.has(v.id)).map(v => v.id) : undefined);
	const loadPieces = () => source.getPieces(sizeIds(), base, viewIds());
	let layouts: PrintLayouts = source.getLayouts();
	let base = readPrintSettings(DEFAULT_PRINT_SETTINGS);
	let previewUrl: string | null = null;
	let buildToken = 0;
	let buildTimer = 0;

	// Full size needs no page size; poster mode prints the chosen page size's layout (PRJ-5).
	const tiled = () => (base.mode === 'poster' ? activeLayout(layouts) : undefined);
	const settings = (): PrintSettings => {
		const l = tiled();
		return l ? layoutPrintSettings(l, base) : { ...base, mode: 'full' };
	};
	const artwork = () => {
		const composed = composeLayoutArtwork(
			activeLayout(layouts) ?? newLayout('letter'),
			pieces.filter(p => chosen.has(p.id))
		);
		// Full size is one page as big as what it draws; tiled pages stay as the layout sets them (PRJ-5).
		return tiled() ? composed : { ...composed, viewBox: drawnViewBox(composed) };
	};
	const size = () => pageSize(layouts, tiled()?.pageId ?? 'letter');
	// The pattern info box and the printed sizes' styles (PRJ-7): its page prints, even one no piece is on.
	const infoFor = () => ({ info: layouts.info, sizes: source.sizeStyles(sizeIds()) });
	const laidOut = () => planLayoutPrint(artwork(), settings(), size(), infoFor());
	const plan = () => (chosen.size ? laidOut().plan : null);

	// The marks and labels on the pages; the layout itself is set in the layout editor.
	const readMarks = () => {
		const data = new FormData(form);
		return {
			shadeOverlap: data.has('shadeOverlap'),
			cutLines: data.has('cutLines'),
			marks: readPrintSettings({ marks: data.getAll('marks') }).marks,
			joinLabels: data.has('joinLabels'),
			scaleBar: data.has('scaleBar'),
		};
	};

	const fill = () => {
		const s = settings();
		pageSelect.innerHTML = `<option value="${FULL}">Full size (one page)</option>${layouts.layouts
			.map(l => `<option value="${l.pageId}">${pageLabel(layouts, l.pageId).replace(/</g, '&lt;')}</option>`)
			.join('')}`;
		pageSelect.value = tiled()?.pageId ?? FULL;
		noLayouts.hidden = layouts.layouts.length > 0;
		arrangeButton.textContent = layouts.layouts.length ? 'Arrange pieces…' : 'Add page sizes…';
		for (const name of [
			'shadeOverlap',
			'cutLines',
			'joinLabels',
			'scaleBar',
			'regions',
			'dimensions',
			'construction',
		] as const) {
			input(name).checked = s[name];
		}
		form.querySelectorAll<HTMLInputElement>('[name="marks"]').forEach(el => {
			el.checked = s.marks.includes(el.value as PrintSettings['marks'][number]);
		});
		form.querySelectorAll<HTMLInputElement>('[name="lineTypes"]').forEach(el => {
			el.checked = s.lineTypes.includes(el.value as PrintSettings['lineTypes'][number]);
		});
		const checks = (items: Array<{ id: string; name: string }>, on: Set<string>, key: 'piece' | 'size' | 'view') =>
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
		viewList.replaceChildren(...checks(views, chosenViews, 'view'));
		dialog.querySelector<HTMLElement>('#print-views')!.hidden = views.length === 0;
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
		warning.hidden = true;
		if (!p) {
			caption.textContent = chosen.size ? 'The margins leave no room on the page.' : 'Choose a piece to print.';
			return;
		}
		const L = p.layout;
		// Construction lines never place a piece or add a page, so they can run off the pages (PRJ-5).
		const off = tiled() ? constructionOffPages(laidOut().art, L) : [];
		if (off.length) {
			const names = off.map(id => pieces.find(piece => piece.id === id)?.name ?? id);
			const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
			warning.textContent = `Construction lines on ${list} run off the printed pages, so part of them won't print. Move ${names.length > 1 ? 'those pieces' : 'that piece'} in Arrange pieces… to make room.`;
			warning.hidden = false;
		}
		const count = joinsNeeded(laidOut().art, L).count;
		const across =
			count === 1
				? '1 page'
				: `${count} pages (${L.cols} across × ${L.rows} down${count < L.cols * L.rows ? ', empty pages left out' : ''})`;
		caption.textContent =
			s.mode === 'full'
				? '1 page, full size'
				: `${across}, ${L.page[0] <= L.page[1] ? 'portrait' : 'landscape'} ${pageLabel(layouts, tiled()!.pageId)}, ${s.join === 'overlap' ? 'overlapped' : 'trimmed and butted'}`;
	};

	const rebuildPreview = () => {
		clearTimeout(buildTimer);
		const token = ++buildToken;
		buildTimer = window.setTimeout(async () => {
			if (!plan()) return;
			try {
				const pdf = await buildPrintPdf(artwork(), settings(), size(), source.legend(sizeIds()), infoFor());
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
		if (target.dataset.view && target instanceof HTMLInputElement) {
			if (target.checked) chosenViews.add(target.dataset.view);
			else chosenViews.delete(target.dataset.view);
			pieces = loadPieces();
			chosen = new Set(pieces.map(p => p.id));
			fill();
			render();
			rebuildPreview();
			return;
		}
		if (target.dataset.size && target instanceof HTMLInputElement) {
			if (target.checked) chosenSizes.add(target.dataset.size);
			else chosenSizes.delete(target.dataset.size);
			// shortcut: re-solves every piece per size on each change; cache per size if this gets slow.
			pieces = loadPieces();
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
			if (pageSelect.value === FULL) base = { ...base, mode: 'full' };
			else {
				base = { ...base, mode: 'poster' };
				layouts = { ...layouts, activePage: pageSelect.value };
				source.setLayouts(layouts);
			}
			source.setSettings(base);
			refresh();
			return;
		}
		if (
			target.name === 'regions' ||
			target.name === 'dimensions' ||
			target.name === 'construction' ||
			target.name === 'lineTypes'
		) {
			// What is drawn is the project's choice, the same for every page size.
			base =
				target.name === 'lineTypes'
					? { ...base, lineTypes: readPrintSettings({ lineTypes: new FormData(form).getAll('lineTypes') }).lineTypes }
					: { ...base, [target.name]: (target as HTMLInputElement).checked };
			source.setSettings(base);
			pieces = loadPieces();
			refresh();
			return;
		}
		const marks = readMarks();
		const l = tiled();
		if (l) {
			layouts = structuredClone(layouts);
			Object.assign(activeLayout(layouts)!.settings, marks);
			source.setLayouts(layouts);
		} else {
			base = { ...base, ...marks };
			source.setSettings(base);
		}
		refresh();
	});

	dialog.querySelector('#btn-print-arrange')!.addEventListener('click', () => {
		source.arrange(activeLayout(layouts)?.pageId ?? '', () => {
			layouts = source.getLayouts();
			pieces = loadPieces();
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
			download(await buildPrintPdf(artwork(), settings(), size(), source.legend(sizeIds()), infoFor()));
		} catch (error) {
			showError(error instanceof Error ? error.message : 'Could not build the PDF');
		}
	});

	return {
		open: () => {
			sizes = source.getSizes();
			chosenSizes = new Set(sizes.map(size => size.id));
			const viewInfo = source.getViews();
			views = viewInfo.views;
			chosenViews = new Set(views.map(v => v.id));
			dialog.querySelector<HTMLElement>('#print-views-legend')!.textContent = `${viewInfo.word}s`;
			base = readPrintSettings(source.getSettings());
			pieces = loadPieces();
			chosen = new Set(pieces.map(p => p.id));
			layouts = source.getLayouts();
			refresh();
			dialog.showModal();
		},
	};
}
