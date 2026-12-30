import { getParamAtPoint, getPointAtParam } from '../math/intersection';
import { Vec2, type XY } from '../math/vector';
import type { SketchDocument } from './sketch';
import { drawCustomGraphic, type CustomSymbolGraphic } from './customSymbols';

/** Symbols drawn along a construction line they hold; the solver constrains the line (SYM-3, 4, 7, 8). */
export type LineSymbolType = 'grainline' | 'place_on_fold' | 'buttonhole' | 'lengthen';
/** Symbols drawn at a point, optionally attached to a curve through it (SYM-5, 6, 12). */
export type PointSymbolType = 'notch' | 'button' | 'scissors';

export interface LineSymbol {
	id: string;
	type: LineSymbolType;
	lineId: string;
	/** Text printed along the symbol; place on fold and lengthen/shorten have defaults. */
	label?: string;
	/** Buttonholes: a bar at the first end only. */
	keyhole?: boolean;
	/** Which side of the line the bracket of place on fold stands on: 1 left of p1→p2, -1 right. */
	side?: 1 | -1;
}

/** A notch's shape (SYM-5): a triangle, a slit line, or a slot 2 mm wide. */
export type NotchShape = 'triangle' | 'slit' | 'slot';
export type NotchDirection = 'out' | 'in';

/** A notch's shape and direction, reading the older combined styles (before version 6). */
export function notchLook(symbol: PointSymbol): { shape: NotchShape; direction: NotchDirection } {
	const style = symbol.notchStyle ?? 'triangle';
	const shape: NotchShape = style === 'triangle_out' || style === 'triangle_in' ? 'triangle' : style;
	const direction =
		symbol.notchDirection ??
		(style === 'triangle_in' ? 'in' : style === 'triangle_out' || shape === 'triangle' ? 'out' : 'in');
	return { shape, direction };
}

export interface PointSymbol {
	id: string;
	type: PointSymbolType;
	pointId: string;
	/** The edge the point sits on, which gives the symbol its direction. */
	curveId?: string;
	/** Notches: how many, and their shape. Files before version 6 hold "triangle_out" or "triangle_in". */
	count?: 1 | 2 | 3;
	notchStyle?: NotchShape | 'triangle_out' | 'triangle_in';
	/** Notches: out of the piece or into it; absent: a triangle points out, a slit or slot cuts in. */
	notchDirection?: NotchDirection;
	/** Which side of the edge is out of the piece: 1 left of the edge's direction, -1 right. */
	side?: 1 | -1;
	/** Buttons: diameter in mm. */
	diameter?: number;
	/** Scissors: point the other way along the edge. */
	flip?: boolean;
}

/** Dart point ids. A single dart's opening is e1–e2 on the edge; a double dart's middle is w1–w2. */
export interface DartPoints {
	e1: string;
	e2: string;
	mid: string;
	apex: string;
	point: string;
	apex2?: string;
	point2?: string;
}

/** A dart template (SYM-9): the geometry it made, and its fold (press) direction (SYM-9a). */
export interface DartSymbol {
	id: string;
	type: 'dart';
	double: boolean;
	points: DartPoints;
	/** The edge lines on either side of the opening, when the dart split a line. */
	edges?: { a?: string; b?: string };
	/** a: pressed toward e1's side, b: toward e2's side, split: pressed open. */
	fold: 'a' | 'b' | 'split';
}

export type PatternSymbol = LineSymbol | PointSymbol | DartSymbol;

export const SYMBOL_LABELS: Record<PatternSymbol['type'], string> = {
	grainline: 'Grainline',
	place_on_fold: 'Place on fold',
	buttonhole: 'Buttonhole',
	lengthen: 'Lengthen/shorten line',
	notch: 'Notch',
	button: 'Button',
	scissors: 'Cut line',
	dart: 'Dart',
};

/** The wording a line symbol prints when it has no label of its own (SYM-4, SYM-8). */
export const DEFAULT_LABEL: Partial<Record<LineSymbolType, string>> = {
	place_on_fold: 'Place on fold',
	lengthen: 'Lengthen or shorten here',
};

export const isLineSymbol = (s: PatternSymbol): s is LineSymbol =>
	s.type === 'grainline' || s.type === 'place_on_fold' || s.type === 'buttonhole' || s.type === 'lengthen';
export const isPointSymbol = (s: PatternSymbol): s is PointSymbol =>
	s.type === 'notch' || s.type === 'button' || s.type === 'scissors';

