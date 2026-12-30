/**
 * The pattern info box on a print layout (PRJ-7): the project's own text, written in Markdown, and
 * a legend of parts the user turns on (the sizes' line styles, the page count, an overview map of
 * the pages). One layout of it, in points, is drawn by both the layout editor and the PDF, measured
 * with the PDF's own fonts, so it prints as the editor shows it.
 */
import { StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import { markdownRuns, parseMarkdownBlocks, type MarkdownRun } from '../markdown';
import { POINTS_PER_MM, type PageLayout } from './layout';

export const LEGEND_ITEMS = ['sizes', 'pages', 'map'] as const;
export type LegendItem = (typeof LEGEND_ITEMS)[number];

/** The project's pattern info: the same on every page size's layout. */
export interface PatternInfo {
	markdown: string;
	/** The legend's parts, in LEGEND_ITEMS order. */
	legend: LegendItem[];
}

/** Where one layout puts the box: on a page (row, column), mm from its printable corner; width, mm. */
export interface InfoBoxPlace {
	r: number;
	c: number;
	x: number;
	y: number;
	width: number;
}

export const INFO_BOX_WIDTH = 90;
const MIN_WIDTH = 30;

/** A size as the legend shows it: its name, color and dash pattern (mm). */
export interface SizeStyle {
	name: string;
	color: string;
	dash: number[];
}

export const showsInfo = (info?: PatternInfo): info is PatternInfo =>
	!!info && (info.markdown.trim() !== '' || info.legend.length > 0);

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates untrusted pattern info (a file); absent when it holds nothing. */
export function readPatternInfo(raw: unknown): PatternInfo | undefined {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
	if (!r) return undefined;
	const legend = Array.isArray(r.legend) ? LEGEND_ITEMS.filter(item => (r.legend as unknown[]).includes(item)) : [];
	const info = { markdown: typeof r.markdown === 'string' ? r.markdown : '', legend };
	return showsInfo(info) ? info : undefined;
}

/** Validates an untrusted box place; absent when malformed, so the box takes its default place. */
export function readInfoBoxPlace(raw: unknown): InfoBoxPlace | undefined {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
	if (!r || ![r.r, r.c, r.x, r.y, r.width].every(finite)) return undefined;
	const [row, col] = [r.r as number, r.c as number];
	if (row < 0 || col < 0 || !Number.isInteger(row) || !Number.isInteger(col)) return undefined;
	return { r: row, c: col, x: r.x as number, y: r.y as number, width: Math.max(MIN_WIDTH, r.width as number) };
}

/**
 * The box's place: on its own page, whichever, even one no piece is on or past the grid (that page
 * then prints, planLayoutPrint), or by default the first page; kept inside the page's printable
 * area, as wide as it can be there. heightMm is the box's laid-out height.
 */
export function infoBoxAt(
	place: InfoBoxPlace | undefined,
	L: PageLayout,
	pageNo: (r: number, c: number) => number,
	heightMm = 0
): InfoBoxPlace {
	const k = POINTS_PER_MM;
	let page = place ? { r: place.r, c: place.c } : undefined;
	for (let r = 0; r < L.rows && !page; r++) {
		for (let c = 0; c < L.cols && !page; c++) if (pageNo(r, c) === 1) page = { r, c };
	}
	page ??= { r: 0, c: 0 };
	const [cw, ch] = [L.cw / k, L.ch / k];
	const width = Math.min(cw, Math.max(MIN_WIDTH, place?.width ?? INFO_BOX_WIDTH));
	const clamp = (v: number, max: number) => Math.min(Math.max(0, max), Math.max(0, v));
	return {
		...page,
		x: clamp(place?.x ?? 4, cw - width),
		y: clamp(place?.y ?? 4, ch - heightMm),
		width,
	};
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The box's shapes as SVG, in points: the layout editor's map and the saved SVG draw it (PRJ-7). */
export function infoBoxMarkup(shapes: readonly InfoShape[]): string {
	const n = (v: number) => Number(v.toFixed(3));
	return shapes
		.map(s => {
			if (s.kind === 'rect') {
				const stroke = s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.width ?? 0.5}"` : '';
				return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}" fill="${s.fill ?? 'none'}"${stroke}/>`;
			}
			if (s.kind === 'line') {
				const dash = s.dash ? ` stroke-dasharray="${s.dash.map(n).join(' ')}"` : '';
				return `<line x1="${n(s.x1)}" y1="${n(s.y1)}" x2="${n(s.x2)}" y2="${n(s.y2)}" stroke="${s.color}" stroke-width="${s.width}"${dash}/>`;
			}
			const bold = s.font === 'bold' || s.font === 'boldItalic' ? ' font-weight="bold"' : '';
			const italic = s.font === 'italic' || s.font === 'boldItalic' ? ' font-style="italic"' : '';
			return `<text x="${n(s.x)}" y="${n(s.y)}" font-size="${n(s.size)}" font-family="Helvetica, Arial, sans-serif" fill="${INFO_INK}"${bold}${italic}>${escapeXml(s.text)}</text>`;
		})
		.join('');
}

