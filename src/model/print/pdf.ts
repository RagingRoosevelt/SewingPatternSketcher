import {
	PDFDocument,
	type PDFFont,
	type PDFPage,
	StandardFonts,
	clip,
	concatTransformationMatrix,
	degrees,
	endPath,
	popGraphicsState,
	pushGraphicsState,
	rectangle,
	rgb,
} from 'pdf-lib';
import {
	POINTS_PER_MM,
	assemblyHelp,
	keyPath,
	keyPoints,
	layoutPages,
	type JoinSide,
	KEY_RADIUS,
	scaleBoxAt,
	scaleBoxSide,
	type PageLayout,
	type PrintSettings,
} from './layout';
import { normalizePath } from '../customSymbols';
import type { DrawingLineType } from '../lineTypes';
import {
	INFO_FONTS,
	INFO_INK,
	placeInfoBox,
	showsInfo,
	type InfoFont,
	type InfoShape,
	type PatternInfo,
	type SizeStyle,
} from './infoBox';

/** An SVG transform matrix [a, b, c, d, e, f]. */
export type Matrix = [number, number, number, number, number, number];

/** A shape of the exported SVG, in its coordinates (millimeters, y down). */
export type Drawable = (
	| { kind: 'stroke'; d: string; width: number; dash?: number[] }
	| { kind: 'fill'; d: string; opacity?: number }
	| { kind: 'text'; text: string; x: number; y: number; size: number; font?: PrintFont }
) & {
	/** Transform of its enclosing groups, such as a piece's placement; absent for none. */
	matrix?: Matrix;
	/** Ink as #rrggbb, such as a size's color (SIZ-5); absent for the default ink. */
	color?: string;
	/** What it draws when that is not the piece itself (PRT-1); absent for the piece. */
	part?: DrawablePart;
};

/**
 * A dimension (by its constraint's id; '' for one without) or construction geometry: drawn with its
 * piece but not part of its layout box (PRJ-5). piece is the layout element it was placed with.
 */
export type DrawablePart = { kind: 'dimension'; id: string; piece?: string } | { kind: 'construction'; piece?: string };

const hexColor = (hex: string) =>
	rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

/** The pattern info box's shapes (PRJ-7), its top left at (left, top) in page points (y up). */
function drawInfoBox(
	page: PDFPage,
	shapes: readonly InfoShape[],
	left: number,
	top: number,
	fonts: Map<InfoFont, PDFFont>
) {
	for (const s of shapes) {
		if (s.kind === 'rect') {
			page.drawRectangle({
				x: left + s.x,
				y: top - s.y - s.h,
				width: s.w,
				height: s.h,
				...(s.fill ? { color: hexColor(s.fill) } : {}),
				...(s.stroke ? { borderColor: hexColor(s.stroke), borderWidth: s.width ?? 0.5 } : {}),
			});
		} else if (s.kind === 'line') {
			page.drawLine({
				start: { x: left + s.x1, y: top - s.y1 },
				end: { x: left + s.x2, y: top - s.y2 },
				thickness: s.width,
				color: hexColor(s.color),
				...(s.dash ? { dashArray: s.dash } : {}),
			});
		} else {
			page.drawText(s.text, {
				x: left + s.x,
				y: top - s.y,
				size: s.size,
				font: fonts.get(s.font)!,
				color: hexColor(INFO_INK),
			});
		}
	}
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m1 after m2: the matrix of applying m2, then m1. */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
	const [a, b, c, d, e, f] = m1;
	const [A, B, C, D, E, F] = m2;
	return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

/** Reads the matrix(), translate() and scale() transforms that export writes. */
function parseTransform(text: string | undefined): Matrix {
	let m = IDENTITY;
	for (const [, fn, args] of (text ?? '').matchAll(/(matrix|translate|scale)\(([^)]*)\)/g)) {
		const v = args
			.split(/[\s,]+/)
			.filter(Boolean)
			.map(Number);
		const next: Matrix =
			fn === 'matrix' && v.length === 6
				? (v as Matrix)
				: fn === 'translate'
					? [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]
					: [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
		m = multiply(m, next);
	}
	return m;
}

const isIdentity = (m: Matrix) => m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-12);