/** The entity ids a symbol is drawn from; it is removed when any of them is. */
export function symbolAnchorIds(symbol: PatternSymbol): string[] {
	if (isLineSymbol(symbol)) return [symbol.lineId];
	if (isPointSymbol(symbol)) return [symbol.pointId];
	const { e1, e2, apex, point } = symbol.points;
	return [e1, e2, apex, point];
}

export function symbolAnchorsExist(sketch: SketchDocument, symbol: PatternSymbol): boolean {
	return symbolAnchorIds(symbol).every(id => sketch.lines.has(id) || sketch.points.has(id));
}

/** The symbol drawn from an entity, if any (for the inspector). */
export function symbolOf(sketch: SketchDocument, entityId: string): PatternSymbol | undefined {
	for (const symbol of sketch.symbols.values()) {
		if (symbolAnchorIds(symbol).includes(entityId)) return symbol;
	}
	return undefined;
}

// Printed sizes in mm (SYM-2): the same on every pattern, whatever the piece's size.
const ARROW = 4;
const ARROW_HALF = 1.5;
const LABEL = 4;
const BAR = 3;
const NOTCH_DEPTH = 3;
const NOTCH_HALF = 1.25;
const NOTCH_GAP = 2.5;
const SLOT_WIDTH = 2;
/** A slot notch runs well into the seam allowance: longer than a triangle or slit. */
const SLOT_LENGTH = 10;
const FOLD_BRACKET = 8;
const LENGTHEN_GAP = 2;
const SCISSORS = 8;

export interface SymbolGraphic {
	/** Paths in mm, y down; fill: true for filled shapes. */
	paths: Array<{ d: string; fill?: boolean; dash?: string }>;
	texts: Array<{ x: number; y: number; angle: number; text: string; size: number }>;
	/** Points the graphic reaches, for bounds; mm, y down. */
	extent: Array<[number, number]>;
}

/** Immutable 2D vector; Vec2's methods change it in place. */
class V {
	readonly x: number;
	readonly y: number;
	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}
	add(o: XY) {
		return new V(this.x + o.x, this.y + o.y);
	}
	sub(o: XY) {
		return new V(this.x - o.x, this.y - o.y);
	}
	scale(k: number) {
		return new V(this.x * k, this.y * k);
	}
	dot(o: XY) {
		return this.x * o.x + this.y * o.y;
	}
	length() {
		return Math.hypot(this.x, this.y);
	}
	normalize() {
		const l = this.length();
		return new V(this.x / l, this.y / l);
	}
}

const down = (p: XY): [number, number] => [p.x, -p.y];
const f = (v: number) => Number(v.toFixed(3));
const path = (points: XY[], close = false) =>
	points.map((p, i) => `${i ? 'L' : 'M'}${f(p.x)} ${f(-p.y)}`).join(' ') + (close ? ' Z' : '');
const v = (p: XY) => new V(p.x, p.y);

/** The edge's unit direction at a point on it, or undefined when it cannot tell. */
export function curveDirectionAt(sketch: SketchDocument, curveId: string | undefined, at: XY): V | undefined {
	const curve = curveId ? sketch.getPrimitive(curveId)?.toGeoCurve(sketch) : null;
	if (!curve) return undefined;
	const t = getParamAtPoint(curve, new Vec2(at.x, at.y));
	const [a, b] = [v(getPointAtParam(curve, t - 1e-3)), v(getPointAtParam(curve, t + 1e-3))];
	const d = b.sub(a);
	return d.length() > 1e-9 ? d.normalize() : undefined;
}

/** Arrowhead at tip pointing along dir. */
const arrowhead = (tip: V, dir: V): string => {
	const back = tip.sub(dir.scale(ARROW));
	const n = new V(-dir.y, dir.x).scale(ARROW_HALF);
	return path([tip, back.add(n), back.sub(n)], true);
};

const angleOf = (dir: V) => (-Math.atan2(dir.y, dir.x) * 180) / Math.PI;
// Text reads left to right or bottom to top, never upside down.
const readable = (dir: V) => (dir.x < -1e-9 || (Math.abs(dir.x) < 1e-9 && dir.y < 0) ? dir.scale(-1) : dir);