/** The box laid out at its place's width, and its place kept on its page at that height. */
export function placeInfoBox(
	info: PatternInfo,
	place: InfoBoxPlace | undefined,
	legend: InfoLegendData
): { place: InfoBoxPlace; shapes: InfoShape[]; height: number } {
	const { width } = infoBoxAt(place, legend.L, legend.pageNo);
	const { shapes, height } = layoutInfoBox(info, width * POINTS_PER_MM, legend);
	return { place: infoBoxAt(place, legend.L, legend.pageNo, height / POINTS_PER_MM), shapes, height };
}

export type InfoFont = 'regular' | 'bold' | 'italic' | 'boldItalic';
export const INFO_FONTS: Record<InfoFont, StandardFonts> = {
	regular: StandardFonts.Helvetica,
	bold: StandardFonts.HelveticaBold,
	italic: StandardFonts.HelveticaOblique,
	boldItalic: StandardFonts.HelveticaBoldOblique,
};

/** One thing the box draws, in points from its top left, y down; a text's y is its baseline. */
export type InfoShape =
	| { kind: 'text'; x: number; y: number; text: string; size: number; font: InfoFont }
	| { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; color: string; dash?: number[] }
	| { kind: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; width?: number };

/** What the legend shows: the printed sizes, and the layout's pages and pieces (grid points). */
export interface InfoLegendData {
	sizes: SizeStyle[];
	L: PageLayout;
	pageNo: (r: number, c: number) => number;
	/** Each piece's box on the grid: minX, minY, maxX, maxY, points. */
	boxes: number[][];
	/** Each piece's name, as boxes: printed on its box in the overview map. */
	names?: readonly string[];
}

const PAD = 6;
const BODY = 9;
const HEADINGS = [14, 12, 10.5, 9.5];
const LEADING = 1.25;
const GAP = 4;
const INDENT = 10;
const MAP_MAX_HEIGHT = 160;
export const INFO_INK = '#0f172a';
const MAP_PAGE = '#64748b';
const MAP_PIECE = '#cbd5e1';

