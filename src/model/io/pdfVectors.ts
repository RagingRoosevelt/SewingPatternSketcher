/**
 * Prototype: reads the vector paths out of a PDF page, grouped by optional-content layer.
 * Pattern PDFs put each size on its own layer (XS, S, M...), so layers map onto sizes.
 * Coordinates are in mm, y down, origin at the page's top left.
 */
import { loadPdf } from './pdfDecrypt';
import {
	decodePDFRawStream,
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNumber,
	PDFRawStream,
	PDFRef,
	PDFString,
	type PDFObject,
} from 'pdf-lib';

export type PathSegment =
	| { kind: 'M'; x: number; y: number }
	| { kind: 'L'; x: number; y: number }
	| { kind: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
	| { kind: 'Z' };

export interface VectorPath {
	/** Innermost optional-content layer name, or '' outside any layer. */
	layer: string;
	segments: PathSegment[];
	/** CSS colors; undefined when not stroked / not filled. */
	stroke?: string;
	fill?: string;
	/** Stroke width in mm. */
	width: number;
	/** Dash pattern in mm; empty for solid. */
	dash: number[];
}

/** One text show (Tj/TJ), placed at its first glyph's baseline. */
export interface VectorText {
	layer: string;
	text: string;
	x: number;
	y: number;
	/** Font size in mm. */
	size: number;
	/** Baseline direction in radians, in page space (y down). */
	angle: number;
	/** Advance along the baseline, in mm. */
	width: number;
	/** For a block assembled from several shows: those shows, each where the PDF draws it. */
	runs?: VectorText[];
}

export interface VectorPage {
	widthMm: number;
	heightMm: number;
	paths: VectorPath[];
	texts: VectorText[];
	/** Layer names in first-use order. */
	layers: string[];
	/** For pages joined into one sheet (pdfTiles): where each page sits on it, and which page it is. */
	tiles?: { x: number; y: number; widthMm: number; heightMm: number; page: number }[];
	/**
	 * For pages joined into one sheet: what each page draws in one place on itself, for taping the
	 * pages together (frames, alignment marks, page numbers). Shown, but not part of the pattern.
	 */
	guides?: { paths: VectorPath[]; texts: VectorText[] };
}

const PT = 25.4 / 72;

/** Whether each part of a path, curve controls too, lies along one line, so filling it covers nothing. */
function fillsNothing(segments: PathSegment[]): boolean {
	const parts: { x: number; y: number }[][] = [];
	for (const s of segments)
		if (s.kind === 'M') parts.push([{ x: s.x, y: s.y }]);
		else if (s.kind === 'L') parts[parts.length - 1]?.push({ x: s.x, y: s.y });
		else if (s.kind === 'C')
			parts[parts.length - 1]?.push({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, { x: s.x, y: s.y });
	return parts.every(pts => {
		const a = pts[0];
		const away = (p: { x: number; y: number }) => Math.hypot(p.x - a.x, p.y - a.y);
		const b = pts.reduce((far, p) => (away(p) > away(far) ? p : far), a);
		const length = away(b);
		// Within a hundredth of a millimetre of the line from the first point to the farthest.
		return (
			length < 1e-6 || pts.every(p => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 0.01 * length)
		);
	});
}
type Matrix = [number, number, number, number, number, number];
const mul = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[1] * n[2],
	m[0] * n[1] + m[1] * n[3],
	m[2] * n[0] + m[3] * n[2],
	m[2] * n[1] + m[3] * n[3],
	m[4] * n[0] + m[5] * n[2] + n[4],
	m[4] * n[1] + m[5] * n[3] + n[5],
];

// ---- Tokenizer ---------------------------------------------------------------------------

type Token = number | string | { name: string } | { str: string } | Token[] | { dict: true };

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set('()<>[]{}/%'.split('').map(c => c.charCodeAt(0)));

/** Yields operands and operators; operators come as { op }. Dicts are skipped (only BDC uses one). */
function* tokens(b: Uint8Array): Generator<Token | { op: string }> {
	let i = 0;
	const n = b.length;
	const stack: Token[][] = [];
	const emit = function* (t: Token) {
		if (stack.length) stack[stack.length - 1].push(t);
		else yield t;
	};
	while (i < n) {
		const c = b[i];
		if (WS.has(c)) {
			i++;
		} else if (c === 37 /* % */) {
			while (i < n && b[i] !== 10 && b[i] !== 13) i++;
		} else if (c === 47 /* / */) {
			let j = i + 1;
			while (j < n && !WS.has(b[j]) && !DELIM.has(b[j])) j++;
			yield* emit({ name: String.fromCharCode(...b.subarray(i + 1, j)) });
			i = j;
		} else if (c === 40 /* ( */) {
			let depth = 1;
			let j = i + 1;
			let s = '';
			while (j < n && depth) {
				const d = b[j];
				if (d === 92 /* \ */) {
					s += String.fromCharCode(b[j + 1]);
					j += 2;
					continue;
				}
				if (d === 40) depth++;
				else if (d === 41) depth--;
				if (depth) s += String.fromCharCode(d);
				j++;
			}
			yield* emit({ str: s });
			i = j;
		} else if (c === 60 /* < */ && b[i + 1] === 60) {
			// Inline dict (BDC properties): skip to the matching >>.
			let depth = 0;
			while (i < n) {
				if (b[i] === 60 && b[i + 1] === 60) {
					depth++;
					i += 2;
				} else if (b[i] === 62 && b[i + 1] === 62) {
					depth--;
					i += 2;
					if (!depth) break;
				} else i++;
			}
			yield* emit({ dict: true });
		} else if (c === 60) {
			const j = b.indexOf(62, i);
			yield* emit({ str: '' });
			i = j + 1;
		} else if (c === 91 /* [ */) {
			stack.push([]);
			i++;
		} else if (c === 93 /* ] */) {
			const arr = stack.pop() ?? [];
			yield* emit(arr);
			i++;
		} else {
			let j = i;
			while (j < n && !WS.has(b[j]) && !DELIM.has(b[j])) j++;
			if (j === i) j++;
			const word = String.fromCharCode(...b.subarray(i, j));
			const num = Number(word);
			if (word !== '' && !Number.isNaN(num) && /^[-+.\d]/.test(word)) yield* emit(num);
			else if (stack.length) stack[stack.length - 1].push(word);
			else yield { op: word };
			i = j;
		}
	}
}

// ---- Interpreter -------------------------------------------------------------------------

interface GState {
	ctm: Matrix;
	stroke: string;
	fill: string;
	width: number;
	dash: number[];
}

const cmyk = (c: number, m: number, y: number, k: number) =>
	`rgb(${[c, m, y].map(v => Math.round(255 * (1 - Math.min(1, v + k)))).join(',')})`;
const rgb = (r: number, g: number, b: number) => `rgb(${[r, g, b].map(v => Math.round(255 * v)).join(',')})`;
const color = (ops: number[]): string | undefined =>
	ops.length === 4
		? cmyk(ops[0], ops[1], ops[2], ops[3])
		: ops.length === 3
			? rgb(ops[0], ops[1], ops[2])
			: ops.length === 1
				? rgb(ops[0], ops[0], ops[0])
				: undefined;

function streamBytes(doc: PDFDocument, obj: PDFObject | undefined): Uint8Array {
	const o = obj instanceof PDFRef ? doc.context.lookup(obj) : obj;
	if (o instanceof PDFArray) {
		const parts = o.asArray().map(p => streamBytes(doc, p));
		const out = new Uint8Array(parts.reduce((a, p) => a + p.length + 1, 0));
		let at = 0;
		for (const p of parts) {
			out.set(p, at);
			at += p.length;
			out[at++] = 10;
		}
		return out;
	}
	if (o instanceof PDFRawStream) return decodePDFRawStream(o).decode();
	return new Uint8Array();
}

function textOf(o: PDFObject | undefined): string {
	if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
	return '';
}

export async function readVectorPages(bytes: Uint8Array): Promise<VectorPage[]> {
	const doc = await loadPdf(bytes);
	return doc.getPages().map(page => {
		const { width, height } = page.getSize();
		const out: VectorPath[] = [];
		const texts: VectorText[] = [];
		const layers: string[] = [];
		// PDF space (pt, y up) to mm, y down.
		const base: Matrix = [PT, 0, 0, -PT, 0, height * PT];
		run(doc, page.node.Contents(), page.node.Resources(), base, out, texts, layers, 0);
		return { widthMm: width * PT, heightMm: height * PT, paths: out, texts, layers };
	});
}

function run(
	doc: PDFDocument,
	contents: PDFObject | undefined,
	resources: PDFDict | undefined,
	initial: Matrix,
	out: VectorPath[],
	texts: VectorText[],
	layers: string[],
	depth: number
): void {
	const lookup = <T extends PDFObject>(o: PDFObject | undefined) =>
		(o instanceof PDFRef ? doc.context.lookup(o) : o) as T | undefined;
	const props = lookup<PDFDict>(resources?.get(PDFName.of('Properties')));
	const xobjects = lookup<PDFDict>(resources?.get(PDFName.of('XObject')));
	const fonts = lookup<PDFDict>(resources?.get(PDFName.of('Font')));
	// Glyph widths of simple fonts, in 1/1000 em; codes outside the table use 500.
	const fontWidths = (key: string): ((code: number) => number) => {
		const font = lookup<PDFDict>(fonts?.get(PDFName.of(key)));
		const first = (lookup<PDFNumber>(font?.get(PDFName.of('FirstChar')))?.asNumber?.() ?? 0) as number;
		const widths = lookup<PDFArray>(font?.get(PDFName.of('Widths')))
			?.asArray()
			.map(w => (lookup<PDFNumber>(w) as PDFNumber | undefined)?.asNumber?.() ?? 500);
		return code => widths?.[code - first] ?? 500;
	};
	const layerName = (key: string): string => {
		const ocg = lookup<PDFDict>(props?.get(PDFName.of(key)));
		return textOf(lookup(ocg?.get(PDFName.of('Name')))) || key;
	};

	let gs: GState = { ctm: initial, stroke: 'rgb(0,0,0)', fill: 'rgb(0,0,0)', width: 1, dash: [] };
	const saved: GState[] = [];
	const marked: (string | null)[] = [];
	let path: PathSegment[] = [];
	let cx = 0;
	let cy = 0;
	let operands: Token[] = [];
	const pt = (x: number, y: number) => {
		const m = gs.ctm;
		return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
	};
	// Line widths and dashes scale with the CTM; use its mean scale.
	const scale = () => Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]));
	const layer = () => {
		for (let i = marked.length - 1; i >= 0; i--) if (marked[i] !== null) return marked[i] as string;
		return '';
	};
	const paint = (stroke: boolean, fill: boolean) => {
		// A fill that covers nothing (of a straight line) is no fill: a page may fill and stroke a
		// line that the page beside it only strokes, and both are the same line.
		const filled = fill && !fillsNothing(path);
		if (path.length && (stroke || filled)) {
			const l = layer();
			if (!layers.includes(l)) layers.push(l);
			out.push({
				layer: l,
				segments: path,
				stroke: stroke ? gs.stroke : undefined,
				fill: filled ? gs.fill : undefined,
				width: gs.width * scale(),
				dash: gs.dash.map(d => d * scale()),
			});
		}
		path = [];
	};
	const nums = () => operands.filter((o): o is number => typeof o === 'number');
	// shortcut: text is placed at each show's line start and glyph advances are ignored; enough to
	// find a piece's name and size labels, not to lay text out.
	let tm: Matrix = [1, 0, 0, 1, 0, 0];
	let tlm: Matrix = [1, 0, 0, 1, 0, 0];
	let fontSize = 12;
	let leading = 0;
	let charSpacing = 0;
	let wordSpacing = 0;
	let hScale = 1;
	let widthOf: (code: number) => number = () => 500;
	/** Shows a string (or TJ parts), advancing the text matrix by its glyph widths. */
	const show = (parts: (string | number)[]) => {
		const start = mul(tm, gs.ctm);
		let text = '';
		let advance = 0;
		for (const part of parts) {
			if (typeof part === 'number') {
				const d = (-part / 1000) * fontSize * hScale;
				advance += d;
				if (part < -250) text += ' ';
				continue;
			}
			for (const ch of part) {
				const code = ch.charCodeAt(0);
				advance += ((widthOf(code) / 1000) * fontSize + charSpacing + (code === 32 ? wordSpacing : 0)) * hScale;
				text += ch;
			}
		}
		tm = mul([1, 0, 0, 1, advance, 0], tm);
		if (!text.trim()) return;
		const l = layer();
		if (!layers.includes(l)) layers.push(l);
		const scale = Math.hypot(start[0], start[1]);
		texts.push({
			layer: l,
			text,
			x: start[4],
			y: start[5],
			size: fontSize * Math.hypot(start[2], start[3]),
			angle: Math.atan2(start[1], start[0]),
			width: advance * scale,
		});
	};
	const newLine = (tx: number, ty: number) => {
		tlm = mul([1, 0, 0, 1, tx, ty], tlm);
		tm = tlm;
	};

	for (const t of tokens(streamBytes(doc, contents))) {
		if (!(typeof t === 'object' && t !== null && 'op' in t)) {
			operands.push(t as Token);
			continue;
		}
		const a = nums();
		switch (t.op) {
			case 'q':
				saved.push({ ...gs, dash: [...gs.dash] });
				break;
			case 'Q':
				gs = saved.pop() ?? gs;
				break;
			case 'cm':
				gs.ctm = mul(a as Matrix, gs.ctm);
				break;
			case 'w':
				gs.width = a[0];
				break;
			case 'd': {
				const arr = operands[0];
				gs.dash = Array.isArray(arr) ? (arr.filter(x => typeof x === 'number') as number[]) : [];
				break;
			}
			case 'K':
			case 'RG':
			case 'G':
			case 'SC':
			case 'SCN':
				gs.stroke = color(a) ?? gs.stroke;
				break;
			case 'k':
			case 'rg':
			case 'g':
			case 'sc':
			case 'scn':
				gs.fill = color(a) ?? gs.fill;
				break;
			case 'm': {
				[cx, cy] = a;
				path.push({ kind: 'M', ...pt(cx, cy) });
				break;
			}
			case 'l':
				[cx, cy] = a;
				path.push({ kind: 'L', ...pt(cx, cy) });
				break;
			case 'c': {
				const p1 = pt(a[0], a[1]);
				const p2 = pt(a[2], a[3]);
				[cx, cy] = [a[4], a[5]];
				path.push({ kind: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, ...pt(cx, cy) });
				break;
			}
			case 'v': {
				const p1 = pt(cx, cy);
				const p2 = pt(a[0], a[1]);
				[cx, cy] = [a[2], a[3]];
				path.push({ kind: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, ...pt(cx, cy) });
				break;
			}
			case 'y': {
				const p1 = pt(a[0], a[1]);
				[cx, cy] = [a[2], a[3]];
				const p = pt(cx, cy);
				path.push({ kind: 'C', x1: p1.x, y1: p1.y, x2: p.x, y2: p.y, ...p });
				break;
			}
			case 'h':
				path.push({ kind: 'Z' });
				break;
			case 're': {
				const [x, y, w, h] = a;
				path.push(
					{ kind: 'M', ...pt(x, y) },
					{ kind: 'L', ...pt(x + w, y) },
					{ kind: 'L', ...pt(x + w, y + h) },
					{ kind: 'L', ...pt(x, y + h) },
					{ kind: 'Z' }
				);
				[cx, cy] = [x, y];
				break;
			}
			case 'S':
				paint(true, false);
				break;
			case 's':
				path.push({ kind: 'Z' });
				paint(true, false);
				break;
			case 'f':
			case 'F':
			case 'f*':
				paint(false, true);
				break;
			case 'B':
			case 'B*':
				paint(true, true);
				break;
			case 'b':
			case 'b*':
				path.push({ kind: 'Z' });
				paint(true, true);
				break;
			case 'n':
				path = [];
				break;
			case 'BT':
				tm = tlm = [1, 0, 0, 1, 0, 0];
				break;
			case 'Tf': {
				fontSize = a[0] ?? fontSize;
				const f = operands[0];
				if (f && typeof f === 'object' && 'name' in f) widthOf = fontWidths(f.name);
				break;
			}
			case 'Tc':
				charSpacing = a[0];
				break;
			case 'Tw':
				wordSpacing = a[0];
				break;
			case 'Tz':
				hScale = a[0] / 100;
				break;
			case 'TL':
				leading = a[0];
				break;
			case 'Tm':
				tm = tlm = a as Matrix;
				break;
			case 'Td':
				newLine(a[0], a[1]);
				break;
			case 'TD':
				leading = -a[1];
				newLine(a[0], a[1]);
				break;
			case 'T*':
				newLine(0, -leading);
				break;
			case 'Tj':
			case "'":
			case '"': {
				if (t.op === '"') [wordSpacing, charSpacing] = a;
				if (t.op !== 'Tj') newLine(0, -leading);
				const str = operands.find((o): o is { str: string } => !!o && typeof o === 'object' && 'str' in o);
				if (str) show([str.str]);
				break;
			}
			case 'TJ': {
				const arr = (operands.find(Array.isArray) as Token[] | undefined) ?? [];
				show(
					arr.flatMap((p): (string | number)[] =>
						typeof p === 'number' ? [p] : p && typeof p === 'object' && 'str' in p ? [p.str] : []
					)
				);
				break;
			}
			case 'BDC': {
				const tag = operands[0];
				const prop = operands[1];
				marked.push(
					tag &&
						typeof tag === 'object' &&
						'name' in tag &&
						tag.name === 'OC' &&
						prop &&
						typeof prop === 'object' &&
						'name' in prop
						? layerName(prop.name)
						: null
				);
				break;
			}
			case 'BMC':
				marked.push(null);
				break;
			case 'EMC':
				marked.pop();
				break;
			case 'Do': {
				const name = operands[0];
				if (depth > 8 || !(name && typeof name === 'object' && 'name' in name)) break;
				const xo = lookup<PDFRawStream>(xobjects?.get(PDFName.of(name.name)));
				if (!(xo instanceof PDFRawStream)) break;
				if (xo.dict.get(PDFName.of('Subtype'))?.toString() !== '/Form') break;
				const mArr = lookup<PDFArray>(xo.dict.get(PDFName.of('Matrix')));
				const m = (mArr?.asArray().map(v => (v as PDFNumber).asNumber()) ?? [1, 0, 0, 1, 0, 0]) as Matrix;
				const res = lookup<PDFDict>(xo.dict.get(PDFName.of('Resources'))) ?? resources;
				const inner: VectorPath[] = [];
				run(doc, xo, res, mul(m, gs.ctm), inner, texts, layers, depth + 1);
				const l = layer();
				for (const p of inner) out.push(p.layer ? p : { ...p, layer: l });
				break;
			}
		}
		operands = [];
	}
}