function lineGraphic(sketch: SketchDocument, symbol: LineSymbol): SymbolGraphic | null {
	const line = sketch.lines.get(symbol.lineId);
	const a = line && sketch.points.get(line.p1Id);
	const b = line && sketch.points.get(line.p2Id);
	if (!a || !b) return null;
	const p1 = v(a);
	const p2 = v(b);
	const len = p2.sub(p1).length();
	if (len < 1e-9) return null;
	const dir = p2.sub(p1).normalize();
	const normal = new V(-dir.y, dir.x);
	const mid = p1.add(p2).scale(0.5);
	const label = symbol.label ?? DEFAULT_LABEL[symbol.type];
	const custom = sketch.customSymbols[symbol.type];
	if (custom) {
		// The project's graphic for the type (SYM-13), stretched along the line (SYM-14); a symbol
		// without a label of its own prints the graphic's wording, else the type's.
		const place = { p1: down(p1), p2: down(p2), mirror: symbol.side === -1 };
		const text = symbol.label ?? custom.label?.text ?? DEFAULT_LABEL[symbol.type];
		return drawCustomGraphic(custom, place, text ? { text, size: LABEL } : undefined);
	}
	const g: SymbolGraphic = { paths: [], texts: [], extent: [down(p1), down(p2)] };
	const text = (at: V, along: V) => {
		if (label) g.texts.push({ x: f(at.x), y: f(-at.y), angle: f(angleOf(readable(along))), text: label, size: LABEL });
	};
	if (symbol.type === 'grainline') {
		g.paths.push(
			{ d: path([p1, p2]) },
			{ d: arrowhead(p2, dir), fill: true },
			{ d: arrowhead(p1, dir.scale(-1)), fill: true }
		);
		text(mid.add(normal.scale(LABEL * 0.6)), dir);
	} else if (symbol.type === 'place_on_fold') {
		const side = normal.scale((symbol.side ?? 1) * FOLD_BRACKET);
		const [q1, q2] = [p1.add(side), p2.add(side)];
		// The bracket stands off the edge; its arrows point back at the fold.
		g.paths.push({ d: path([p1, q1, q2, p2]) });
		const toEdge = side.normalize().scale(-1);
		g.paths.push({ d: arrowhead(p1, toEdge), fill: true }, { d: arrowhead(p2, toEdge), fill: true });
		text(mid.add(side.scale(0.5)), dir);
		g.extent.push(down(q1), down(q2));
	} else if (symbol.type === 'buttonhole') {
		const bar = normal.scale(BAR / 2);
		g.paths.push({ d: path([p1, p2]) }, { d: path([p1.sub(bar), p1.add(bar)]) });
		if (!symbol.keyhole) g.paths.push({ d: path([p2.sub(bar), p2.add(bar)]) });
		text(mid.add(normal.scale(BAR + LABEL * 0.4)), dir);
	} else {
		const gap = normal.scale(LENGTHEN_GAP / 2);
		g.paths.push({ d: path([p1.add(gap), p2.add(gap)]) }, { d: path([p1.sub(gap), p2.sub(gap)]) });
		text(mid.add(normal.scale(LENGTHEN_GAP + LABEL * 0.6)), dir);
		g.extent.push(down(p1.add(gap)), down(p2.sub(gap)));
	}
	return g;
}

/** How wide a custom notch graphic prints along the edge, in mm: across its direction. */
function customNotchWidth(g: CustomSymbolGraphic): number {
	const d = ((g.direction ?? 0) * Math.PI) / 180;
	const [ex, ey] = [-Math.sin(d), Math.cos(d)];
	const [x, y, w, h] = g.box;
	const along = [
		[x, y],
		[x + w, y],
		[x, y + h],
		[x + w, y + h],
	].map(([px, py]) => px * ex + py * ey);
	return (Math.max(...along) - Math.min(...along)) * g.mmPerUnit;
}

