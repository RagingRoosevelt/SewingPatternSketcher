type PdfImport = typeof import('../model/io/pdfImport');
type PdfPattern = import('../model/io/pdfImport').PdfPattern;
import { guessSizeLayers, mergePdfPieces, type PdfPiece, pieceSizeIssue } from '../model/io/pdfPattern';
import type { SketchDocument } from '../model/sketch';
import { sizeColor } from '../model/sizes';
import { escapeHtml } from './panels/inspector/inlineValueControl';

export function pdfImportWizardMarkup(): string {
	return `
		<dialog class="svg-export-dialog pdf-wizard" id="pdf-wizard-dialog" aria-labelledby="pdf-wizard-title">
			<form method="dialog">
				<header>
					<h2 id="pdf-wizard-title">Import pattern PDF</h2>
					<p id="pdf-wizard-step" class="print-help"></p>
				</header>
				<div class="pdf-wizard-body" id="pdf-wizard-body"></div>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-pdf-wizard-cancel">Cancel</button>
					<button type="button" class="btn-header" id="btn-pdf-wizard-back">Back</button>
					<button type="submit" class="btn-header primary" id="btn-pdf-wizard-next">Next</button>
				</div>
			</form>
		</dialog>`;
}

type Step = 'layers' | 'pieces';

/**
 * The PDF import wizard (PCE-13): confirm which layers are sizes, then check each piece's name
 * and the size of each of its outlines. onDone gets the pieces as a project, for the Import
 * Pieces picker (PCE-9).
 */