const embedders = new Map<InfoFont, StandardFontEmbedder>();
const embedder = (font: InfoFont) => {
	let e = embedders.get(font);
	if (!e) {
		e = StandardFontEmbedder.for(INFO_FONTS[font] as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
		embedders.set(font, e);
	}
	return e;
};

/** The text as the PDF's fonts can print it: a character they lack becomes "?". */
export function printableText(text: string, font: InfoFont = 'regular'): string {
	const { encoding } = embedder(font);
	return [...text].map(ch => (encoding.canEncodeUnicodeCodePoint(ch.codePointAt(0)!) ? ch : '?')).join('');
}

const widthOf = (text: string, font: InfoFont, size: number) => embedder(font).widthOfTextAtSize(text, size);
/** A line's baseline from its top: the text centered in its leading. */
const baseline = (top: number, size: number) => top + size * LEADING - (size * LEADING - size) / 2 - size * 0.2;
const fontOf = (run: { bold: boolean; italic: boolean }): InfoFont =>
	run.bold ? (run.italic ? 'boldItalic' : 'bold') : run.italic ? 'italic' : 'regular';

/** The box's shapes and height, in points, for a box widthPt wide. */
export function layoutInfoBox(
	info: PatternInfo,
	widthPt: number,
	legend: InfoLegendData
): { shapes: InfoShape[]; height: number } {
	const shapes: InfoShape[] = [];
	const inner = widthPt - 2 * PAD;
	let y = PAD;
	let first = true;
	const gap = () => {
		if (!first) y += GAP;
		first = false;
	};
	/** Runs set in lines from x, wrapped at the box's inner edge. */
	const paragraph = (runs: MarkdownRun[], size: number, x: number, forceBold = false) => {
		const words = runs.flatMap(run => {
			const font = fontOf({ bold: run.bold || forceBold, italic: run.italic });
			return printableText(run.text, font)
				.split(/(\s+)/)
				.filter(Boolean)
				.map(text => ({ text, font }));
		});
		const lineHeight = size * LEADING;
		let line: Array<{ text: string; font: InfoFont }> = [];
		let width = 0;
		const flush = () => {
			while (line.length && !line.at(-1)!.text.trim()) line.pop();
			if (!line.length) return;
			y += lineHeight;
			let cx = x;
			for (const w of line) {
				if (w.text.trim())
					shapes.push({ kind: 'text', x: cx, y: baseline(y - lineHeight, size), text: w.text, size, font: w.font });
				cx += widthOf(w.text, w.font, size);
			}
			line = [];
			width = 0;
		};
		for (const word of words) {
			const space = !word.text.trim();
			if (space && !line.length) continue;
			const w = widthOf(word.text, word.font, size);
			if (!space && line.length && width + w > inner - (x - PAD)) flush();
			if (space && !line.length) continue;
			line.push(word);
			width += w;
		}
		flush();
	};

	for (const block of parseMarkdownBlocks(info.markdown)) {
		gap();
		if (block.kind === 'h') {
			paragraph(markdownRuns(block.text), HEADINGS[Math.min(block.level, 4) - 1], PAD, true);
		} else if (block.kind === 'p') {
			paragraph(markdownRuns(block.text), BODY, PAD);
		} else {
			for (const item of block.items) {
				const top = y;
				paragraph(markdownRuns(item.text), BODY, PAD + INDENT);
				shapes.push({ kind: 'text', x: PAD + 2, y: baseline(top, BODY), text: '•', size: BODY, font: 'regular' });
				for (const sub of item.subs) {
					const subTop = y;
					paragraph(markdownRuns(sub), BODY, PAD + 2 * INDENT);
					shapes.push({
						kind: 'text',
						x: PAD + INDENT + 2,
						y: baseline(subTop, BODY),
						text: '–',
						size: BODY,
						font: 'regular',
					});
				}
			}
		}
	}

	const { L, pageNo } = legend;
	const k = POINTS_PER_MM;
	if (info.legend.includes('sizes') && legend.sizes.length) {
		gap();
		paragraph([{ text: 'Sizes', bold: true, italic: false }], BODY, PAD);
		for (const size of legend.sizes) {
			const top = y;
			paragraph([{ text: size.name, bold: false, italic: false }], BODY, PAD + 34);
			const mid = top + (BODY * LEADING) / 2;
			shapes.push({
				kind: 'line',
				x1: PAD,
				y1: mid,
				x2: PAD + 28,
				y2: mid,
				width: 1,
				color: size.color,
				...(size.dash.length ? { dash: size.dash.map(d => d * k) } : {}),
			});
		}
	}
	let count = 0;
	for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++) if (pageNo(r, c)) count++;
	if (info.legend.includes('pages')) {
		gap();
		const across = count > 1 ? ` · ${L.cols} across × ${L.rows} down` : '';
		paragraph([{ text: `${count} ${count === 1 ? 'page' : 'pages'}${across}`, bold: false, italic: false }], BODY, PAD);
	}
	if (info.legend.includes('map')) {
		gap();
		const [gw, gh] = [(L.cols - 1) * L.step[0] + L.cw, (L.rows - 1) * L.step[1] + L.ch];
		const s = Math.min(inner / gw, MAP_MAX_HEIGHT / gh);
		const [ox, oy] = [PAD + (inner - gw * s) / 2, y];
		for (const [i, b] of legend.boxes.entries()) {
			// An unnamed box is the info box itself, not a piece.
			if (legend.names && !legend.names[i]) continue;
			shapes.push({
				kind: 'rect',
				x: ox + b[0] * s,
				y: oy + b[1] * s,
				w: (b[2] - b[0]) * s,
				h: (b[3] - b[1]) * s,
				fill: MAP_PIECE,
			});
		}
		for (let r = 0; r < L.rows; r++) {
			for (let c = 0; c < L.cols; c++) {
				const n = pageNo(r, c);
				if (!n) continue;
				const [x, top, w, h] = [ox + c * L.step[0] * s, oy + r * L.step[1] * s, L.cw * s, L.ch * s];
				shapes.push({ kind: 'rect', x, y: top, w, h, stroke: MAP_PAGE, width: 0.5 });
				// In the page's corner, leaving the middle to the pieces' names.
				const size = Math.min(6, w * 0.3, h * 0.3);
				shapes.push({ kind: 'text', x: x + 1.5, y: top + 1 + size * 0.8, text: String(n), size, font: 'regular' });
			}
		}
		// Each piece's name on its box, as large as fits it (up to the body size), never below 3 pt.
		legend.boxes.forEach((b, i) => {
			const name = legend.names?.[i] && printableText(legend.names[i], 'bold');
			if (!name) return;
			const [w, h] = [(b[2] - b[0]) * s, (b[3] - b[1]) * s];
			const size = Math.max(3, Math.min(BODY - 2, h * 0.5, (w - 2) / widthOf(name, 'bold', 1)));
			shapes.push({
				kind: 'text',
				x: ox + ((b[0] + b[2]) / 2) * s - widthOf(name, 'bold', size) / 2,
				y: oy + ((b[1] + b[3]) / 2) * s + size * 0.35,
				text: name,
				size,
				font: 'bold',
			});
		});
		y += gh * s;
	}
	const height = y + PAD;
	// The box itself, white under everything it holds.
	shapes.unshift({ kind: 'rect', x: 0, y: 0, w: widthPt, h: height, fill: '#ffffff', stroke: INFO_INK, width: 0.75 });
	return { shapes, height };
}