function pointGraphic(sketch: SketchDocument, symbol: PointSymbol, buttonStyle: ButtonStyle): SymbolGraphic | null {
	const pt = sketch.points.get(symbol.pointId);
	if (!pt) return null;
	const at = v(pt);
	const dir = curveDirectionAt(sketch, symbol.curveId, at) ?? new V(1, 0);
	const out = new V(-dir.y, dir.x).scale(symbol.side ?? 1);
	const custom = sketch.customSymbols[symbol.type];
	if (custom) {
		if (symbol.type === 'notch') {
			// A notch drawn on the piece's side is drawn as it is for a notch into the piece and mirrored
			// across the edge for one pointing out; an older one turns the way the notch points (SYM-5).
			const outward = notchLook(symbol).direction === 'out';
			const towards = custom.pieceSide || !outward ? out.scale(-1) : out;
			const mirror = !!custom.pieceSide && outward;
			// A double or triple notch repeats the graphic side by side along the edge, as wide apart as it is.
			const count = symbol.count ?? 1;
			const gap = Math.max(NOTCH_GAP, customNotchWidth(custom));
			const g: SymbolGraphic = { paths: [], texts: [], extent: [] };
			for (let i = 0; i < count; i++) {
				const c = at.add(dir.scale((i - (count - 1) / 2) * gap));
				const one = drawCustomGraphic(custom, { at: down(c), dir: [towards.x, -towards.y], mirror });
				g.paths.push(...one.paths);
				g.texts.push(...one.texts);
				g.extent.push(...one.extent);
			}
			return g;
		}
		// Scissors point along the edge, buttons stand upright.
		const towards = symbol.type === 'scissors' ? (symbol.flip ? dir.scale(-1) : dir) : new V(1, 0);
		// A button's graphic scales with its diameter (SYM-14).
		const diameter = symbol.type === 'button' ? (symbol.diameter ?? 15) : undefined;
		return drawCustomGraphic(custom, { at: down(at), dir: [towards.x, -towards.y], diameter });
	}
	const g: SymbolGraphic = { paths: [], texts: [], extent: [down(at)] };
	if (symbol.type === 'button') {
		const r = (symbol.diameter ?? 15) / 2;
		const [x, y] = down(at);
		g.paths.push({
			d: `M${f(x - r)} ${f(y)} a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0 a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0 Z`,
		});
		if (buttonStyle === 'x') {
			const k = r * 0.45;
			g.paths.push({
				d: `M${f(x - k)} ${f(y - k)} L${f(x + k)} ${f(y + k)} M${f(x - k)} ${f(y + k)} L${f(x + k)} ${f(y - k)}`,
			});
		} else {
			const dot = Math.max(0.4, r * 0.12);
			for (const dx of [-r * 0.35, r * 0.35]) {
				g.paths.push({
					d: `M${f(x + dx - dot)} ${f(y)} a${f(dot)} ${f(dot)} 0 1 0 ${f(2 * dot)} 0 a${f(dot)} ${f(dot)} 0 1 0 ${f(-2 * dot)} 0 Z`,
					fill: true,
				});
			}
		}
		g.extent.push([x - r, y - r], [x + r, y + r]);
	} else if (symbol.type === 'notch') {
		const count = symbol.count ?? 1;
		for (let i = 0; i < count; i++) {
			const c = at.add(dir.scale((i - (count - 1) / 2) * NOTCH_GAP));
			const { shape, direction } = notchLook(symbol);
			const towards = direction === 'out' ? out : out.scale(-1);
			const tip = c.add(towards.scale(shape === 'slot' ? SLOT_LENGTH : NOTCH_DEPTH));
			if (shape === 'slit') {
				g.paths.push({ d: path([c, tip]) });
			} else if (shape === 'slot') {
				// Open at the edge: its two sides and its end.
				const half = dir.scale(SLOT_WIDTH / 2);
				g.paths.push({ d: path([c.add(half), tip.add(half), tip.sub(half), c.sub(half)]) });
			} else {
				g.paths.push({ d: path([c.add(dir.scale(NOTCH_HALF)), tip, c.sub(dir.scale(NOTCH_HALF))]) });
			}
			g.extent.push(down(tip));
		}
		g.extent.push(down(at.add(dir.scale(count * NOTCH_GAP))), down(at.sub(dir.scale(count * NOTCH_GAP))));
	} else {
		const along = symbol.flip ? dir.scale(-1) : dir;
		const side = new V(-along.y, along.x);
		// Two finger loops behind the point and two blades meeting ahead of it, along the line.
		const s = SCISSORS;
		const loop = (c: V) => {
			const r = s * 0.16;
			const [x, y] = down(c);
			return `M${f(x - r)} ${f(y)} a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0 a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0 Z`;
		};
		const pivot = at;
		const tip = at.add(along.scale(s * 0.55));
		const l1 = at.sub(along.scale(s * 0.35)).add(side.scale(s * 0.22));
		const l2 = at.sub(along.scale(s * 0.35)).sub(side.scale(s * 0.22));
		g.paths.push(
			{ d: loop(l1) },
			{ d: loop(l2) },
			{ d: path([l1, pivot, tip.add(side.scale(s * 0.05))]) },
			{ d: path([l2, pivot, tip.sub(side.scale(s * 0.05))]) }
		);
		g.extent.push(down(tip), down(l1), down(l2));
	}
	return g;
}