export interface PrintArtwork {
	/** The SVG viewBox: x, y, width, height in millimeters. */
	viewBox: [number, number, number, number];
	drawables: Drawable[];
	/** Named parts, such as pieces, and their boxes in viewBox coordinates: minX, minY, maxX, maxY. */
	labels?: Array<{ text: string; box: [number, number, number, number] }>;
	/**
	 * The box (x, y, width, height) that places it on a print layout: the artwork without its
	 * dimensions and construction lines, so turning those on moves nothing (PRJ-5). Absent when it
	 * is the viewBox.
	 */
	layoutBox?: [number, number, number, number];
}

// Region fills are a screen aid, dimensions and reference images are not printed (yet).
// In a file with several pieces the group ids take the piece id as a prefix (piece_2-regions).
/** Optional layers of the exported SVG the print can include (PRT-1); both are left out by default. */
export interface PrintLayers {
	regions?: boolean;
	dimensions?: boolean;
	construction?: boolean;
	/** The drawing line types drawn, such as fold and stitch lines; absent: all of them. */
	lineTypes?: readonly DrawingLineType[];
}

/** A dimension arrowhead (the canvas's arrow marker): tip at the line's end, in its units. */
function arrowhead(x1: number, y1: number, x2: number, y2: number): string | null {
	const len = Math.hypot(x2 - x1, y2 - y1);
	if (len < 1e-9) return null;
	const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
	const [bx, by] = [x2 - ux * 12, y2 - uy * 12];
	const [px, py] = [-uy * 2.8, ux * 2.8];
	return `M ${x2} ${y2} L ${bx + px} ${by + py} L ${bx - px} ${by - py} Z`;
}

const attributes = (text: string): Record<string, string> =>
	Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));

const dashOf = (value: string | undefined): number[] | undefined => {
	if (!value || value === 'none') return undefined;
	const dash = value.split(/[\s,]+/).map(Number);
	return dash.every(Number.isFinite) && dash.some(v => v > 0) ? dash : undefined;
};

/**
 * Reads the artwork of an SVG written by exportSketchToSVG at scale 1. It is not a general SVG
 * reader: it knows the shapes and attributes that export writes.
 */