export function bindPdfImportWizard(
	dialog: HTMLDialogElement,
	onDone: (source: SketchDocument, fileName: string) => void
): { open: (pattern: PdfPattern, fileName: string, io: PdfImport) => void } {
	const form = dialog.querySelector('form')!;
	const body = dialog.querySelector<HTMLElement>('#pdf-wizard-body')!;
	const stepText = dialog.querySelector<HTMLElement>('#pdf-wizard-step')!;
	const back = dialog.querySelector<HTMLButtonElement>('#btn-pdf-wizard-back')!;
	const next = dialog.querySelector<HTMLButtonElement>('#btn-pdf-wizard-next')!;
	let pattern: PdfPattern = { pages: [], layers: [] };
	let fileName = '';
	let step: Step = 'layers';
	let sizeLayers: string[] = [];
	let pieces: PdfPiece[] = [];
	// The PDF reader loads on demand, so the wizard gets it with the pattern.
	let io: PdfImport;

	const color = (layer: string) => {
		const i = sizeLayers.indexOf(layer);
		return i < 0 ? 'var(--text-secondary)' : sizeColor(i);
	};

	const renderLayers = () => {
		stepText.textContent = 'Step 1 of 2 · Which layers are sizes? Other layers are drawn on every size.';
		const count = (layer: string) =>
			pattern.pages.reduce((n, p) => n + p.paths.filter(x => x.layer === layer).length, 0);
		body.innerHTML = pattern.layers.length
			? `<fieldset><legend>Layers</legend>${pattern.layers
					.map(
						l => `<label><input type="checkbox" value="${escapeHtml(l)}" ${sizeLayers.includes(l) ? 'checked' : ''} />
							${escapeHtml(l)} <span class="print-help">${count(l)} paths</span></label>`
					)
					.join('')}</fieldset>`
			: '<p>This PDF has no layers, so every piece is drawn on every size.</p>';
		back.hidden = true;
		next.textContent = 'Next';
	};

	const thumbnail = (piece: PdfPiece) => {
		const pts = piece.outlines.flatMap(o => o.polygon);
		const xs = pts.map(p => p.x);
		const ys = pts.map(p => p.y);
		const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
		const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
		const pad = Math.max(w, h) * 0.03;
		const poly = (points: { x: number; y: number }[]) =>
			points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
		const outlines = piece.outlines
			.map(
				(o, j) =>
					`<polygon data-o="${j}" points="${poly(o.polygon)}" stroke="${color(o.layer)}" fill="none" vector-effect="non-scaling-stroke" />`
			)
			.join('');
		return `<svg class="pdf-piece-preview" viewBox="${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}" aria-hidden="true">${outlines}</svg>`;
	};

	const renderPieces = () => {
		stepText.textContent =
			'Step 2 of 2 · Check each piece: its name, and the size of each outline. Flagged pieces need a look.';
		const sizeOptions = (layer: string) =>
			[
				...sizeLayers.map(
					l => `<option value="${escapeHtml(l)}" ${l === layer ? 'selected' : ''}>${escapeHtml(l)}</option>`
				),
				`<option value="" ${sizeLayers.includes(layer) ? '' : 'selected'}>All sizes</option>`,
			].join('');
		body.innerHTML = pieces.length
			? pieces
					.map((p, i) => {
						const issue = pieceSizeIssue(p, sizeLayers);
						return `<section class="pdf-piece${issue ? ' flagged' : ''}" data-i="${i}">
							${thumbnail(p)}
							<div class="pdf-piece-fields">
								<input type="text" class="pdf-piece-name" aria-label="Piece name" value="${escapeHtml(p.name)}" />
								${issue ? `<p class="pdf-piece-issue">⚠ ${escapeHtml(issue)}</p>` : ''}
								<ul class="pdf-piece-outlines">${p.outlines
									.map(
										(o, j) => `<li data-o="${j}">
											<span class="pdf-swatch" style="background:${color(o.layer)}"></span>
											<select class="pdf-outline-size" aria-label="Outline ${j + 1} size">${sizeOptions(o.layer)}</select>
											<button type="button" class="btn-header pdf-outline-drop">Drop</button>
										</li>`
									)
									.join('')}</ul>
								${
									pieces.length > 1
										? `<label>Merge into <select class="pdf-piece-merge"><option value="">—</option>${pieces
												.map((q, k) => (k === i ? '' : `<option value="${k}">${escapeHtml(q.name)}</option>`))
												.join('')}</select></label>`
										: ''
								}
							</div>
						</section>`;
					})
					.join('')
			: '<p>No pattern pieces were found with these size layers.</p>';
		back.hidden = false;
		next.textContent = 'Import…';
		next.disabled = !pieces.length;
	};

	const render = () => {
		next.disabled = false;
		if (step === 'layers') renderLayers();
		else renderPieces();
	};

	const pieceOf = (el: Element) => Number((el.closest('[data-i]') as HTMLElement).dataset.i);
	const outlineOf = (el: Element) => Number((el.closest('[data-o]') as HTMLElement).dataset.o);
	body.addEventListener('input', e => {
		const t = e.target as HTMLElement;
		if (t.matches('.pdf-piece-name')) pieces[pieceOf(t)].name = (t as HTMLInputElement).value;
	});
	body.addEventListener('change', e => {
		const t = e.target as HTMLSelectElement;
		if (t.matches('.pdf-outline-size')) {
			const outline = pieces[pieceOf(t)].outlines[outlineOf(t)];
			outline.layer = t.value;
			outline.fromLayer = undefined;
		} else if (t.matches('.pdf-piece-merge') && t.value) {
			const from = pieceOf(t);
			mergePdfPieces(pieces[Number(t.value)], pieces[from]);
			pieces.splice(from, 1);
		} else return;
		renderPieces();
	});
	body.addEventListener('click', e => {
		const t = e.target as HTMLElement;
		if (!t.matches('.pdf-outline-drop')) return;
		const piece = pieces[pieceOf(t)];
		piece.outlines.splice(outlineOf(t), 1);
		if (!piece.outlines.length) pieces.splice(pieceOf(t), 1);
		renderPieces();
	});
	// Hovering an outline's row picks it out in the preview.
	body.addEventListener('pointerover', e => {
		const row = (e.target as HTMLElement).closest('.pdf-piece-outlines li');
		body.querySelectorAll('.pdf-piece-preview polygon.hover').forEach(el => el.classList.remove('hover'));
		if (row)
			row
				.closest('.pdf-piece')
				?.querySelector(`polygon[data-o="${outlineOf(row)}"]`)
				?.classList.add('hover');
	});

	form.addEventListener('submit', e => {
		e.preventDefault();
		if (step === 'layers') {
			sizeLayers = Array.from(body.querySelectorAll<HTMLInputElement>('input:checked'), i => i.value);
			pieces = io.findPatternPieces(pattern, sizeLayers);
			step = 'pieces';
			render();
			return;
		}
		for (const p of pieces) p.name = p.name.trim() || 'Piece';
		dialog.close();
		onDone(io.piecesToSketch(pieces, sizeLayers), fileName);
	});
	back.addEventListener('click', () => {
		// Going back re-finds the pieces from the layers, so step 2's edits are redone.
		step = 'layers';
		render();
	});
	dialog.querySelector('#btn-pdf-wizard-cancel')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: (from, name, reader) => {
			pattern = from;
			io = reader;
			fileName = name;
			sizeLayers = guessSizeLayers(from.layers);
			step = 'layers';
			render();
			dialog.showModal();
		},
	};
}
