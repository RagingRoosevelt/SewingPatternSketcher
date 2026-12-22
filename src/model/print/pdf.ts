import {
	PDFDocument,
	type PDFFont,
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
};

const hexColor = (hex: string) =>
	rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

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
}

// Region fills are a screen aid, dimensions and reference images are not printed (yet).
// In a file with several pieces the group ids take the piece id as a prefix (piece_2-regions).
/** Optional layers of the exported SVG the print can include (PRT-1); both are left out by default. */
export interface PrintLayers {
	regions?: boolean;
	dimensions?: boolean;
	construction?: boolean;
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

	// Marker and other definitions are templates, not shapes.
	const body = svg.replace(/<metadata[\s\S]*?<\/metadata>/, '').replace(/<defs[\s\S]*?<\/defs>/g, '');
	const drawables: Drawable[] = [];
	const groups: Array<{ skip: boolean; dash?: string; matrix: Matrix; color?: string }> = [];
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
				});
			}
			continue;
		}
		if (closing || groups.at(-1)?.skip) continue;
		const a = attributes(attrText);
		const groupMatrix = groups.at(-1)?.matrix ?? IDENTITY;
		const groupColor = groups.at(-1)?.color;
		const placed = {
			...(isIdentity(groupMatrix) ? {} : { matrix: groupMatrix }),
			...(groupColor ? { color: groupColor } : {}),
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
	return { viewBox, drawables };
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

/** Builds the PDF: true scale, one page or tiled with joins, keys, labels and scale bars. */
export async function buildPrintPdf(
	artwork: PrintArtwork,
	settings: PrintSettings,
	pageSize?: readonly [number, number],
	legend?: string
): Promise<Uint8Array> {
	const plan = planPrint(artwork, settings, pageSize);
	if (!plan) throw new Error('The margins leave no room on the page');
	const { layout: L } = plan;
	const out = await PDFDocument.create();
	out.setCreator('Sewing Pattern Sketcher');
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

			if (!roomy) continue;
			const text = (s: string, x: number, y: number, rotate = 0) =>
				page.drawText(s, { x, y, size: fs, font, color: black, rotate: degrees(rotate) });
			const half = (s: string) => font.widthOfTextAtSize(s, fs) / 2;
			const mid = (m - fs * 0.7) / 2;
			// The first page names the sizes and their line styles (SIZ-5); its top margin has no join label.
			if (legend && r === 0 && c === 0) text(legend, m, PH - m + mid);
			if (poster) {
				// Each page names the pieces on it (PCE-7).
				const names = (artwork.labels ?? []).filter((_, i) => onPage(boxes[i], r, c)).map(l => l.text);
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