export function readExportedSvg(svg: string, layers: PrintLayers = {}): PrintArtwork {
	const skipped = new RegExp(
		`(^|-)(${['regions', 'dimensions'].filter(l => !layers[l as keyof PrintLayers]).join('|') || '$^'})$`
	);
	const viewBoxText = svg.match(/<svg\b[^>]*\bviewBox="([^"]+)"/)?.[1];
	const viewBox = (viewBoxText?.split(/[\s,]+/).map(Number) ?? []) as PrintArtwork['viewBox'];
	if (viewBox.length !== 4 || !viewBox.every(Number.isFinite)) throw new Error('SVG has no viewBox');
	const layoutBoxText = svg.match(/<svg\b[^>]*\bdata-layout-box="([^"]+)"/)?.[1];
	const layoutBox = layoutBoxText?.split(/[\s,]+/).map(Number) as PrintArtwork['layoutBox'];

	// Marker and other definitions are templates, not shapes.
	const body = svg.replace(/<metadata[\s\S]*?<\/metadata>/, '').replace(/<defs[\s\S]*?<\/defs>/g, '');
	const drawables: Drawable[] = [];
	const groups: Array<{ skip: boolean; dash?: string; matrix: Matrix; color?: string; part?: DrawablePart }> = [];
	const tag = /<(\/?)(g|path|line|circle|ellipse|text)\b([^>]*?)(\/?)>(?:([^<]*)<\/text>)?/g;
	for (const [, closing, name, attrText, , textContent] of body.matchAll(tag)) {
		if (name === 'g') {
			if (closing) groups.pop();
			else {
				const a = attributes(attrText);
				const parent = groups.at(-1);
				groups.push({
					skip: (parent?.skip ?? false) || skipped.test(a.id ?? '') || a.visibility === 'hidden',
					// A size group's print dash (SIZ-5) applies to the lines without their own pattern.
					dash: a['stroke-dasharray'] ?? parent?.dash ?? a['data-print-dash'],
					color: /^#[0-9a-f]{6}$/i.test(a['data-print-color'] ?? '') ? a['data-print-color'] : parent?.color,
					matrix: multiply(parent?.matrix ?? IDENTITY, parseTransform(a.transform)),
					// Each dimension is the group of its constraint (data-id) in the dimensions layer.
					part:
						a['data-type'] === 'constraint' && a['data-id']
							? { kind: 'dimension', id: a['data-id'] }
							: /(^|-)dimensions$/.test(a.id ?? '')
								? { kind: 'dimension', id: '' }
								: /(^|-)construction$/.test(a.id ?? '')
									? { kind: 'construction' }
									: parent?.part,
				});
			}
			continue;
		}
		if (closing || groups.at(-1)?.skip) continue;
		const a = attributes(attrText);
		const groupMatrix = groups.at(-1)?.matrix ?? IDENTITY;
		const groupColor = groups.at(-1)?.color;
		const groupPart = groups.at(-1)?.part;
		const placed = {
			...(isIdentity(groupMatrix) ? {} : { matrix: groupMatrix }),
			...(groupColor ? { color: groupColor } : {}),
			...(groupPart ? { part: groupPart } : {}),
		};
		const n = (key: string) => Number(a[key] ?? 0);
		if (name === 'text') {
			if (textContent?.trim()) {
				drawables.push({
					kind: 'text',
					text: textContent.trim(),
					x: n('x'),
					y: n('y'),
					size: n('font-size') || 3,
					...placed,
				});
			}
			continue;
		}
		let d: string;
		if (name === 'line') {
			d = `M ${n('x1')} ${n('y1')} L ${n('x2')} ${n('y2')}`;
		} else if (name === 'circle') {
			const [cx, cy, r] = [n('cx'), n('cy'), n('r')];
			d = `M ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} Z`;
		} else if (name === 'ellipse') {
			const [cx, cy, rx, ry] = [n('cx'), n('cy'), n('rx'), n('ry')];
			const angle = Number(a.transform?.match(/rotate\(\s*([-\d.e]+)/)?.[1] ?? 0);
			const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
			const [x1, y1, x2, y2] = [cx + rx * c, cy + rx * s, cx - rx * c, cy - rx * s];
			d = `M ${x1} ${y1} A ${rx} ${ry} ${angle} 1 0 ${x2} ${y2} A ${rx} ${ry} ${angle} 1 0 ${x1} ${y1} Z`;
		} else {
			d = a.d ?? '';
		}
		if (!d) continue;
		const filled = a.fill !== undefined && a.fill !== 'none';
		if (filled) {
			const opacity = a['fill-opacity'] === undefined ? undefined : Number(a['fill-opacity']);
			// A region keeps its own fill color; other fills print in the group's ink.
			const fillColor = /^#[0-9a-f]{6}$/i.test(a.fill) && !groupColor ? { color: a.fill } : {};
			drawables.push({
				kind: 'fill',
				d,
				...placed,
				...fillColor,
				...(opacity !== undefined && Number.isFinite(opacity) && opacity < 1 && { opacity }),
			});
		}
		if (name === 'line' && (a['marker-start'] || a['marker-end'])) {
			const [x1, y1, x2, y2] = [n('x1'), n('y1'), n('x2'), n('y2')];
			for (const head of [
				a['marker-end'] && arrowhead(x1, y1, x2, y2),
				a['marker-start'] && arrowhead(x2, y2, x1, y1),
			]) {
				if (head) drawables.push({ kind: 'fill', d: head, ...placed });
			}
		}
		if (a.stroke !== undefined && a.stroke !== 'none' && n('stroke-width') > 0) {
			drawables.push({
				kind: 'stroke',
				d,
				width: n('stroke-width'),
				dash: dashOf(a['stroke-dasharray'] ?? groups.at(-1)?.dash),
				...placed,
			});
		}
	}
	return {
		viewBox,
		drawables,
		...(layoutBox?.length === 4 && layoutBox.every(Number.isFinite) ? { layoutBox } : {}),
	};
}

export interface PrintPlan {
	layout: PageLayout;
	/** The sketch's size in points. */
	width: number;
	height: number;
}

export function planPrint(
	artwork: PrintArtwork,
	settings: PrintSettings,
	pageSize?: readonly [number, number]
): PrintPlan | null {
	const width = artwork.viewBox[2] * POINTS_PER_MM;
	const height = artwork.viewBox[3] * POINTS_PER_MM;
	const layout = layoutPages(width, height, settings, pageSize);
	return layout && { layout, width, height };
}

/** The pattern info box laid out where it prints (PRJ-7): its place, mm on its page, and its shapes. */
export type PlacedInfoBox = ReturnType<typeof placeInfoBox>;

/**
 * A tiled print's plan with the pattern info box on its pages (PRJ-7). The box may sit on a page no
 * piece touches, or past the grid's last column or row; that page then prints, as a piece's would.
 * The artwork comes back holding the box's extent and an unnamed label for it, so the pages it is on
 * count as printed, and the box is laid out on the final grid. Without a box it is planPrint.
 */
