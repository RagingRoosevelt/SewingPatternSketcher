type PdfImport = typeof import('../model/io/pdfImport');
type PdfPattern = import('../model/io/pdfImport').PdfPattern;
import { type ElementSizes, guessElementSizes, layerSizes, marksOnOutlines } from '../model/io/pdfElementSizes';
import {
	guessSizeLayers,
	likeElements,
	mergePdfPieces,
	NOTATION_TYPES,
	type NotationType,
	notationKey,
	notationTakes,
	pathPoints,
	type PdfPiece,
	pieceSizeIssue,
	type SheetElement,
	turnPoint,
} from '../model/io/pdfPattern';
import { formatLayouts, layoutOf, parseLayouts } from '../model/io/pdfTiles';
import type { PathSegment, VectorPath } from '../model/io/pdfVectors';
import type { SketchDocument } from '../model/sketch';
import { sizeColor } from '../model/sizes';
import { ICONS } from './icons';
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
	// Step 3 checks what the markings mean, or which sizes they are for (PCE-13).
	let checking: 'meaning' | 'sizes' = 'meaning';
	// Each marking's and text's sizes as guessed on coming to step 3, and as the user set them.
	let guessedSizes: ElementSizes = new Map();
	const sizeEdits: ElementSizes = new Map();
	// The elements picked to set their sizes, and whether only notches and darts are shown.
	const picked = new Set<SheetElement>();
	let notchesOnly = true;
	// A click that ends a drag round elements does not also clear what it picked.
	let justDragged = false;
	const onOutlines = new Map<PdfPiece, Set<VectorPath>>();

	const color = (layer: string) => {
		const i = sizeLayers.indexOf(layer);
		return i < 0 ? 'var(--text-secondary)' : sizeColor(i);
	};

	// Step 1's page, and the layers hidden to inspect the others.
	let shownPage = 0;
	const hiddenLayers = new Set<string>();

	/** Page numbers as the user reads them: from 1, runs written 3–7. */
	const pageList = (pages: number[]) => {
		const sorted = [...pages].sort((a, b) => a - b);
		const runs: string[] = [];
		for (let i = 0; i < sorted.length; ) {
			let j = i;
			while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
			runs.push(
				j - i >= 2
					? `${sorted[i] + 1}–${sorted[j] + 1}`
					: sorted
							.slice(i, j + 1)
							.map(p => p + 1)
							.join(', ')
			);
			i = j + 1;
		}
		return runs.join(', ');
	};
	const pagesNamed = (pages: number[]) => `${pages.length === 1 ? 'Page' : 'Pages'} ${pageList(pages)}`;

	type PatternFile = NonNullable<PdfPattern['files']>[number];

	/** How much a file's pages put together overlap, from the steps between them; 0 where none are. */
	const overlapOf = (file: PatternFile) => {
		const steps = { x: [] as number[], y: [] as number[] };
		for (const s of file.sheets)
			for (const [k, i] of s.pages.entries())
				for (const n of s.pages.keys()) {
					const [dx, dy] = [s.at[n].x - s.at[k].x, s.at[n].y - s.at[k].y];
					const [w, h] = [file.pages[i].widthMm, file.pages[i].heightMm];
					if (Math.abs(dy) < h / 3 && dx > w / 2 && dx < w * 1.1) steps.x.push(w - dx);
					if (Math.abs(dx) < w / 3 && dy > h / 2 && dy < h * 1.1) steps.y.push(h - dy);
				}
		const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);
		return { overlapX: Math.max(0, median(steps.x)), overlapY: Math.max(0, median(steps.y)) };
	};

	/**
	 * How each file's pages are put together into sheets (PCE-13), and the assembly map the user
	 * can write to say how they fit where the importer could not tell.
	 */
	const pagesPanel = () =>
		(pattern.files ?? [])
			.map((file, f) => {
				if (file.pages.length < 2) return '';
				const joined = file.sheets.filter(s => s.pages.length > 1);
				const told = file.layouts ? ' as you arranged them' : '';
				const summary = joined.length
					? joined.map(s => `${pagesNamed(s.pages)} are put together${told}.`).join(' ')
					: 'No two pages share a piece, so each is read on its own.';
				const one = file.loose.length === 1;
				const loose = file.loose.length
					? `<p class="pdf-piece-issue">⚠ ${pagesNamed(file.loose)} ${one ? 'carries' : 'carry'} on past ${one ? 'its' : 'their'} edges onto pages not put with ${one ? 'it' : 'them'}, so pieces there may be cut off. Say how the pages fit, as the pattern's assembly map shows them.</p>`
					: '';
				const map = formatLayouts(
					file.layouts ? file.layouts.map(l => l.rows) : joined.map(s => layoutOf(file.pages, s))
				);
				// The overlap as given, or as the pages put together show it.
				const overlap = file.layouts?.[0] ?? overlapOf(file);
				return `<section class="pdf-pages" data-f="${f}">
					<h3>${escapeHtml(file.name)} · ${file.pages.length} pages</h3>
					<p class="print-help">${summary}</p>
					${loose}
					<details ${file.loose.length || file.layouts ? 'open' : ''}>
						<summary>Arrange pages</summary>
						<p class="print-help">A row of page numbers per line, left to right, - for an empty spot; a blank line starts another sheet. Pages are moved to line up with what they share, so the overlap need only be rough. Pages left out are put together by themselves.</p>
						<textarea class="pdf-pages-map" rows="6" spellcheck="false" aria-label="Page layout" placeholder="1 2 3&#10;4 5 6">${escapeHtml(map)}</textarea>
						<div class="pdf-pages-overlap">Overlap
							<label><input type="number" class="pdf-pages-ox" min="0" step="1" value="${Math.round(overlap.overlapX)}" aria-label="Overlap across" /> across</label>
							<label><input type="number" class="pdf-pages-oy" min="0" step="1" value="${Math.round(overlap.overlapY)}" aria-label="Overlap down" /> down, mm</label>
						</div>
						<div class="pdf-pages-actions">
							<button type="button" class="btn-header pdf-pages-apply">Put together</button>
							<button type="button" class="btn-header pdf-pages-auto" ${file.layouts ? '' : 'disabled'}>Automatic</button>
						</div>
					</details>
				</section>`;
			})
			.join('');

	/** A sheet's name in the page list: its file, and the pages it is made of. */
	const sheetName = (i: number) => {
		const pages = pattern.sheetPages?.[i];
		const which = pages
			? pages.length === 1
				? `page ${pages[0] + 1}`
				: `pages ${pageList(pages)}`
			: `${pattern.pageFiles.slice(0, i + 1).filter(f => f === pattern.pageFiles[i]).length}`;
		return `${pattern.pageFiles[i]} · ${which}`;
	};

	const renderLayers = () => {
		stepText.textContent =
			'Step 1 of 3 · Which layers are sizes? Other layers are drawn on every size. Untick Show to inspect a layer; scroll to zoom, middle-drag to pan.';
		const page = pattern.pages[shownPage];
		const count = (layer: string) => page.paths.filter(x => x.layer === layer).length;
		// A size read from the legend whose line style the sheet's other lines share has no lines of
		// its own: its outline is told apart in each piece.
		const paths = (l: string) =>
			pattern.sizeStyles?.has(l) && !count(l) ? 'plain line, found in each piece' : `${count(l)} paths`;
		const rows = pattern.layers
			.map(
				(l, i) => `<tr>
					<td><input type="checkbox" class="pdf-layer-show" data-l="${i}" aria-label="Show ${escapeHtml(l || 'no layer')}" ${hiddenLayers.has(l) ? '' : 'checked'} /></td>
					<td><input type="checkbox" class="pdf-layer-size" data-l="${i}" aria-label="${escapeHtml(l || 'No layer')} is a size" ${sizeLayers.includes(l) ? 'checked' : ''} /></td>
					<td><span class="pdf-swatch" style="background:${color(l)}"></span> ${l ? escapeHtml(l) : '<i>No layer</i>'} <span class="print-help">${paths(l)}</span></td>
				</tr>`
			)
			.join('');
		const legendNote = pattern.sizeStyles?.size
			? '<p class="print-help">This PDF tells its sizes apart by line style: they are listed as layers from its size legend.</p>'
			: '';
		// One group per layer, so Show toggles it without redrawing the page.
		const layerOf = (l: string) => pattern.layers.indexOf(l);
		const groups = new Map<number, string[]>();
		// What the pages draw to be taped together is drawn faintly: it is not part of the pattern.
		const guide = (on: boolean) => (on ? ' class="pdf-guide"' : '');
		const guides = page.guides ?? { paths: [], texts: [] };
		const isGuide = new Set<object>([...guides.paths, ...guides.texts]);
		for (const p of [...page.paths, ...guides.paths]) {
			const paint = `style="stroke:${p.stroke ? color(p.layer) : 'none'};fill:${p.fill ? color(p.layer) : 'none'}"`;
			const k = layerOf(p.layer);
			groups.set(k, [
				...(groups.get(k) ?? []),
				`<path d="${pathData(p.segments)}" ${paint}${guide(isGuide.has(p))} />`,
			]);
		}
		for (const t of [...page.texts, ...guides.texts]) {
			const k = layerOf(t.layer);
			const deg = (t.angle * 180) / Math.PI;
			groups.set(k, [
				...(groups.get(k) ?? []),
				`<text x="${t.x}" y="${t.y}" font-size="${t.size}" style="fill:${color(t.layer)}" transform="rotate(${deg} ${t.x} ${t.y})"${guide(isGuide.has(t))}>${escapeHtml(t.text)}</text>`,
			]);
		}
		const art = [...groups]
			.map(
				([k, parts]) =>
					`<g data-l="${k}" ${hiddenLayers.has(pattern.layers[k]) ? 'display="none"' : ''}>${parts.join('')}</g>`
			)
			.join('');
		// The pages a sheet is put together from, outlined and numbered.
		const tiles = (page.tiles ?? [])
			.map(t => {
				const size = Math.min(t.widthMm, t.heightMm) * 0.06;
				return `<rect x="${t.x}" y="${t.y}" width="${t.widthMm}" height="${t.heightMm}" class="pdf-tile" /><text x="${t.x + 4}" y="${t.y + 4 + size}" font-size="${size}" class="pdf-tile-number">${t.page + 1}</text>`;
			})
			.join('');
		const v = sheetView ?? { x: 0, y: 0, w: page.widthMm, h: page.heightMm };
		body.innerHTML = `<div class="pdf-notations">
			<div class="pdf-notation-types">
				${
					pattern.layers.some(l => l)
						? `${legendNote}<table class="pdf-layers"><thead><tr><th>Show</th><th>Size</th><th>Layer</th></tr></thead><tbody>${rows}</tbody></table>`
						: '<p>This PDF has no layers, so every piece is drawn on every size.</p>'
				}
				${pagesPanel()}
			</div>
			<div class="pdf-notation-sheet">
				${
					pattern.pages.length > 1
						? `<label>Page <select id="pdf-layer-page">${pattern.pages
								.map(
									(_, i) =>
										`<option value="${i}" ${i === shownPage ? 'selected' : ''}>${escapeHtml(sheetName(i))}</option>`
								)
								.join('')}</select></label>`
						: ''
				}
				<svg class="pdf-sheet pdf-page" viewBox="${v.x} ${v.y} ${v.w} ${v.h}">${art}${tiles}</svg>
			</div>
		</div>`;
		back.hidden = true;
		next.textContent = 'Next';
	};

	/** A piece's outlines' points turned as the user turned the piece, about its centre. */
	const turnedBy = (piece: PdfPiece) => {
		const pts = piece.outlines.flatMap(o => o.polygon);
		const xs = pts.map(p => p.x);
		const ys = pts.map(p => p.y);
		const center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
		return { center, turn: (p: { x: number; y: number }) => turnPoint(p, center, piece.turns ?? 0) };
	};
	/** The box round a piece's outlines as turned, with a little room round it. */
	const turnedBox = (piece: PdfPiece) => {
		const { turn } = turnedBy(piece);
		const pts = piece.outlines.flatMap(o => o.polygon.map(turn));
		const xs = pts.map(p => p.x);
		const ys = pts.map(p => p.y);
		const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
		const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
		const pad = Math.max(w, h) * 0.03;
		return { x: x0 - pad, y: y0 - pad, w: w + 2 * pad, h: h + 2 * pad };
	};

	const thumbnail = (piece: PdfPiece) => {
		const { turn } = turnedBy(piece);
		const box = turnedBox(piece);
		const poly = (points: { x: number; y: number }[]) =>
			points
				.map(turn)
				.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
				.join(' ');
		const outlines = piece.outlines
			.map(
				(o, j) =>
					`<polygon data-o="${j}" points="${poly(o.polygon)}" style="stroke:${color(o.layer)}" fill="none" vector-effect="non-scaling-stroke" />`
			)
			.join('');
		return `<svg class="pdf-piece-preview" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" aria-hidden="true">${outlines}</svg>`;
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
								<div class="pdf-piece-turn" role="group" aria-label="Turn the piece">
									<button type="button" class="btn-header" data-turn="-1" title="Turn 90° counterclockwise" aria-label="Turn 90° counterclockwise">${ICONS.rotate_ccw} 90°</button>
									<button type="button" class="btn-header" data-turn="1" title="Turn 90° clockwise" aria-label="Turn 90° clockwise">${ICONS.rotate_cw} 90°</button>
								</div>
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

	/** An element's sizes as guessed or set, else its layer's: an empty list is every size. */
	const sizesNow = (e: SheetElement) => sizeEdits.get(e) ?? guessedSizes.get(e) ?? layerSizes(e, sizeLayers);
	/** Notches and darts: marks meeting the piece's outlines, and what the user called notches. */
	const notchOrDart = (piece: PdfPiece, e: SheetElement) => {
		if ('text' in e) return false;
		if (!onOutlines.has(piece)) onOutlines.set(piece, marksOnOutlines(piece));
		return notations.get(e) === 'notch' || onOutlines.get(piece)!.has(e);
	};
	/** Whether step 3 shows the element: in Sizes, maybe only notches and darts. */
	const shownIn = (piece: PdfPiece, e: SheetElement) => checking === 'meaning' || !notchesOnly || notchOrDart(piece, e);
	const sizesTitle = (sizes: string[]) =>
		sizes.length
			? `${sizes.length === 1 ? 'Size' : 'Sizes'} ${sizes.map(l => l.replace(/^size\s*/i, '')).join(', ')}`
			: 'All sizes';

	/** Step 3's notation types: press one, then pick an example of it on the sheet. */
	const typesPanel = () => {
		const counts = new Map<NotationType, number>();
		for (const t of notations.values()) counts.set(t, (counts.get(t) ?? 0) + 1);
		return `${(Object.keys(NOTATION_TYPES) as NotationType[])
			.map(
				t => `<button type="button" class="pdf-notation-type" data-notation="${t}" style="--c:${NOTATION_COLORS[t]}" aria-pressed="${t === activeType}">
					${NOTATION_TYPES[t].label}<span class="pdf-notation-count">${counts.get(t) ?? ''}</span></button>`
			)
			.join('')}
			<button type="button" class="btn-header" id="btn-pdf-notation-clear">Clear ${NOTATION_TYPES[activeType].label.toLowerCase()}</button>`;
	};

	/**
	 * Step 3's sizes: the picked elements' sizes, set as the inspector's size checkboxes set them
	 * (SIZ-2): with "All sizes" checked, checking a size puts them on that one alone. Each size
	 * counts the elements shown on it.
	 */
	const sizesPanel = (piece: PdfPiece) => {
		const shown = elementsOf(piece).filter(e => shownIn(piece, e));
		const list = [...picked];
		const memberships = list.map(sizesNow);
		const all = list.length > 0 && memberships.every(m => !m.length);
		const checked = (l: string) => !all && list.length > 0 && memberships.every(m => m.includes(l));
		const count = (l: string) => shown.filter(e => sizesNow(e).includes(l)).length || '';
		const off = list.length ? '' : 'disabled';
		const filter = (only: boolean, label: string) =>
			`<button type="button" class="seg-btn ${notchesOnly === only ? 'active' : ''}" data-notches-only="${only}" aria-pressed="${notchesOnly === only}">${label}</button>`;
		return `<div class="pattern-segmented-control pdf-sizes-filter" role="group" aria-label="Show">
				${filter(true, 'Notches and darts')}${filter(false, 'Everything')}
			</div>
			<p class="print-help">${list.length ? `${list.length} picked.` : 'Click a marking to pick it; Shift-click, or drag round several, for more.'}</p>
			<div class="size-membership pdf-sizes">
				<label class="size-membership-all"><input type="checkbox" data-layer-all ${all ? 'checked' : ''} ${off} /> All sizes <span class="pdf-notation-count">${shown.filter(e => !sizesNow(e).length).length || ''}</span></label>
				<div class="size-membership-list">
					${sizeLayers
						.map(
							(l, i) =>
								`<label style="--size-color: ${sizeColor(i)}" data-size-row="${i}"><input type="checkbox" data-size-layer="${i}" ${checked(l) ? 'checked' : ''} ${off} /> ${escapeHtml(l)} <span class="pdf-notation-count">${count(l)}</span></label>`
						)
						.join('')}
				</div>
			</div>
			<div class="pdf-sizes-actions">
				<button type="button" class="btn-header" id="btn-pdf-pick-like" ${off}>Pick all like these</button>
				<button type="button" class="btn-header" id="btn-pdf-pick-guess" ${list.some(e => sizeEdits.has(e)) ? '' : 'disabled'}>Back to the guess</button>
				<button type="button" class="btn-header" id="btn-pdf-pick-clear" ${off}>Clear</button>
			</div>`;
	};

	const renderNotations = () => {
		const bySize = checking === 'sizes';
		stepText.textContent = bySize
			? 'Step 3 of 3 · Which sizes is each marking for? Markings are colored by size, black on every size, dashed on a few. Pick markings and tick their sizes. Hover a size to see it alone. Scroll to zoom, middle-drag to pan.'
			: 'Step 3 of 3 · What do the markings mean? Choose a type and click one example: everything like it is selected. Click others to add or remove them. Scroll to zoom, middle-drag to pan. Unclassified markings come in as lines.';
		shownPiece = Math.min(shownPiece, pieces.length - 1);
		const piece = pieces[shownPiece];
		const check = (mode: typeof checking, label: string) =>
			`<button type="button" class="seg-btn ${checking === mode ? 'active' : ''}" data-check="${mode}" aria-pressed="${checking === mode}">${label}</button>`;
		const modes =
			sizeLayers.length > 1
				? `<div class="pattern-segmented-control pdf-check" role="group" aria-label="Check">${check('meaning', 'Meaning')}${check('sizes', 'Sizes')}</div>`
				: '';
		// The piece as the user turned it in step 2; picking goes by element, so turning the drawing is enough.
		const { center } = turnedBy(piece);
		const box = turnedBox(piece);
		const turned = `rotate(${90 * (piece.turns ?? 0)} ${center.x} ${center.y})`;
		const sizeIndex = (sizes: string[]) => sizes.map(l => sizeLayers.indexOf(l)).join(' ');
		const outlines = piece.outlines
			.map(o => {
				const sized = bySize && sizeLayers.includes(o.layer);
				return `<polygon points="${o.polygon.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" class="pdf-sheet-outline${sized ? ' sized' : ''}" ${sized ? `style="--c:${color(o.layer)}" data-size="${sizeLayers.indexOf(o.layer)}"` : ''} vector-effect="non-scaling-stroke" />`;
			})
			.join('');
		const elements = elementsOf(piece)
			.map((el, i) => {
				if (!shownIn(piece, el)) return '';
				const type = notations.get(el);
				let attrs: string;
				let title = type ? NOTATION_TYPES[type].label : 'Unclassified';
				if (bySize) {
					const sizes = sizesNow(el);
					const cls = [sizes.length ? 'sized' : '', sizes.length > 1 ? 'multi' : '', picked.has(el) ? 'picked' : '']
						.filter(Boolean)
						.join(' ');
					attrs = `class="${cls}" data-sizes="${sizeIndex(sizes)}"${sizes.length ? ` style="--c:${color(sizes[0])}"` : ''}`;
					title = `${sizesTitle(sizes)} · ${title}`;
				} else
					attrs = type
						? `class="classified${type === activeType ? ' active' : ''}" style="--c:${NOTATION_COLORS[type]}"`
						: 'class=""';
				if ('text' in el) {
					// Each piece of the block where the PDF draws it.
					const runs = (el.runs ?? [el])
						.map(
							r =>
								`<text x="${r.x}" y="${r.y}" font-size="${r.size}" transform="rotate(${(r.angle * 180) / Math.PI} ${r.x} ${r.y})">${escapeHtml(r.text)}</text>`
						)
						.join('');
					return `<g data-e="${i}" ${attrs}><title>${escapeHtml(title)}</title>${runs}</g>`;
				}
				const d = pathData(el.segments);
				return `<g data-e="${i}" ${attrs}><title>${escapeHtml(title)}</title><path class="pdf-sheet-hit" d="${d}" vector-effect="non-scaling-stroke" /><path d="${d}" vector-effect="non-scaling-stroke" /></g>`;
			})
			.join('');
		body.innerHTML = `<div class="pdf-notations">
			<div class="pdf-notation-types" role="group" aria-label="${bySize ? 'Sizes' : 'Notation type'}">${modes}${bySize ? sizesPanel(piece) : typesPanel()}</div>
			<div class="pdf-notation-sheet">
				<label>Piece <select id="pdf-notation-piece">${pieces
					.map((p, i) => `<option value="${i}" ${i === shownPiece ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
					.join('')}</select></label>
				<svg class="pdf-sheet${bySize ? ' by-size' : ''}" viewBox="${sheetView ? `${sheetView.x} ${sheetView.y} ${sheetView.w} ${sheetView.h}` : `${box.x} ${box.y} ${box.w} ${box.h}`}"><g transform="${turned}">${outlines}${elements}</g><rect class="pdf-pick-band" display="none" /></svg>
			</div>
		</div>`;
		back.hidden = false;
		next.textContent = 'Import…';
	};

	/** Sets the picked elements' sizes; none puts them on every size. */
	const setPickedSizes = (sizes: (e: SheetElement) => string[]) => {
		for (const e of picked) sizeEdits.set(e, sizes(e));
	};

	/** The corners round an element where the sheet shows it, as its piece is turned. */
	const extentOf = (piece: PdfPiece, el: SheetElement) => {
		const { turn } = turnedBy(piece);
		const pts =
			'text' in el
				? (el.runs ?? [el]).flatMap(r => {
						// Along the baseline, and up from it by the letters' height (the sheet's y is down).
						const [c, s] = [Math.cos(r.angle), Math.sin(r.angle)];
						const end = { x: r.x + r.width * c, y: r.y + r.width * s };
						const up = { x: r.size * s, y: -r.size * c };
						return [r, end, { x: end.x + up.x, y: end.y + up.y }, { x: r.x + up.x, y: r.y + up.y }];
					})
				: pathPoints(el);
		return pts.map(turn);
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
			// The assembly map and overlaps take effect when the user puts the pages together.
			if (t.closest('.pdf-pages')) return;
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
				picked.clear();
			} else if (t.matches('[data-layer-all]')) {
				// Leaving "All sizes" starts each picked element on its guessed sizes, else the first size.
				const on = (t as unknown as HTMLInputElement).checked;
				setPickedSizes(e => {
					const guess = guessedSizes.get(e) ?? layerSizes(e, sizeLayers);
					return on ? [] : guess.length ? guess : sizeLayers.slice(0, 1);
				});
			} else if (t.matches('[data-size-layer]')) {
				// From "All sizes", the one just checked (the others show unchecked); else those checked.
				const chosen = Array.from(body.querySelectorAll<HTMLInputElement>('[data-size-layer]'))
					.filter(input => input.checked)
					.map(input => sizeLayers[Number(input.dataset.sizeLayer)]);
				// All of them, or none, is every size.
				setPickedSizes(() => (chosen.length === sizeLayers.length ? [] : chosen));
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
		if (step === 'layers' && t.closest('.pdf-pages-apply, .pdf-pages-auto')) {
			arrangePages(t.closest<HTMLElement>('.pdf-pages')!, t.matches('.pdf-pages-apply'));
			return;
		}
		if (step === 'notations' && checking === 'sizes' && !t.closest('[data-check]')) {
			const piece = pieces[shownPiece];
			const hit = t.closest('[data-e]') as HTMLElement | SVGElement | null;
			const filter = t.closest<HTMLElement>('[data-notches-only]');
			if (filter) {
				notchesOnly = filter.dataset.notchesOnly === 'true';
				for (const e of picked) if (!shownIn(piece, e)) picked.delete(e);
			} else if (t.id === 'btn-pdf-pick-like') {
				const keys = new Set([...picked].map(e => notationKey(e, sizeLayers)));
				for (const e of elementsOf(piece)) if (shownIn(piece, e) && keys.has(notationKey(e, sizeLayers))) picked.add(e);
			} else if (t.id === 'btn-pdf-pick-guess') for (const e of picked) sizeEdits.delete(e);
			else if (t.id === 'btn-pdf-pick-clear') picked.clear();
			else if (hit) {
				const el = elementsOf(piece)[Number(hit.dataset.e)];
				const event = e as MouseEvent;
				if (event.shiftKey || event.ctrlKey || event.metaKey) {
					if (picked.has(el)) picked.delete(el);
					else picked.add(el);
				} else {
					const only = picked.size === 1 && picked.has(el);
					picked.clear();
					if (!only) picked.add(el);
				}
			} else if (t.closest('.pdf-sheet') && !justDragged) picked.clear();
			else return;
			renderNotations();
			return;
		}
		if (step === 'notations') {
			const hit = t.closest('[data-e]') as HTMLElement | SVGElement | null;
			const typeButton = t.closest<HTMLElement>('[data-notation]');
			const checkButton = t.closest<HTMLElement>('[data-check]');
			if (checkButton) {
				checking = checkButton.dataset.check as typeof checking;
				picked.clear();
				renderNotations();
				return;
			}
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
		const turn = t.closest<HTMLElement>('[data-turn]');
		if (step === 'pieces' && turn) {
			const card = turn.closest<HTMLElement>('.pdf-piece')!;
			const turned = pieces[pieceOf(card)];
			turned.turns = ((((turned.turns ?? 0) + Number(turn.dataset.turn)) % 4) + 4) % 4;
			card.querySelector('.pdf-piece-preview')!.outerHTML = thumbnail(turned);
			return;
		}
		if (!t.matches('.pdf-outline-drop')) return;
		const piece = pieces[pieceOf(t)];
		piece.outlines.splice(outlineOf(t), 1);
		if (!piece.outlines.length) pieces.splice(pieceOf(t), 1);
		renderPieces();
	});
	// Enter in an overlap puts the pages together, rather than going on to the next step.
	body.addEventListener('keydown', e => {
		const t = e.target as HTMLElement;
		if (e.key !== 'Enter' || !t.matches('.pdf-pages-ox, .pdf-pages-oy')) return;
		e.preventDefault();
		arrangePages(t.closest<HTMLElement>('.pdf-pages')!, true);
	});

	/** Puts a file's pages together as its panel's map says, or by themselves; shows the sheet changed. */
	const arrangePages = (panel: HTMLElement, byMap: boolean) => {
		const f = Number(panel.dataset.f);
		const map = panel.querySelector<HTMLTextAreaElement>('.pdf-pages-map')!;
		const num = (cls: string) => Math.max(0, Number(panel.querySelector<HTMLInputElement>(cls)!.value) || 0);
		const layouts = byMap ? parseLayouts(map.value, num('.pdf-pages-ox'), num('.pdf-pages-oy')) : undefined;
		if (byMap && !layouts?.length) {
			map.focus();
			return;
		}
		pattern = io.rearrangePattern(pattern, f, layouts);
		const first = layouts?.[0].rows.flat().find(p => p !== null);
		const name = pattern.files?.[f].name;
		const shown = pattern.pageFiles.findIndex(
			(file, i) => file === name && (first == null || pattern.sheetPages?.[i].includes(first))
		);
		shownPage = Math.max(0, shown);
		sheetView = null;
		renderLayers();
	};

	// Hovering an outline's row picks it out in the preview.
	body.addEventListener('pointerover', e => {
		if (step === 'notations') {
			// Hovering a size in step 3's sizes shows that size alone: its outline and what is on it.
			const size = (e.target as HTMLElement).closest<HTMLElement>('[data-size-row]')?.dataset.sizeRow;
			body.querySelectorAll('.pdf-sheet [data-e], .pdf-sheet [data-size]').forEach(el => {
				const sizes = (el as SVGElement).dataset.sizes ?? (el as SVGElement).dataset.size ?? '';
				el.classList.toggle('dim', size !== undefined && sizes !== '' && !sizes.split(' ').includes(size));
			});
			return;
		}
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

	// In step 3's sizes, dragging round markings picks them (Shift adds them to those picked).
	body.addEventListener('pointerdown', e => {
		const svg = sheet();
		const target = e.target as Element;
		if (step !== 'notations' || checking !== 'sizes' || e.button !== 0 || !svg?.contains(target)) return;
		if (target.closest('[data-e]')) return;
		const band = svg.querySelector<SVGRectElement>('.pdf-pick-band')!;
		const toSheet = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!.inverse());
		const start = toSheet(e.clientX, e.clientY);
		let moved = false;
		const corners = (m: PointerEvent) => {
			const p = toSheet(m.clientX, m.clientY);
			return {
				x0: Math.min(start.x, p.x),
				y0: Math.min(start.y, p.y),
				x1: Math.max(start.x, p.x),
				y1: Math.max(start.y, p.y),
			};
		};
		const move = (m: PointerEvent) => {
			moved ||= Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 4;
			if (!moved) return;
			const b = corners(m);
			band.setAttribute('x', String(b.x0));
			band.setAttribute('y', String(b.y0));
			band.setAttribute('width', String(b.x1 - b.x0));
			band.setAttribute('height', String(b.y1 - b.y0));
			band.removeAttribute('display');
		};
		svg.setPointerCapture(e.pointerId);
		svg.addEventListener('pointermove', move);
		svg.addEventListener(
			'pointerup',
			u => {
				svg.removeEventListener('pointermove', move);
				if (!moved) return;
				// The click this drag ends in does not clear what it picks.
				justDragged = true;
				setTimeout(() => (justDragged = false));
				const b = corners(u);
				const piece = pieces[shownPiece];
				if (!u.shiftKey) picked.clear();
				for (const el of elementsOf(piece))
					if (
						shownIn(piece, el) &&
						extentOf(piece, el).every(p => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1)
					)
						picked.add(el);
				renderNotations();
			},
			{ once: true }
		);
	});

	form.addEventListener('submit', e => {
		e.preventDefault();
		if (step === 'layers') {
			sheetView = null;
			pieces = io.findPatternPieces(pattern, sizeLayers);
			notations.clear();
			sizeEdits.clear();
			picked.clear();
			onOutlines.clear();
			step = 'pieces';
			render();
			return;
		}
		if (step === 'pieces') {
			for (const p of pieces) p.name = p.name.trim() || 'Piece';
			// Guessed again, as step 2 may have changed an outline's size; the user's own choices stay.
			guessedSizes = guessElementSizes(pieces, sizeLayers);
			onOutlines.clear();
			step = 'notations';
			sheetView = null;
			render();
			return;
		}
		dialog.close();
		onDone(io.piecesToSketch(pieces, sizeLayers, notations, new Map([...guessedSizes, ...sizeEdits])), fileName);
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