/** Point where the edge on one side meets the dart's axis once folded (SYM-9b). */
function capPoint(e: V, edgeDir: V, dartPoint: V, mid: V): V | null {
	// Folding the intake over the leg mirrors that side's edge across the leg.
	const leg = dartPoint.sub(e).normalize();
	const r = leg.scale(2 * edgeDir.dot(leg)).sub(edgeDir);
	const axis = mid.sub(dartPoint);
	const denom = r.x * axis.y - r.y * axis.x;
	if (Math.abs(denom) < 1e-9) return null;
	const w = dartPoint.sub(e);
	const t = (w.x * axis.y - w.y * axis.x) / denom;
	return t > 0 ? e.add(r.scale(t)) : null;
}

/** Direction of the edge leaving a dart's opening point, away from the dart. */
function edgeDirection(sketch: SketchDocument, edgeId: string | undefined, at: V, fallback: V): V {
	const line = edgeId ? sketch.lines.get(edgeId) : undefined;
	if (line) {
		const a = sketch.points.get(line.p1Id);
		const b = sketch.points.get(line.p2Id);
		if (a && b) {
			const far = v(a).sub(at).length() > v(b).sub(at).length() ? v(a) : v(b);
			const d = far.sub(at);
			if (d.length() > 1e-9) return d.normalize();
		}
	}
	// shortcut: a dart on a curve or on its own takes the edge as straight across the opening; follow the curve's tangent if curved edges need exact caps.
	return fallback;
}

function dartGraphic(sketch: SketchDocument, dart: DartSymbol): SymbolGraphic | null {
	const get = (id: string | undefined) => {
		const p = id ? sketch.points.get(id) : undefined;
		return p && v(p);
	};
	const { e1: e1Id, e2: e2Id, mid: midId, point: pointId, apex: apexId } = dart.points;
	const [e1, e2, mid, point, apex] = [get(e1Id), get(e2Id), get(midId), get(pointId), get(apexId)];
	if (!e1 || !e2 || !mid || !point || !apex) return null;
	const g: SymbolGraphic = { paths: [], texts: [], extent: [down(e1), down(e2)] };
	const across = e2.sub(e1);
	if (across.length() < 1e-9) return g;
	const u = across.normalize();
	// The press arrow sits on the intake, pointing to the pressed side (SYM-9a).
	const inward = (dart.double ? apex : point).sub(mid);
	const arrowAt = dart.double ? mid : mid.add(inward.normalize().scale(Math.min(6, inward.length() / 3)));
	const half = Math.min(across.length() / 2, 5);
	const sides = dart.fold === 'split' ? [u.scale(-1), u] : [dart.fold === 'a' ? u.scale(-1) : u];
	for (const s of sides) {
		const tip = arrowAt.add(s.scale(half));
		g.paths.push({ d: path([arrowAt, tip]) }, { d: arrowhead(tip, s), fill: true });
	}
	if (dart.double) return g;
	const ca = dart.fold !== 'b' ? capPoint(e1, edgeDirection(sketch, dart.edges?.a, e1, u.scale(-1)), point, mid) : null;
	const cb = dart.fold !== 'a' ? capPoint(e2, edgeDirection(sketch, dart.edges?.b, e2, u), point, mid) : null;
	const cap =
		dart.fold === 'a' && ca
			? [e1, ca, e2]
			: dart.fold === 'b' && cb
				? [e1, cb, e2]
				: ca && cb
					? [e1, ca, cb, e2]
					: [e1, e2];
	g.paths.push({ d: path(cap) });
	for (const c of cap) g.extent.push(down(c));
	return g;
}

export type ButtonStyle = 'dots' | 'x';

/** Project symbol settings (SYM-6). */
export interface SymbolSettings {
	buttonStyle: ButtonStyle;
}

const BUTTON_STYLE_KEY = 'sketcher.buttonStyle';

/** The user's default for new projects (SYM-6), from localStorage. */
export function loadPreferredSymbolSettings(): SymbolSettings {
	try {
		return { buttonStyle: localStorage.getItem(BUTTON_STYLE_KEY) === 'x' ? 'x' : 'dots' };
	} catch {
		return { buttonStyle: 'dots' };
	}
}

export function savePreferredSymbolSettings(settings: SymbolSettings): void {
	try {
		localStorage.setItem(BUTTON_STYLE_KEY, settings.buttonStyle);
	} catch {
		// Storage can be off; the project still keeps its setting.
	}
}

export function readSymbolSettings(raw: unknown): SymbolSettings {
	const style = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).buttonStyle : undefined;
	return style === 'x' || style === 'dots' ? { buttonStyle: style } : loadPreferredSymbolSettings();
}