export function planLayoutPrint(
	art: PrintArtwork,
	settings: PrintSettings,
	pageSize: readonly [number, number] | undefined,
	info?: { info?: PatternInfo; sizes: SizeStyle[] }
): { art: PrintArtwork; plan: PrintPlan | null; box: PlacedInfoBox | null } {
	let plan = planPrint(art, settings, pageSize);
	if (!plan || settings.mode !== 'poster' || !info || !showsInfo(info.info)) return { art, plan, box: null };
	const k = POINTS_PER_MM;
	const [vx, vy, vw, vh] = art.viewBox;
	const laidOut = (withBox: PrintArtwork, L: PageLayout) => {
		const { pageNo, boxes } = joinsNeeded(withBox, L);
		const names = (withBox.labels ?? []).map(l => l.text);
		return placeInfoBox(info.info!, settings.infoBox, { sizes: info.sizes, L, pageNo, boxes, names });
	};
	let withBox = art;
	// Planned again with the box: it can grow the grid, and a grown grid can turn ("Fewest pages").
	for (let pass = 0; pass < 3; pass++) {
		const L = plan.layout;
		const { place, height } = laidOut(withBox, L);
		const left = (place.c * L.step[0] - L.off[0]) / k + vx + place.x;
		const top = (place.r * L.step[1] - L.off[1]) / k + vy + place.y;
		const [right, bottom] = [left + place.width, top + height / k];
		// It prints on its own page only, so it counts only there: not in a neighbor's overlap strip.
		const own = (start: number, step: number, from: number, to: number) => {
			const lo = start * step + (start > 0 ? L.ov : 0);
			const hi = (start + 1) * step;
			const [a, b] = [Math.max(from, lo), Math.min(to, hi)];
			return a < b ? [a, b] : [(lo + hi) / 2, (lo + hi) / 2 + 1e-3];
		};
		const toGrid = (mm: number, axis: 0 | 1) => L.off[axis] + (mm - (axis ? vy : vx)) * k;
		const toMm = (pt: number, axis: 0 | 1) => (pt - L.off[axis]) / k + (axis ? vy : vx);
		const [gx0, gx1] = own(place.c, L.step[0], toGrid(left, 0), toGrid(right, 0));
		const [gy0, gy1] = own(place.r, L.step[1], toGrid(top, 1), toGrid(bottom, 1));
		withBox = {
			...art,
			viewBox: [vx, vy, Math.max(vw, right - vx), Math.max(vh, bottom - vy)],
			labels: [...(art.labels ?? []), { text: '', box: [toMm(gx0, 0), toMm(gy0, 1), toMm(gx1, 0), toMm(gy1, 1)] }],
		};
		const next = planPrint(withBox, settings, pageSize);
		if (!next) break;
		const same =
			next.layout.cols === L.cols &&
			next.layout.rows === L.rows &&
			next.layout.step[0] === L.step[0] &&
			next.layout.step[1] === L.step[1];
		plan = next;
		if (same) break;
	}
	return { art: withBox, plan, box: laidOut(withBox, plan.layout) };
}

/** Fonts a printed label can use: the PDF's built-in ones, so nothing is fetched or embedded from files. */
export const PRINT_FONTS = {
	helvetica: { label: 'Helvetica', standard: StandardFonts.Helvetica, css: 'Helvetica, Arial, sans-serif' },
	times: { label: 'Times', standard: StandardFonts.TimesRoman, css: '"Times New Roman", Times, serif' },
	courier: { label: 'Courier', standard: StandardFonts.Courier, css: '"Courier New", Courier, monospace' },
} as const;
export type PrintFont = keyof typeof PRINT_FONTS;

/**
 * Pieces' boxes in grid points, and which joins need joining: a join gets shading, keys, cut lines
 * and labels only where a piece covers both of its pages; with no pieces named, every join does.
 * pageNo numbers the pages a piece touches in reading order; others are 0 and are not printed.
 */
