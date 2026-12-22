import {
	DEFAULT_PRINT_SETTINGS,
	PAPERS,
	POINTS_PER_MM,
	assemblyHelp,
	readPrintSettings,
	type PrintSettings,
} from '../model/print/layout';
import { buildPrintPdf, planPrint, type PrintArtwork } from '../model/print/pdf';

const SVG_NS = 'http://www.w3.org/2000/svg';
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
							<label class="svg-export-row">Paper
								<select name="paper">${Object.entries(PAPERS)
									.map(([id, { label }]) => `<option value="${id}">${label}</option>`)
									.join('')}</select>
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
					</div>
					<div class="print-pages">
						<div data-poster>
							<svg class="print-map" id="print-map" tabindex="0" role="img" aria-label="Page map: drag the sketch or use the arrow keys to move it"></svg>
							<p class="print-caption" id="print-caption" aria-live="polite"></p>
							<div class="print-place">
								<button type="button" class="btn-header" id="btn-print-center">Center</button>
								<button type="button" class="btn-header" id="btn-print-corner">Corner</button>
							</div>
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

/**
 * Wires the print dialog. getArtwork gives the sketch's print artwork; settings changes go back
 * through onChange so they are saved with the sketch.
 */
export function bindPrintDialog(
	dialog: HTMLDialogElement,
	getArtwork: () => PrintArtwork,
	getSettings: () => PrintSettings,
	onChange: (settings: PrintSettings) => void,
	download: (pdf: Uint8Array) => void,
	showError: (message: string) => void
): { open: () => void } {
	const form = dialog.querySelector('form')!;
	const map = dialog.querySelector<SVGSVGElement>('#print-map')!;
	const caption = dialog.querySelector<HTMLElement>('#print-caption')!;
	const preview = dialog.querySelector<HTMLIFrameElement>('#print-preview')!;
	const help = dialog.querySelector<HTMLElement>('#print-help')!;
	const downloadButton = dialog.querySelector<HTMLButtonElement>('#btn-print-download')!;
	const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
	let artwork: PrintArtwork | null = null;
	let settings = readPrintSettings(DEFAULT_PRINT_SETTINGS);
	let previewUrl: string | null = null;
	let buildToken = 0;
	let buildTimer = 0;

	const read = (): PrintSettings => {
		const data = new FormData(form);
		const unit = data.get('unit') === 'mm' ? 'mm' : 'in';
		const length = (name: string) => Number(data.get(name)) * MM_PER[unit];
		return readPrintSettings({
			mode: data.get('mode'),
			paper: data.get('paper'),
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
			placement: settings.placement,
		});
	};

	const fill = (s: PrintSettings) => {
		const set = (name: string, value: string) =>
			form.querySelectorAll<HTMLInputElement>(`[name="${name}"]`).forEach(el => {
				if (el.type === 'radio' || el.type === 'checkbox') el.checked = el.value === value;
				else el.value = value;
			});
		set('mode', s.mode);
		set('paper', s.paper);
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
	};

	const el = (name: string, attrs: Record<string, string | number>, parent: Element) => {
		const node = document.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
		parent.append(node);
		return node;
	};

	const render = () => {
		form.querySelectorAll<HTMLElement>('[data-poster]').forEach(node => {
			node.hidden = settings.mode !== 'poster';
		});
		form.querySelectorAll<HTMLElement>('[data-overlap]').forEach(node => {
			node.hidden = settings.join !== 'overlap';
		});
		help.textContent = assemblyHelp(settings);
		const plan = artwork && planPrint(artwork, settings);
		map.replaceChildren();
		downloadButton.disabled = !plan;
		if (!plan) {
			caption.textContent = 'The margins leave no room on the page.';
			return;
		}
		const L = plan.layout;
		const width = (L.cols - 1) * L.step[0] + L.cw;
		const height = (L.rows - 1) * L.step[1] + L.ch;
		map.setAttribute('viewBox', `-4 -4 ${width + 8} ${height + 8}`);
		for (let r = 0; r < L.rows; r++) {
			for (let c = 0; c < L.cols; c++) {
				const [x, y] = [c * L.step[0], r * L.step[1]];
				el('rect', { x, y, width: L.cw, height: L.ch, class: 'print-map-page' }, map);
				const label = el('text', { x: x + L.cw / 2, y: y + L.ch / 2, class: 'print-map-number' }, map);
				label.textContent = String(r * L.cols + c + 1);
			}
		}
		el('rect', { x: L.off[0], y: L.off[1], width: plan.width, height: plan.height, class: 'print-map-sketch' }, map);
		const across = L.cols * L.rows === 1 ? '1 page' : `${L.cols * L.rows} pages (${L.cols} across × ${L.rows} down)`;
		const portrait = L.page[0] <= L.page[1] ? 'portrait' : 'landscape';
		caption.textContent = `${across}, ${portrait} ${PAPERS[settings.paper].label}, ${settings.join === 'overlap' ? 'overlapped' : 'trimmed and butted'}`;
	};

	const rebuildPreview = () => {
		clearTimeout(buildTimer);
		const token = ++buildToken;
		buildTimer = window.setTimeout(async () => {
			if (!artwork || !planPrint(artwork, settings)) return;
			try {
				const pdf = await buildPrintPdf(artwork, settings);
				if (token !== buildToken) return;
				if (previewUrl) URL.revokeObjectURL(previewUrl);
				previewUrl = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
				preview.src = previewUrl;
			} catch (error) {
				showError(error instanceof Error ? error.message : 'Could not build the PDF');
			}
		}, 250);
	};

	const update = (next: PrintSettings) => {
		settings = next;
		onChange(settings);
		render();
		rebuildPreview();
	};

	// The sketch's corner as layoutPages placed it, in mm, after any clamping.
	const currentPlacement = () => {
		const plan = artwork && planPrint(artwork, settings);
		return plan ? { x: plan.layout.off[0] / POINTS_PER_MM, y: plan.layout.off[1] / POINTS_PER_MM } : { x: 0, y: 0 };
	};
	const moveBy = (dx: number, dy: number) => {
		const p = currentPlacement();
		update({ ...settings, placement: { x: p.x + dx, y: p.y + dy } });
	};

	form.addEventListener('change', () => {
		if (!form.checkValidity()) return;
		const unitChanged = (form.elements.namedItem('unit') as HTMLSelectElement).value !== settings.unit;
		const next = read();
		// Changing the unit converts the shown margin and overlap, it does not reinterpret them.
		if (unitChanged) {
			next.margin = settings.margin;
			next.overlap = settings.overlap;
			fill(next);
		}
		update(next);
	});

	let drag: { x: number; y: number; start: { x: number; y: number } } | null = null;
	const toMapPoints = (e: PointerEvent) => {
		const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM()!.inverse());
		return { x: point.x, y: point.y };
	};
	map.addEventListener('pointerdown', e => {
		if (!(e.target instanceof SVGElement) || !e.target.classList.contains('print-map-sketch')) return;
		drag = { ...toMapPoints(e), start: currentPlacement() };
		map.setPointerCapture(e.pointerId);
	});
	map.addEventListener('pointermove', e => {
		if (!drag) return;
		const p = toMapPoints(e);
		settings = {
			...settings,
			placement: {
				x: drag.start.x + (p.x - drag.x) / POINTS_PER_MM,
				y: drag.start.y + (p.y - drag.y) / POINTS_PER_MM,
			},
		};
		render();
	});
	map.addEventListener('pointerup', () => {
		if (!drag) return;
		drag = null;
		update({ ...settings, placement: currentPlacement() });
	});
	map.addEventListener('keydown', e => {
		const step = (e.shiftKey ? 10 : 1) * (settings.unit === 'in' ? 25.4 / 16 : 1);
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step],
		};
		const move = moves[e.key];
		if (!move) return;
		e.preventDefault();
		moveBy(...move);
	});
	dialog.querySelector('#btn-print-center')!.addEventListener('click', () => update({ ...settings, placement: null }));
	dialog
		.querySelector('#btn-print-corner')!
		.addEventListener('click', () => update({ ...settings, placement: { x: 0, y: 0 } }));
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
		if (!artwork) return;
		try {
			download(await buildPrintPdf(artwork, settings));
		} catch (error) {
			showError(error instanceof Error ? error.message : 'Could not build the PDF');
		}
	});

	return {
		open: () => {
			artwork = getArtwork();
			settings = readPrintSettings(getSettings());
			fill(settings);
			render();
			rebuildPreview();
			dialog.showModal();
		},
	};
}