/** A symbol's printed graphic, or null when its geometry is incomplete. */
export function symbolGraphic(
	sketch: SketchDocument,
	symbol: PatternSymbol,
	buttonStyle: ButtonStyle
): SymbolGraphic | null {
	if (isLineSymbol(symbol)) return lineGraphic(sketch, symbol);
	if (isPointSymbol(symbol)) return pointGraphic(sketch, symbol, buttonStyle);
	return dartGraphic(sketch, symbol);
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** SVG markup of every symbol not hidden, in mm with y down. */
export function symbolsMarkup(
	sketch: SketchDocument,
	options: {
		buttonStyle: ButtonStyle;
		hiddenIds?: ReadonlySet<string>;
		stroke: string;
		strokeWidth: number;
		/** Symbols whose geometry is selected get this class. */
		selectedClass?: string;
		/**
		 * A symbol's own color, from its anchors (its points and lines): given as `--size-color` with
		 * the class `is-sized`, so the stylesheet can still show it selected.
		 */
		colorOf?: (anchorIds: string[]) => string | undefined;
	}
): { markup: string; extent: Array<[number, number]> } {
	const parts: string[] = [];
	const extent: Array<[number, number]> = [];
	const selected = new Set([...sketch.selection.pointIds, ...sketch.selection.lineIds]);
	for (const symbol of sketch.symbols.values()) {
		const anchors = symbolAnchorIds(symbol);
		if (anchors.some(id => options.hiddenIds?.has(id))) continue;
		const g = symbolGraphic(sketch, symbol, options.buttonStyle);
		if (!g) continue;
		extent.push(...g.extent);
		const color = options.colorOf?.(anchors);
		const classes = [
			...(color ? ['is-sized'] : []),
			...(options.selectedClass && anchors.some(id => selected.has(id)) ? [options.selectedClass] : []),
		];
		const cls = `${classes.length ? ` class="${classes.join(' ')}"` : ''}${color ? ` style="--size-color: ${color}"` : ''}`;
		const shapes = g.paths
			.map(p =>
				p.fill
					? `<path d="${p.d}" fill="${options.stroke}" stroke="none"/>`
					: `<path d="${p.d}" fill="none" stroke="${options.stroke}" stroke-width="${options.strokeWidth}"${p.dash ? ` stroke-dasharray="${p.dash}"` : ''}/>`
			)
			.concat(
				g.texts.map(
					t =>
						`<text x="${t.x}" y="${t.y}" font-size="${t.size}" text-anchor="middle" dominant-baseline="central" fill="${options.stroke}"${t.angle ? ` transform="rotate(${t.angle} ${t.x} ${t.y})"` : ''}>${escape(t.text)}</text>`
				)
			)
			.join('');
		parts.push(`<g data-symbol="${symbol.id}" data-symbol-type="${symbol.type}"${cls}>${shapes}</g>`);
	}
	return { markup: parts.join(''), extent };
}

/** Adds a line symbol between two existing points; its line is construction so it prints only as the symbol. */
export function addLineSymbol(
	sketch: SketchDocument,
	type: LineSymbolType,
	p1Id: string,
	p2Id: string,
	options: Partial<Pick<LineSymbol, 'label' | 'keyhole' | 'side'>> = {}
): LineSymbol {
	const line = sketch.addLine(p1Id, p2Id, 'construction');
	const symbol: LineSymbol = { id: sketch.nextId('symbol'), type, lineId: line.id, ...options };
	sketch.pushHistory();
	sketch.symbols.set(symbol.id, symbol);
	sketch.notify();
	return symbol;
}

/** Adds a point symbol at an existing point, attached to the edge it sits on. */
export function addPointSymbol(
	sketch: SketchDocument,
	type: PointSymbolType,
	pointId: string,
	options: Partial<Omit<PointSymbol, 'id' | 'type' | 'pointId'>> = {}
): PointSymbol {
	const symbol: PointSymbol = { id: sketch.nextId('symbol'), type, pointId, ...options };
	if (type === 'notch') {
		symbol.count ??= 1;
		symbol.notchStyle ??= 'triangle';
		// A new notch points into the piece, whatever its shape; one with no direction saved (an
		// older file) reads as notchLook says.
		symbol.notchDirection ??= 'in';
		symbol.side ??= outSide(sketch, pointId, options.curveId);
	}
	sketch.pushHistory();
	sketch.symbols.set(symbol.id, symbol);
	sketch.notify();
	return symbol;
}

/** The side of the edge that faces away from the sketch's middle: out of the piece. */
function outSide(sketch: SketchDocument, pointId: string, curveId: string | undefined): 1 | -1 {
	const pt = sketch.points.get(pointId);
	const box = sketch.getBoundingBox();
	if (!pt || !box) return 1;
	const dir = curveDirectionAt(sketch, curveId, pt) ?? new V(1, 0);
	const center = v(box.min).add(box.max).scale(0.5);
	return new V(-dir.y, dir.x).dot(v(pt).sub(center)) >= 0 ? 1 : -1;
}

/** Default fold (SYM-9a): vertical darts toward the piece's center, horizontal darts downward. */
export function defaultFold(sketch: SketchDocument, e1: XY, e2: XY, axis: XY): 'a' | 'b' {
	if (Math.abs(axis.y) >= Math.abs(axis.x)) {
		const box = sketch.getBoundingBox();
		const cx = box ? (box.min.x + box.max.x) / 2 : 0;
		return Math.abs(e1.x - cx) <= Math.abs(e2.x - cx) ? 'a' : 'b';
	}
	return e1.y <= e2.y ? 'a' : 'b';
}

/**
 * Places a single-pointed dart (SYM-9). With edgeLineId the dart splits that line: the opening is
 * centered where the apex meets the edge square on, and the two remaining parts stay collinear.
 * Otherwise the opening is square to the axis at `at`. Returns null when the geometry is degenerate.
 */
export function addDart(
	sketch: SketchDocument,
	at: XY,
	apexAt: XY,
	intake: number,
	edgeLineId?: string
): DartSymbol | null {
	const edge = edgeLineId ? sketch.lines.get(edgeLineId) : undefined;
	const edgeP1 = edge && sketch.points.get(edge.p1Id);
	const edgeP2 = edge && sketch.points.get(edge.p2Id);
	const apexV = v(apexAt);
	let centre = v(at);
	let u: V;
	if (edge && edgeP1 && edgeP2) {
		const d = v(edgeP2).sub(v(edgeP1));
		if (d.length() < 1e-9) return null;
		u = d.normalize();
		// Equal legs on a straight edge put the opening square under the apex.
		centre = v(edgeP1).add(u.scale(apexV.sub(v(edgeP1)).dot(u)));
		const t = centre.sub(v(edgeP1)).dot(u);
		if (t - intake / 2 <= 1e-6 || t + intake / 2 >= d.length() - 1e-6) return null;
	} else {
		const axis = apexV.sub(centre);
		if (axis.length() < 1e-9) return null;
		u = new V(axis.y, -axis.x).normalize();
	}
	if (apexV.sub(centre).length() < 1e-6) return null;
	sketch.beginTransaction();
	const e1 = sketch.addPoint(centre.sub(u.scale(intake / 2)));
	const e2 = sketch.addPoint(centre.add(u.scale(intake / 2)));
	const mid = sketch.addPoint(centre);
	const apex = sketch.addPoint(apexV);
	const point = sketch.addPoint(apexV);
	const edges: DartSymbol['edges'] = {};
	if (edge && edgeP1 && edgeP2) {
		const lineType = edge.lineType;
		// shortcut: constraints on the split line are dropped with it; re-add them to the parts if needed.
		// Keep the edge's corners: they may belong to no other line.
		sketch.removeEntity(edge.id, new Set([edgeP1.id, edgeP2.id]));
		const a = sketch.addLine(edgeP1.id, e1.id, lineType);
		const b = sketch.addLine(e2.id, edgeP2.id, lineType);
		sketch.addCollinearConstraint(a.id, b.id);
		edges.a = a.id;
		edges.b = b.id;
	}
	const opening = sketch.addLine(e1.id, e2.id, 'construction');
	sketch.addMidpointConstraint(mid.id, opening.id);
	sketch.addDistanceConstraint(e1.id, e2.id, intake);
	// The axis to the tip guides the dart point; the dart itself is drawn from the point to the exit.
	const axisLine = sketch.addLine(mid.id, apex.id, 'construction');
	sketch.addPointOnLineConstraint(point.id, axisLine.id);
	sketch.addLine(mid.id, point.id, 'centerline');
	const leg1 = sketch.addLine(e1.id, point.id);
	const leg2 = sketch.addLine(e2.id, point.id);
	sketch.addEqualLengthConstraint(leg1.id, leg2.id);
	const dart: DartSymbol = {
		id: sketch.nextId('symbol'),
		type: 'dart',
		double: false,
		points: { e1: e1.id, e2: e2.id, mid: mid.id, apex: apex.id, point: point.id },
		...(edge && { edges }),
		fold: defaultFold(sketch, e1, e2, apexV.sub(centre)),
	};
	sketch.symbols.set(dart.id, dart);
	sketch.commitTransaction();
	sketch.notify();
	return dart;
}

/** Places a double-pointed (fisheye) dart between two apexes, `width` wide at the middle (SYM-9c). */
export function addDoubleDart(sketch: SketchDocument, apex1At: XY, apex2At: XY, width: number): DartSymbol | null {
	const a1 = v(apex1At);
	const a2 = v(apex2At);
	const axis = a2.sub(a1);
	if (axis.length() < 1e-6) return null;
	const u = new V(axis.y, -axis.x).normalize();
	const centre = a1.add(a2).scale(0.5);
	sketch.beginTransaction();
	const w1 = sketch.addPoint(centre.sub(u.scale(width / 2)));
	const w2 = sketch.addPoint(centre.add(u.scale(width / 2)));
	const mid = sketch.addPoint(centre);
	const apex = sketch.addPoint(a1);
	const apex2 = sketch.addPoint(a2);
	const point = sketch.addPoint(a1);
	const point2 = sketch.addPoint(a2);
	const middle = sketch.addLine(w1.id, w2.id, 'construction');
	sketch.addMidpointConstraint(mid.id, middle.id);
	sketch.addDistanceConstraint(w1.id, w2.id, width);
	const axisLine = sketch.addLine(apex.id, apex2.id, 'construction');
	sketch.addMidpointConstraint(mid.id, axisLine.id);
	sketch.addPointOnLineConstraint(point.id, axisLine.id);
	sketch.addPointOnLineConstraint(point2.id, axisLine.id);
	sketch.addLine(point.id, point2.id, 'centerline');
	const legs = [
		sketch.addLine(point.id, w1.id),
		sketch.addLine(point.id, w2.id),
		sketch.addLine(w1.id, point2.id),
		sketch.addLine(w2.id, point2.id),
	];
	sketch.addEqualLengthConstraint(legs[0].id, legs[1].id);
	sketch.addEqualLengthConstraint(legs[2].id, legs[3].id);
	const dart: DartSymbol = {
		id: sketch.nextId('symbol'),
		type: 'dart',
		double: true,
		points: { e1: w1.id, e2: w2.id, mid: mid.id, apex: apex.id, point: point.id, apex2: apex2.id, point2: point2.id },
		fold: defaultFold(sketch, w1, w2, axis),
	};
	sketch.symbols.set(dart.id, dart);
	sketch.commitTransaction();
	sketch.notify();
	return dart;
}

/** The points and lines a dart is built from (not the piece edges it splits). */
export function dartParts(sketch: SketchDocument, dart: DartSymbol): { pointIds: string[]; lineIds: string[] } {
	const pointIds = Object.values(dart.points).filter((id): id is string => !!id && sketch.points.has(id));
	const own = new Set(pointIds);
	const lineIds = [...sketch.lines.values()].filter(l => own.has(l.p1Id) && own.has(l.p2Id)).map(l => l.id);
	return { pointIds, lineIds };
}

/** Changes a symbol's options as an undoable edit. */
export function updateSymbol(sketch: SketchDocument, id: string, changes: Partial<PatternSymbol>): void {
	const symbol = sketch.symbols.get(id);
	if (!symbol) return;
	sketch.pushHistory();
	sketch.symbols.set(id, { ...symbol, ...changes } as PatternSymbol);
	sketch.notify();
}

/** Validates untrusted symbols (a file); unknown or malformed records are dropped. */
export function readSymbols(raw: unknown): PatternSymbol[] {
	if (!Array.isArray(raw)) return [];
	const str = (x: unknown) => typeof x === 'string' && x.length > 0;
	return raw.filter((s): s is PatternSymbol => {
		if (!s || typeof s !== 'object' || !str((s as PatternSymbol).id)) return false;
		const r = s as unknown as Record<string, unknown>;
		if (isLineSymbol(r as unknown as PatternSymbol)) return str(r.lineId);
		if (isPointSymbol(r as unknown as PatternSymbol)) return str(r.pointId);
		if (r.type !== 'dart' || !r.points || typeof r.points !== 'object') return false;
		const p = r.points as Record<string, unknown>;
		return ['e1', 'e2', 'mid', 'apex', 'point'].every(k => str(p[k])) && ['a', 'b', 'split'].includes(r.fold as string);
	});
}