export function joinsNeeded(artwork: PrintArtwork, L: PageLayout) {
	const [vx, vy] = artwork.viewBox;
	const k = POINTS_PER_MM;
	// shortcut: uses each piece's bounding box, so a piece's empty corner can still call for a join.
	const boxes = (artwork.labels ?? []).map(({ box }) => [
		L.off[0] + (box[0] - vx) * k,
		L.off[1] + (box[1] - vy) * k,
		L.off[0] + (box[2] - vx) * k,
		L.off[1] + (box[3] - vy) * k,
	]);
	const onPage = (b: number[], r: number, c: number) =>
		b[2] > c * L.step[0] && b[0] < c * L.step[0] + L.cw && b[3] > r * L.step[1] && b[1] < r * L.step[1] + L.ch;
	const joined = (r: number, c: number, side: JoinSide) =>
		!boxes.length || boxes.some(b => onPage(b, r, c) && (side === 'right' ? onPage(b, r, c + 1) : onPage(b, r + 1, c)));
	const numbers: number[] = [];
	let count = 0;
	for (let r = 0; r < L.rows; r++) {
		for (let c = 0; c < L.cols; c++) {
			const used = !boxes.length || boxes.some(b => onPage(b, r, c));
			numbers.push(used ? ++count : 0);
		}
	}
	const pageNo = (r: number, c: number) => numbers[r * L.cols + c] ?? 0;
	return { boxes, onPage, joined, pageNo, count };
}

type Pt = [number, number];
type Rect = { minX: number; minY: number; maxX: number; maxY: number };

