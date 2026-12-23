type PdfImport = typeof import('../model/io/pdfImport');
type PdfPattern = import('../model/io/pdfImport').PdfPattern;
import {
	guessSizeLayers,
	likeElements,
	mergePdfPieces,
	NOTATION_TYPES,
	type NotationType,
	notationTakes,
	type PdfPiece,
	pieceSizeIssue,
	type SheetElement,
} from '../model/io/pdfPattern';
import type { PathSegment } from '../model/io/pdfVectors';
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

type Step = 'layers' | 'pieces' | 'notations';

/** Each notation type's color, on its button and its elements in the sheet. */
const NOTATION_COLORS: Record<NotationType, string> = {
	piece_label: '#6d28d9',
	size_label: '#db2777',
	notes: '#0891b2',
	grainline: '#dc2626',
	place_on_fold: '#ea580c',
	notch: '#16a34a',
	button: '#ca8a04',
	buttonhole: '#92400e',
	lengthen: '#2563eb',
	fold: '#0d9488',
	stitch: '#c026d3',
	hardware: '#4d7c0f',
	placement: '#475569',
	scale_box: '#be123c',
	omit: '#9ca3af',
};

/**
 * The PDF import wizard (PCE-13): confirm which layers are sizes, check each piece's name and the
 * size of each of its outlines, then say what the sheet's markings and text mean. onDone gets the
 * pieces as a project, for the Import Pieces picker (PCE-9).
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
	let pattern: PdfPattern = { pages: [], pageFiles: [], layers: [] };
	let fileName = '';
	let step: Step = 'layers';
	let sizeLayers: string[] = [];
	let pieces: PdfPiece[] = [];
	// The PDF reader loads on demand, so the wizard gets it with the pattern.
	let io: PdfImport;
	const notations = new Map<SheetElement, NotationType>();
	let activeType: NotationType = 'piece_label';
	let shownPiece = 0;
	// The sheet's zoomed or panned viewBox; null fits the piece.
	let sheetView: { x: number; y: number; w: number; h: number } | null = null;

	const color = (layer: string) => {
		const i = sizeLayers.indexOf(layer);
		return i < 0 ? 'var(--text-secondary)' : sizeColor(i);
	};

	// Step 1's page, and the layers hidden to inspect the others.
	let shownPage = 0;
	const hiddenLayers = new Set<string>();

	const renderLayers = () => {
		stepText.textContent =
			'Step 1 of 3 · Which layers are sizes? Other layers are drawn on every size. Untick Show to inspect a layer; scroll to zoom, middle-drag to pan.';
		const page = pattern.pages[shownPage];
		const count = (layer: string) => page.paths.filter(x => x.layer === layer).length;
		const rows = pattern.layers
			.map(
				(l, i) => `<tr>
					<td><input type="checkbox" class="pdf-layer-show" data-l="${i}" aria-label="Show ${escapeHtml(l)}" ${hiddenLayers.has(l) ? '' : 'checked'} /></td>
					<td><input type="checkbox" class="pdf-layer-size" data-l="${i}" aria-label="${escapeHtml(l)} is a size" ${sizeLayers.includes(l) ? 'checked' : ''} /></td>
					<td><span class="pdf-swatch" style="background:${color(l)}"></span> ${escapeHtml(l)} <span class="print-help">${count(l)} paths</span></td>
				</tr>`
			)
			.join('');
		// One group per layer, so Show toggles it without redrawing the page.
		const layerOf = (l: string) => pattern.layers.indexOf(l);
		const groups = new Map<number, string[]>();
		for (const p of page.paths) {
			const paint = `style="stroke:${p.stroke ? color(p.layer) : 'none'};fill:${p.fill ? color(p.layer) : 'none'}"`;
			const k = layerOf(p.layer);
			groups.set(k, [...(groups.get(k) ?? []), `<path d="${pathData(p.segments)}" ${paint} />`]);
		}
		for (const t of page.texts) {
			const k = layerOf(t.layer);
			const deg = (t.angle * 180) / Math.PI;
			groups.set(k, [
				...(groups.get(k) ?? []),
				`<text x="${t.x}" y="${t.y}" font-size="${t.size}" style="fill:${color(t.layer)}" transform="rotate(${deg} ${t.x} ${t.y})">${escapeHtml(t.text)}</text>`,
			]);
		}
		const art = [...groups]
			.map(
				([k, parts]) =>
					`<g data-l="${k}" ${hiddenLayers.has(pattern.layers[k]) ? 'display="none"' : ''}>${parts.join('')}</g>`
			)
			.join('');
		const v = sheetView ?? { x: 0, y: 0, w: page.widthMm, h: page.heightMm };
		body.innerHTML = `<div class="pdf-notations">
			<div class="pdf-notation-types">
				${
					pattern.layers.length
						? `<table class="pdf-layers"><thead><tr><th>Show</th><th>Size</th><th>Layer</th></tr></thead><tbody>${rows}</tbody></table>`
						: '<p>This PDF has no layers, so every piece is drawn on every size.</p>'
				}
			</div>
			<div class="pdf-notation-sheet">
				${
					pattern.pages.length > 1
						? `<label>Page <select id="pdf-layer-page">${pattern.pages
								.map(
									(_, i) =>
										`<option value="${i}" ${i === shownPage ? 'selected' : ''}>${escapeHtml(pattern.pageFiles[i])} · ${pattern.pageFiles.slice(0, i + 1).filter(f => f === pattern.pageFiles[i]).length}</option>`
								)
								.join('')}</select></label>`
						: ''
				}
				<svg class="pdf-sheet pdf-page" viewBox="${v.x} ${v.y} ${v.w} ${v.h}">${art}</svg>
			</div>
		</div>`;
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
					`<polygon data-o="${j}" points="${poly(o.polygon)}" style="stroke:${color(o.layer)}" fill="none" vector-effect="non-scaling-stroke" />`
			)
			.join('');
		return `<svg class="pdf-piece-preview" viewBox="${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}" aria-hidden="true">${outlines}</svg>`;
	};

	const renderPieces = () => {
		stepText.textContent =
			'Step 2 of 3 · Check each piece: its name, and the size of each outline. Flagged pieces need a look.';
		const sizeOptions = (layer: string) =>
			[
				`<option value="" ${sizeLayers.includes(layer) ? '' : 'selected'}>All sizes</option>`,
				...sizeLayers.map(
					l => `<option value="${escapeHtml(l)}" ${l === layer ? 'selected' : ''}>${escapeHtml(l)}</option>`
				),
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
		next.textContent = 'Next';
		next.disabled = !pieces.length;
	};

	const pathData = (segments: PathSegment[]) =>
		segments
			.map(s =>
				s.kind === 'Z'
					? 'Z'
					: s.kind === 'C'
						? `C${s.x1.toFixed(2)} ${s.y1.toFixed(2)} ${s.x2.toFixed(2)} ${s.y2.toFixed(2)} ${s.x.toFixed(2)} ${s.y.toFixed(2)}`
						: `${s.kind}${s.x.toFixed(2)} ${s.y.toFixed(2)}`
			)
			.join('');
	const elementsOf = (piece: PdfPiece): SheetElement[] => [...piece.markings, ...piece.texts];

	const renderNotations = () => {
		stepText.textContent =
			'Step 3 of 3 · What do the markings mean? Choose a type and click one example: everything like it is selected. Click others to add or remove them. Scroll to zoom, middle-drag to pan. Unclassified markings come in as lines.';
		shownPiece = Math.min(shownPiece, pieces.length - 1);
		const piece = pieces[shownPiece];
		const counts = new Map<NotationType, number>();
		for (const t of notations.values()) counts.set(t, (counts.get(t) ?? 0) + 1);
		const types = (Object.keys(NOTATION_TYPES) as NotationType[])
			.map(
				t => `<button type="button" class="pdf-notation-type" data-notation="${t}" style="--c:${NOTATION_COLORS[t]}" aria-pressed="${t === activeType}">
					${NOTATION_TYPES[t].label}<span class="pdf-notation-count">${counts.get(t) ?? ''}</span></button>`
			)
			.join('');
		const pts = piece.outlines.flatMap(o => o.polygon);
		const xs = pts.map(p => p.x);
		const ys = pts.map(p => p.y);
		const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
		const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
		const pad = Math.max(w, h) * 0.03;
		const outlines = piece.outlines
			.map(
				o =>
					`<polygon points="${o.polygon.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" class="pdf-sheet-outline" vector-effect="non-scaling-stroke" />`
			)
			.join('');
		const elements = elementsOf(piece)
			.map((el, i) => {
				const type = notations.get(el);
				const cls = type
					? `classified${type === activeType ? ' active' : ''}" style="--c:${NOTATION_COLORS[type]}`
					: '';
				const title = `<title>${type ? NOTATION_TYPES[type].label : 'Unclassified'}</title>`;
				if ('text' in el) {
					// Each piece of the block where the PDF draws it.
					const runs = (el.runs ?? [el])
						.map(
							r =>
								`<text x="${r.x}" y="${r.y}" font-size="${r.size}" transform="rotate(${(r.angle * 180) / Math.PI} ${r.x} ${r.y})">${escapeHtml(r.text)}</text>`
						)
						.join('');
					return `<g data-e="${i}" class="${cls}">${title}${runs}</g>`;
				}
				const d = pathData(el.segments);
				return `<g data-e="${i}" class="${cls}">${title}<path class="pdf-sheet-hit" d="${d}" vector-effect="non-scaling-stroke" /><path d="${d}" vector-effect="non-scaling-stroke" /></g>`;
			})
			.join('');
		body.innerHTML = `<div class="pdf-notations">
			<div class="pdf-notation-types" role="group" aria-label="Notation type">${types}
				<button type="button" class="btn-header" id="btn-pdf-notation-clear">Clear ${NOTATION_TYPES[activeType].label.toLowerCase()}</button>
			</div>
			<div class="pdf-notation-sheet">
				<label>Piece <select id="pdf-notation-piece">${pieces
					.map((p, i) => `<option value="${i}" ${i === shownPiece ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
					.join('')}</select></label>
				<svg class="pdf-sheet" viewBox="${sheetView ? `${sheetView.x} ${sheetView.y} ${sheetView.w} ${sheetView.h}` : `${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}`}">${outlines}${elements}</svg>
			</div>
		</div>`;
		back.hidden = false;
		next.textContent = 'Import…';
	};

	const render = () => {
		next.disabled = false;
		if (step === 'layers') renderLayers();
		else if (step === 'pieces') renderPieces();
		else renderNotations();
	};

	const pieceOf = (el: Element) => Number((el.closest('[data-i]') as HTMLElement).dataset.i);
	const outlineOf = (el: Element) => Number((el.closest('[data-o]') as HTMLElement).dataset.o);
	body.addEventListener('input', e => {
		const t = e.target as HTMLElement;
		if (t.matches('.pdf-piece-name')) pieces[pieceOf(t)].name = (t as HTMLInputElement).value;
	});
	body.addEventListener('change', e => {
		const t = e.target as HTMLSelectElement;
		if (step === 'layers') {
			const layer = pattern.layers[Number(t.dataset.l)];
			if (t.matches('.pdf-layer-show')) {
				if ((t as unknown as HTMLInputElement).checked) hiddenLayers.delete(layer);
				else hiddenLayers.add(layer);
				body
					.querySelector(`.pdf-page g[data-l="${t.dataset.l}"]`)
					?.setAttribute('display', hiddenLayers.has(layer) ? 'none' : 'inline');
				return;
			}
			if (t.matches('.pdf-layer-size')) {
				// Keep the layers' order, so sizes come out in the PDF's order.
				const on = (t as unknown as HTMLInputElement).checked;
				sizeLayers = pattern.layers.filter(l => (l === layer ? on : sizeLayers.includes(l)));
			} else if (t.id === 'pdf-layer-page') {
				shownPage = Number(t.value);
				sheetView = null;
			}
			renderLayers();
			return;
		}
		if (step === 'notations') {
			if (t.id === 'pdf-notation-piece') {
				shownPiece = Number(t.value);
				sheetView = null;
			}
			renderNotations();
			return;
		}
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
		const t = e.target as Element;
		if (step === 'notations') {
			const hit = t.closest('[data-e]') as HTMLElement | SVGElement | null;
			const typeButton = t.closest<HTMLElement>('[data-notation]');
			if (typeButton) activeType = typeButton.dataset.notation as NotationType;
			else if (t.id === 'btn-pdf-notation-clear') {
				for (const [el, type] of notations) if (type === activeType) notations.delete(el);
			} else if (hit) {
				const el = elementsOf(pieces[shownPiece])[Number(hit.dataset.e)];
				// Text is only ever text notations, and lines only line notations.
				if (!notationTakes(activeType, el)) return;
				if (notations.get(el) === activeType) notations.delete(el);
				else {
					// A type's first text, or first line, selects everything like it not yet classified.
					if (![...notations].some(([e, t]) => t === activeType && 'text' in e === 'text' in el))
						for (const like of likeElements(pieces, el, sizeLayers, activeType))
							if (!notations.has(like)) notations.set(like, activeType);
					notations.set(el, activeType);
				}
			} else return;
			renderNotations();
			return;
		}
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

	// Scroll zooms the sheet about the pointer; the middle button pans it.
	const sheet = () => body.querySelector<SVGSVGElement>('.pdf-sheet');
	const setView = (svg: SVGSVGElement, v: NonNullable<typeof sheetView>) => {
		sheetView = v;
		svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
	};
	body.addEventListener(
		'wheel',
		e => {
			const svg = sheet();
			if (!svg || !svg.contains(e.target as Node)) return;
			e.preventDefault();
			const vb = svg.viewBox.baseVal;
			const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
			const f = Math.exp(Math.sign(e.deltaY) * 0.15);
			setView(svg, { x: p.x - (p.x - vb.x) * f, y: p.y - (p.y - vb.y) * f, w: vb.width * f, h: vb.height * f });
		},
		{ passive: false }
	);
	body.addEventListener('pointerdown', e => {
		const svg = sheet();
		if (e.button !== 1 || !svg || !svg.contains(e.target as Node)) return;
		e.preventDefault();
		const vb = svg.viewBox.baseVal;
		const start = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
		const scale = svg.getScreenCTM()!.a;
		const [x, y] = [e.clientX, e.clientY];
		const move = (m: PointerEvent) =>
			setView(svg, { ...start, x: start.x - (m.clientX - x) / scale, y: start.y - (m.clientY - y) / scale });
		svg.setPointerCapture(e.pointerId);
		svg.addEventListener('pointermove', move);
		svg.addEventListener('pointerup', () => svg.removeEventListener('pointermove', move), { once: true });
	});

	form.addEventListener('submit', e => {
		e.preventDefault();
		if (step === 'layers') {
			sheetView = null;
			pieces = io.findPatternPieces(pattern, sizeLayers);
			notations.clear();
			step = 'pieces';
			render();
			return;
		}
		if (step === 'pieces') {
			for (const p of pieces) p.name = p.name.trim() || 'Piece';
			step = 'notations';
			sheetView = null;
			render();
			return;
		}
		dialog.close();
		onDone(io.piecesToSketch(pieces, sizeLayers, notations), fileName);
	});
	back.addEventListener('click', () => {
		// Going back to the layers re-finds the pieces, so later steps' choices are redone.
		step = step === 'notations' ? 'pieces' : 'layers';
		sheetView = null;
		render();
	});
	dialog.querySelector('#btn-pdf-wizard-cancel')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: (from, name, reader) => {
			pattern = from;
			io = reader;
			fileName = name;
			dialog.querySelector('#pdf-wizard-title')!.textContent = `Import pattern PDF: ${name}`;
			shownPage = 0;
			hiddenLayers.clear();
			sheetView = null;
			sizeLayers = guessSizeLayers(from.layers);
			step = 'layers';
			render();
			dialog.showModal();
		},
	};
}