/** Points along a shape in the artwork's coordinates (mm): its curves sampled every few mm, a text's box. */
export function drawablePoints(d: Drawable): Pt[] {
	const m = d.matrix ?? IDENTITY;
	const at = ([x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
	if (d.kind === 'text') {
		// shortcut: a text's box from its size, about half an em per character.
		const [w, h] = [d.size * 0.55 * d.text.length, d.size];
		return [
			[d.x - w / 2, d.y - h / 2],
			[d.x + w / 2, d.y - h / 2],
			[d.x - w / 2, d.y + h / 2],
			[d.x + w / 2, d.y + h / 2],
		].map(p => at(p as Pt));
	}
	const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
	const points: Pt[] = [];
	let [x, y, sx, sy] = [0, 0, 0, 0];
	// Samples every 5 mm on the page, so a long line is checked along its length.
	const steps = (length: number) => Math.min(400, Math.max(1, Math.ceil((length * scale) / 5)));
	for (const seg of normalizePath(d.d)) {
		if (seg[0] === 'M') {
			[x, y, sx, sy] = [seg[1], seg[2], seg[1], seg[2]];
			points.push(at([x, y]));
		} else if (seg[0] === 'L' || seg[0] === 'Z') {
			const [ex, ey] = seg[0] === 'L' ? [seg[1], seg[2]] : [sx, sy];
			const n = steps(Math.hypot(ex - x, ey - y));
			for (let i = 1; i <= n; i++) points.push(at([x + ((ex - x) * i) / n, y + ((ey - y) * i) / n]));
			[x, y] = [ex, ey];
		} else {
			const [, x1, y1, x2, y2, ex, ey] = seg;
			const n = steps(Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(ex - x2, ey - y2));
			for (let i = 1; i <= n; i++) {
				const t = i / n;
				const u = 1 - t;
				points.push(
					at([
						u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex,
						u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey,
					])
				);
			}
			[x, y] = [ex, ey];
		}
	}
	return points;
}

/** The printable area of each page that prints, in the artwork's coordinates (mm). */
function printedPages(artwork: PrintArtwork, L: PageLayout): Rect[] {
	const [vx, vy] = artwork.viewBox;
	const k = POINTS_PER_MM;
	const { pageNo } = joinsNeeded(artwork, L);
	const rects: Rect[] = [];
	for (let r = 0; r < L.rows; r++) {
		for (let c = 0; c < L.cols; c++) {
			if (!pageNo(r, c)) continue;
			const [x, y] = [vx + (c * L.step[0] - L.off[0]) / k, vy + (r * L.step[1] - L.off[1]) / k];
			rects.push({ minX: x, minY: y, maxX: x + L.cw / k, maxY: y + L.ch / k });
		}
	}
	return rects;
}

const onPages = (p: Pt, pages: readonly Rect[]) =>
	pages.some(r => p[0] >= r.minX - 1e-6 && p[0] <= r.maxX + 1e-6 && p[1] >= r.minY - 1e-6 && p[1] <= r.maxY + 1e-6);

/** The parts (dimensions, or construction lines) of each piece, keyed by piece and dimension. */
function partsOf(artwork: PrintArtwork, kind: DrawablePart['kind']): Map<string, Drawable[]> {
	const parts = new Map<string, Drawable[]>();
	for (const d of artwork.drawables) {
		if (d.part?.kind !== kind) continue;
		const key = `${d.part.piece ?? ''}|${d.part.kind === 'dimension' ? d.part.id : ''}`;
		parts.set(key, [...(parts.get(key) ?? []), d]);
	}
	return parts;
}

/**
 * The artwork with each dimension that is not wholly on the printed pages moved, by the least, onto
 * the printed page nearest it (PRJ-5). Dimensions never place pieces, so this is where they fit.
 */
export function fitDimensions(artwork: PrintArtwork, L: PageLayout): PrintArtwork {
	const pages = printedPages(artwork, L);
	if (!pages.length) return artwork;
	const moves = new Map<Drawable, Matrix>();
	for (const shapes of partsOf(artwork, 'dimension').values()) {
		const points = shapes.flatMap(drawablePoints);
		if (!points.length || points.every(p => onPages(p, pages))) continue;
		const box = {
			minX: Math.min(...points.map(p => p[0])),
			minY: Math.min(...points.map(p => p[1])),
			maxX: Math.max(...points.map(p => p[0])),
			maxY: Math.max(...points.map(p => p[1])),
		};
		// Into a page along one axis; one too big for the page starts at its edge.
		const into = (lo: number, hi: number, min: number, max: number) =>
			hi - lo > max - min ? min - lo : lo < min ? min - lo : hi > max ? max - hi : 0;
		const best = pages
			.map(r => [into(box.minX, box.maxX, r.minX, r.maxX), into(box.minY, box.maxY, r.minY, r.maxY)] as Pt)
			.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
		for (const shape of shapes) moves.set(shape, [1, 0, 0, 1, best[0], best[1]]);
	}
	if (!moves.size) return artwork;
	return {
		...artwork,
		drawables: artwork.drawables.map(d => {
			const move = moves.get(d);
			return move ? { ...d, matrix: multiply(move, d.matrix ?? IDENTITY) } : d;
		}),
	};
}

/** The pieces (layout element ids) whose construction lines run off the printed pages (PRJ-5). */
export function constructionOffPages(artwork: PrintArtwork, L: PageLayout): string[] {
	const pages = printedPages(artwork, L);
	const off = new Set<string>();
	for (const [key, shapes] of partsOf(artwork, 'construction')) {
		if (shapes.some(shape => drawablePoints(shape).some(p => !onPages(p, pages)))) off.add(key.split('|')[0]);
	}
	return [...off];
}

/** The box around everything the artwork draws, as a viewBox; the viewBox itself when that holds it all. */
export function drawnViewBox(artwork: PrintArtwork): PrintArtwork['viewBox'] {
	const [vx, vy, vw, vh] = artwork.viewBox;
	let [minX, minY, maxX, maxY] = [vx, vy, vx + vw, vy + vh];
	for (const d of artwork.drawables) {
		if (!d.part) continue;
		for (const [x, y] of drawablePoints(d)) {
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			maxX = Math.max(maxX, x);
			maxY = Math.max(maxY, y);
		}
	}
	return [minX, minY, maxX - minX, maxY - minY];
}

/** Builds the PDF: true scale, one page or tiled with joins, keys, labels and scale bars. */
export async function buildPrintPdf(
	composed: PrintArtwork,
	settings: PrintSettings,
	pageSize?: readonly [number, number],
	legend?: string,
	/** The pattern info box's text and legend, and the printed sizes' styles (PRJ-7); tiled only. */
	info?: { info?: PatternInfo; sizes: SizeStyle[] }
): Promise<Uint8Array> {
	// With the pattern info box on its pages, laid out as the layout editor shows it (PRJ-7).
	const { art: withBox, plan, box: infoBox } = planLayoutPrint(composed, settings, pageSize, info);
	if (!plan) throw new Error('The margins leave no room on the page');
	const { layout: L } = plan;
	// A dimension that would print off the pages is moved onto one (PRJ-5).
	const artwork = settings.mode === 'poster' ? fitDimensions(withBox, L) : withBox;
	const out = await PDFDocument.create();
	out.setCreator('Prunus Domestic Sewing Pattern CAD');
	const font = await out.embedFont(StandardFonts.Helvetica);
	const fonts = new Map<PrintFont, PDFFont>([['helvetica', font]]);
	for (const shape of artwork.drawables) {
		if (shape.kind === 'text' && shape.font && !fonts.has(shape.font)) {
			fonts.set(shape.font, await out.embedFont(PRINT_FONTS[shape.font].standard));
		}
	}
	const [PW, PH] = L.page;
	const m = L.margin;
	const black = rgb(0, 0, 0);
	const white = rgb(1, 1, 1);
	const ink = rgb(15 / 255, 23 / 255, 42 / 255);
	const poster = settings.mode === 'poster';
	const [vx, vy] = artwork.viewBox;
	const k = POINTS_PER_MM;
	const { boxes, onPage, joined, pageNo } = joinsNeeded(artwork, L);
	const keys = poster ? keyPoints(L, joined, settings.keys) : [];
	const keyR = KEY_RADIUS;
	const fs = clamp(m * 0.45, 5, 9);
	const roomy = m >= fs * 1.6;
	const infoFonts = new Map<InfoFont, PDFFont>();
	for (const s of infoBox?.shapes ?? []) {
		if (s.kind === 'text' && !infoFonts.has(s.font)) infoFonts.set(s.font, await out.embedFont(INFO_FONTS[s.font]));
	}
	// The box's size legend takes the place of the first page's one-line legend.
	const sizesInBox = !!infoBox && info!.info!.legend.includes('sizes') && info!.sizes.length > 0;

	for (let r = 0; r < L.rows; r++) {
		for (let c = 0; c < L.cols; c++) {
			// A page no piece touches is left out.
			if (!pageNo(r, c)) continue;
			const page = out.addPage([PW, PH]);
			const gx = c * L.step[0];
			const gy = r * L.step[1];
			// Grid points to page points, measured from the page's top left.
			const X = (x: number) => m + x - gx;
			const Y = (y: number) => m + y - gy;
			const left = c > 0 && joined(r, c - 1, 'right');
			const up = r > 0 && joined(r - 1, c, 'down');
			const right = c + 1 < L.cols && joined(r, c, 'right');
			const down = r + 1 < L.rows && joined(r, c, 'down');

			page.pushOperators(pushGraphicsState(), rectangle(m, m, L.cw, L.ch), clip(), endPath());
			// SVG point (sx, sy) lands at X(off + (sx - vx) k), Y(off + (sy - vy) k).
			const origin = { x: X(L.off[0] - vx * k), y: PH - Y(L.off[1] - vy * k), scale: k };
			// SVG to page: A(u, v) = (origin.x + k u, origin.y - k v). A group matrix M is drawn as the
			// page transform A M A⁻¹ around the shape.
			const toPage: Matrix = [k, 0, 0, -k, origin.x, origin.y];
			const fromPage: Matrix = [1 / k, 0, 0, -1 / k, -origin.x / k, origin.y / k];
			for (const shape of artwork.drawables) {
				if (shape.matrix) {
					page.pushOperators(
						pushGraphicsState(),
						concatTransformationMatrix(...multiply(multiply(toPage, shape.matrix), fromPage))
					);
				}
				const color = shape.color ? hexColor(shape.color) : ink;
				if (shape.kind === 'stroke') {
					page.drawSvgPath(shape.d, {
						...origin,
						borderColor: color,
						borderWidth: shape.width,
						borderDashArray: shape.dash,
					});
				} else if (shape.kind === 'fill') {
					page.drawSvgPath(shape.d, { ...origin, color, opacity: shape.opacity });
				} else {
					const size = shape.size * k;
					const face = fonts.get(shape.font ?? 'helvetica') ?? font;
					const x = X(L.off[0] + (shape.x - vx) * k) - face.widthOfTextAtSize(shape.text, size) / 2;
					const y = PH - Y(L.off[1] + (shape.y - vy) * k) - size * 0.35;
					page.drawText(shape.text, { x, y, size, font: face, color });
				}
				if (shape.matrix) page.pushOperators(popGraphicsState());
			}
			if (poster && settings.join === 'overlap' && settings.shadeOverlap) {
				const shade = { color: black, opacity: 0.12 };
				if (right) page.drawRectangle({ x: m + L.cw - L.ov, y: m, width: L.ov, height: L.ch, ...shade });
				if (down) page.drawRectangle({ x: m, y: m, width: L.cw, height: L.ov, ...shade });
			}
			for (const [kx, ky] of keys) {
				const [px, py] = [X(kx), Y(ky)];
				if (px < m - keyR || px > m + L.cw + keyR || py < m - keyR || py > m + L.ch + keyR) continue;
				for (const kind of settings.marks) {
					const d = keyPath(kind, px, py, keyR);
					page.drawSvgPath(d, { x: 0, y: PH, borderColor: white, borderWidth: 2.5 });
					page.drawSvgPath(d, { x: 0, y: PH, borderColor: black, borderWidth: 0.9 });
				}
			}
			page.pushOperators(popGraphicsState());

			// Cut lines: overlapped, the edges laid on a neighbour; butted, every edge with one.
			if (poster && settings.cutLines) {
				const cut = { thickness: 0.75, color: black, dashArray: [6, 4] };
				const trim = settings.join === 'trim';
				const xs = [left ? m : null, trim && right ? m + L.cw : null].filter((v): v is number => v !== null);
				const ys = [up ? PH - m : null, trim && down ? m : null].filter((v): v is number => v !== null);
				for (const x of xs) page.drawLine({ start: { x, y: 0 }, end: { x, y: PH }, ...cut });
				for (const y of ys) page.drawLine({ start: { x: 0, y }, end: { x: PW, y }, ...cut });
			}

			// A square of known size to measure after printing, where the layout puts it (PRT-7).
			const box = poster && settings.scaleBar && scaleBoxAt(settings.scaleBoxes, r, c, L, settings.unit);
			if (box) {
				const { mm, label } = scaleBoxSide(box.size, settings.unit);
				const s = mm * k;
				const [x, top] = [m + box.x * k, PH - m - box.y * k];
				page.drawRectangle({ x, y: top - s, width: s, height: s, color: white, borderColor: black, borderWidth: 0.75 });
				const size = Math.min(9, s / 5);
				page.drawText(label, {
					x: x + (s - font.widthOfTextAtSize(label, size)) / 2,
					y: top - s / 2 - size * 0.35,
					size,
					font,
					color: black,
				});
			}
			if (infoBox && infoBox.place.r === r && infoBox.place.c === c) {
				drawInfoBox(page, infoBox.shapes, m + infoBox.place.x * k, PH - m - infoBox.place.y * k, infoFonts);
			}

			if (!roomy) continue;
			const text = (s: string, x: number, y: number, rotate = 0) =>
				page.drawText(s, { x, y, size: fs, font, color: black, rotate: degrees(rotate) });
			const half = (s: string) => font.widthOfTextAtSize(s, fs) / 2;
			const mid = (m - fs * 0.7) / 2;
			// The first page names the sizes and their line styles (SIZ-5); its top margin has no join label.
			if (legend && !sizesInBox && r === 0 && c === 0) text(legend, m, PH - m + mid);
			if (poster) {
				// Each page names the pieces on it (PCE-7).
				// The info box's label has no name (PRJ-7).
				const names = (artwork.labels ?? []).filter((l, i) => l.text && onPage(boxes[i], r, c)).map(l => l.text);
				text([`pg ${pageNo(r, c)}`, ...names].join(' · '), m, mid);
				if (settings.joinLabels) {
					if (right) {
						const s = `join to pg ${pageNo(r, c + 1)}`;
						text(s, PW - mid - fs * 0.7, PH / 2 + half(s), -90);
					}
					if (left) {
						const s = `join to pg ${pageNo(r, c - 1)}`;
						text(s, mid + fs * 0.7, PH / 2 - half(s), 90);
					}
					if (up) {
						const s = `join to pg ${pageNo(r - 1, c)}`;
						text(s, PW / 2 - half(s), PH - m + mid);
					}
					if (down) {
						const s = `join to pg ${pageNo(r + 1, c)}`;
						text(s, PW / 2 - half(s), mid);
					}
				}
			}
			if (settings.scaleBar && !poster) {
				const inches = settings.unit === 'in';
				const len = inches ? 72 : 20 * POINTS_PER_MM;
				const label = inches ? '1 in' : '20 mm';
				const x1 = PW - m;
				const x0 = x1 - len;
				const y = m / 2;
				const tick = Math.min(fs * 0.6, m / 2 - 1);
				page.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness: 0.75, color: black });
				for (const x of [x0, x1]) {
					page.drawLine({ start: { x, y: y - tick }, end: { x, y: y + tick }, thickness: 0.75, color: black });
				}
				text(label, x0 - fs * 0.5 - half(label) * 2, mid);
			}
		}
	}
	out.setSubject(assemblyHelp(settings));
	return out.save();
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, v));
}
