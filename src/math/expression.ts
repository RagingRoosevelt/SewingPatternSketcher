/**
 * Mathematical expression evaluator for 2D CAD parametric constraint solver.
 * Supports:
 * - Arithmetic operators: +, -, *, /, %, ^ (power)
 * - Unary operators: +, -
 * - Functions: sin, cos, tan, asin, acos, atan, atan2, sqrt, abs, round, floor, ceil, sign, min, max, deg, rad
 * - Constants: pi, e
 * - Unit suffixes: mm, cm, m, in, inch, inches, ft, foot, feet, yd, yard, yards, deg, rad; ' and " marks
 * - Fractions bind their unit (3/8in), mixed numbers (4 1/2in) and feet with inches (3' 4 1/2")
 * - Length tracking: bare numbers combined with lengths take an entry unit (resolveEntry)
 * - Variables / named parameters
 * - Safe recursive-descent parser (zero eval / zero Function constructor)
 * - Topological dependency sorting and cycle detection
 */

export const UNITS: Record<string, number> = {
	mm: 1,
	cm: 10,
	m: 1000,
	in: 25.4,
	inch: 25.4,
	inches: 25.4,
	ft: 304.8,
	foot: 304.8,
	feet: 304.8,
	yd: 914.4,
	yard: 914.4,
	yards: 914.4,
	deg: 1,
	rad: 180 / Math.PI,
};

export const CONSTANTS: Record<string, number> = {
	pi: Math.PI,
	e: Math.E,
};

export const RESERVED_WORDS = new Set([
	'pi',
	'e',
	'sin',
	'cos',
	'tan',
	'asin',
	'acos',
	'atan',
	'atan2',
	'sqrt',
	'abs',
	'round',
	'floor',
	'ceil',
	'sign',
	'min',
	'max',
	'deg',
	'rad',
	'mm',
	'cm',
	'm',
	'in',
	'inch',
	'inches',
	'ft',
	'foot',
	'feet',
	'yd',
	'yard',
	'yards',
]);

export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft' | 'yd';

/** Canonical length unit of each length unit name; other units (deg, rad) are not lengths. */
const LENGTH_UNIT_NAMES: Record<string, LengthUnit> = {
	mm: 'mm',
	cm: 'cm',
	m: 'm',
	in: 'in',
	inch: 'in',
	inches: 'in',
	'"': 'in',
	ft: 'ft',
	foot: 'ft',
	feet: 'ft',
	"'": 'ft',
	yd: 'yd',
	yard: 'yd',
	yards: 'yd',
};

type TokenType =
	| 'NUMBER'
	| 'IDENT'
	| 'PLUS'
	| 'MINUS'
	| 'STAR'
	| 'SLASH'
	| 'PERCENT'
	| 'CARET'
	| 'LPAREN'
	| 'RPAREN'
	| 'COMMA'
	| 'EOF';

interface Token {
	type: TokenType;
	value?: any;
	pos: number;
	/** Index just past the token's source text. */
	end: number;
	/** Canonical length unit attached to a NUMBER. */
	unit?: LengthUnit;
	/** A NUMBER that is a unit-free literal. */
	bare?: boolean;
}

const SINGLE_CHAR_TOKENS: Record<string, TokenType> = {
	'+': 'PLUS',
	'-': 'MINUS',
	'*': 'STAR',
	'/': 'SLASH',
	'%': 'PERCENT',
	'^': 'CARET',
	'(': 'LPAREN',
	')': 'RPAREN',
	',': 'COMMA',
};

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

const UNARY_FUNCTIONS: Record<string, (x: number, pos: number) => number> = {
	sin: x => Math.sin(toRad(x)),
	cos: x => Math.cos(toRad(x)),
	tan: x => Math.tan(toRad(x)),
	asin: (x, pos) => {
		if (x < -1 || x > 1) throw new Error(`asin argument out of range [-1, 1] at index ${pos}`);
		return toDeg(Math.asin(x));
	},
	acos: (x, pos) => {
		if (x < -1 || x > 1) throw new Error(`acos argument out of range [-1, 1] at index ${pos}`);
		return toDeg(Math.acos(x));
	},
	atan: x => toDeg(Math.atan(x)),
	deg: toDeg,
	rad: toRad,
	sqrt: (x, pos) => {
		if (x < 0) throw new Error(`Square root of negative number at index ${pos}`);
		return Math.sqrt(x);
	},
	abs: Math.abs,
	round: Math.round,
	floor: Math.floor,
	ceil: Math.ceil,
	sign: Math.sign,
};

export class Lexer {
	private src: string;
	private pos = 0;

	constructor(src: string) {
		this.src = src;
	}

	tokenize(): Token[] {
		const tokens: Token[] = [];
		while (this.pos < this.src.length) {
			const ch = this.src[this.pos];

			if (/\s/.test(ch)) {
				this.pos++;
				continue;
			}

			// Numbers: digits, optionally with decimal point (period or comma if followed by digit)
			if (
				/\d/.test(ch) ||
				(ch === '.' && this.pos + 1 < this.src.length && /\d/.test(this.src[this.pos + 1])) ||
				(ch === ',' && this.pos + 1 < this.src.length && /\d/.test(this.src[this.pos + 1]))
			) {
				const startPos = this.pos;
				let numStr = '';
				let hasDot = false;

				while (this.pos < this.src.length) {
					const c = this.src[this.pos];
					if (/\d/.test(c)) {
						numStr += c;
						this.pos++;
					} else if (c === '.' && !hasDot) {
						hasDot = true;
						numStr += '.';
						this.pos++;
					} else if (c === ',' && !hasDot && this.pos + 1 < this.src.length && /\d/.test(this.src[this.pos + 1])) {
						hasDot = true;
						numStr += '.';
						this.pos++;
					} else {
						break;
					}
				}

				// Scientific notation: e+2, e-3, e4
				if (this.pos < this.src.length && (this.src[this.pos] === 'e' || this.src[this.pos] === 'E')) {
					const nextChar = this.pos + 1 < this.src.length ? this.src[this.pos + 1] : '';
					if (/\d/.test(nextChar) || nextChar === '+' || nextChar === '-') {
						numStr += 'e';
						this.pos++;
						if (this.src[this.pos] === '+' || this.src[this.pos] === '-') {
							numStr += this.src[this.pos];
							this.pos++;
						}
						while (this.pos < this.src.length && /\d/.test(this.src[this.pos])) {
							numStr += this.src[this.pos];
							this.pos++;
						}
					}
				}

				let val = parseFloat(numStr);

				// An integer may start a mixed number (4 1/2) or a fraction (3/8); either takes the unit that follows.
				if (/^\d+$/.test(numStr)) {
					const rest = this.src.slice(this.pos);
					const fraction = rest.match(/^( +\d+)?\/(\d+)(?![\d.,]|[eE][-+\d])/);
					const mixed = rest.match(/^ +(\d+)\/(\d+)(?![\d.,]|[eE][-+\d])/);
					if (mixed && Number(mixed[2]) !== 0) {
						val += Number(mixed[1]) / Number(mixed[2]);
						this.pos += mixed[0].length;
					} else if (fraction && !fraction[1] && Number(fraction[2]) !== 0) {
						val /= Number(fraction[2]);
						this.pos += fraction[0].length;
					}
				}

				// Check if immediately followed by a unit (e.g. 10mm, 2in, 90deg, 3', 4")
				let unit: LengthUnit | undefined;
				let hasUnit = false;
				const mark = this.src[this.pos];
				if (mark === "'" || mark === '"') {
					val *= mark === "'" ? UNITS.ft : UNITS.in;
					unit = LENGTH_UNIT_NAMES[mark];
					hasUnit = true;
					this.pos++;
				} else {
					const unitStart = this.pos;
					while (this.pos < this.src.length && /[a-zA-Z]/.test(this.src[this.pos])) {
						this.pos++;
					}
					const potentialUnit = this.src.slice(unitStart, this.pos).toLowerCase();
					if (potentialUnit && potentialUnit in UNITS) {
						val *= UNITS[potentialUnit];
						unit = LENGTH_UNIT_NAMES[potentialUnit];
						hasUnit = true;
					} else {
						// Rewind if not a recognized unit
						this.pos = unitStart;
					}
				}
				tokens.push({ type: 'NUMBER', value: val, pos: startPos, end: this.pos, unit, bare: !hasUnit });
				continue;
			}

			// Identifiers (variable names, functions, units, constants)
			if (/[a-zA-Z_]/.test(ch)) {
				const startPos = this.pos;
				while (this.pos < this.src.length && /[a-zA-Z0-9_]/.test(this.src[this.pos])) {
					this.pos++;
				}
				const ident = this.src.slice(startPos, this.pos);
				tokens.push({ type: 'IDENT', value: ident, pos: startPos, end: this.pos });
				continue;
			}

			if (Object.hasOwn(SINGLE_CHAR_TOKENS, ch)) {
				tokens.push({ type: SINGLE_CHAR_TOKENS[ch], pos: this.pos, end: ++this.pos });
				continue;
			}
			throw new Error(`Unexpected character '${ch}' at index ${this.pos}`);
		}

		tokens.push({ type: 'EOF', pos: this.pos, end: this.pos });
		return tokens;
	}
}

export type VariableLookup = Map<string, number> | Record<string, number> | ((name: string) => number | undefined);

/**
 * A value with its length dimension (0 for a pure number, 1 for a length, 2 for an area) and the
 * source span it was parsed from.
 */
interface Quantity {
	v: number;
	d: number;
	start: number;
	end: number;
	/** A unit-free numeric literal (with an optional sign), so a unit can be appended to it. */
	literal: boolean;
}

export interface ParserOptions {
	/** Millimeters per entry unit: what a bare number means where a length is needed. Default 1. */
	entryFactor?: number;
	/** Length dimension of each variable; unknown variables are pure numbers. */
	dimensions?: ReadonlyMap<string, number>;
}

/** A bare-number span that took the entry unit, so a commit can write the unit in. */
export interface Promotion {
	start: number;
	end: number;
	literal: boolean;
	dimension: number;
}

export class ExpressionParser {
	private tokens: Token[] = [];
	private idx = 0;
	private lookup?: VariableLookup;
	private referencedVars = new Set<string>();
	private entryFactor: number;
	private dimensions?: ReadonlyMap<string, number>;
	readonly promotions: Promotion[] = [];

	constructor(tokens: Token[], lookup?: VariableLookup, options: ParserOptions = {}) {
		this.tokens = tokens;
		this.lookup = lookup;
		this.entryFactor = options.entryFactor ?? 1;
		this.dimensions = options.dimensions;
	}

	getReferencedVariables(): Set<string> {
		return this.referencedVars;
	}

	parse(): number {
		return this.parseQuantity().v;
	}

	parseQuantity(): Quantity {
		this.idx = 0;
		if (this.current().type === 'EOF') {
			throw new Error('Empty expression');
		}
		const res = this.parseExpression();
		if (this.current().type !== 'EOF') {
			throw new Error(`Unexpected token '${this.tokenToString(this.current())}' at index ${this.current().pos}`);
		}
		if (!Number.isFinite(res.v)) {
			throw new Error('Expression resulted in non-finite value');
		}
		return res;
	}

	/** Gives a pure number the entry unit raised to the dimension it is combined with. */
	promote(q: Quantity, dimension: number): Quantity {
		if (q.d !== 0 || dimension === 0) return q;
		this.promotions.push({ start: q.start, end: q.end, literal: q.literal, dimension });
		return { ...q, v: q.v * this.entryFactor ** dimension, d: dimension, literal: false };
	}

	/** Makes two operands of a sum (or min/max) agree: a pure number takes the other's dimension. */
	private match(a: Quantity, b: Quantity): [Quantity, Quantity] {
		return [this.promote(a, b.d), this.promote(b, a.d)];
	}

	private current(): Token {
		return this.tokens[this.idx] ?? { type: 'EOF', pos: this.tokens.length, end: this.tokens.length };
	}

	private peekNext(): Token {
		return this.tokens[this.idx + 1] ?? { type: 'EOF', pos: this.tokens.length, end: this.tokens.length };
	}

	private consume(type?: TokenType): Token {
		const tok = this.current();
		if (type && tok.type !== type) {
			throw new Error(`Expected '${type}', found '${this.tokenToString(tok)}' at index ${tok.pos}`);
		}
		this.idx++;
		return tok;
	}

	private tokenToString(tok: Token): string {
		if (tok.value !== undefined) return String(tok.value);
		return tok.type;
	}

	private span(a: Quantity, b: Quantity, v: number, d: number): Quantity {
		return { v, d, start: a.start, end: b.end, literal: false };
	}

	private parseExpression(): Quantity {
		return this.parseAddition();
	}

	private parseAddition(): Quantity {
		let left = this.parseMultiplication();
		while (this.current().type === 'PLUS' || this.current().type === 'MINUS') {
			const op = this.consume().type;
			const [a, b] = this.match(left, this.parseMultiplication());
			left = this.span(a, b, op === 'PLUS' ? a.v + b.v : a.v - b.v, a.d);
		}
		return left;
	}

	private parseMultiplication(): Quantity {
		let left = this.parsePower();
		while (this.current().type === 'STAR' || this.current().type === 'SLASH' || this.current().type === 'PERCENT') {
			const op = this.consume().type;
			const right = this.parsePower();
			if (op === 'STAR') {
				left = this.span(left, right, left.v * right.v, left.d + right.d);
			} else if (op === 'SLASH') {
				if (Math.abs(right.v) < 1e-12) {
					throw new Error('Division by zero');
				}
				left = this.span(left, right, left.v / right.v, left.d - right.d);
			} else {
				if (Math.abs(right.v) < 1e-12) {
					throw new Error('Modulo by zero');
				}
				const [a, b] = this.match(left, right);
				left = this.span(a, b, a.v % b.v, a.d);
			}
		}
		return left;
	}

	private parsePower(): Quantity {
		const left = this.parseUnary();
		if (this.current().type === 'CARET') {
			this.consume();
			const right = this.parsePower(); // Right-associative
			return this.span(left, right, Math.pow(left.v, right.v), right.d === 0 ? left.d * right.v : left.d);
		}
		return left;
	}

	private parseUnary(): Quantity {
		const tok = this.current();
		if (tok.type === 'PLUS' || tok.type === 'MINUS') {
			this.consume();
			const q = this.parseUnary();
			return { ...q, v: tok.type === 'MINUS' ? -q.v : q.v, start: tok.pos };
		}
		return this.parsePrimary();
	}

	private applyTrailingUnit(q: Quantity): Quantity {
		if (this.current().type === 'IDENT') {
			const nextIdent = String(this.current().value).toLowerCase();
			if (nextIdent in UNITS && this.peekNext().type !== 'LPAREN') {
				const tok = this.consume();
				const d = nextIdent in LENGTH_UNIT_NAMES ? q.d + 1 : q.d;
				return { v: q.v * UNITS[nextIdent], d, start: q.start, end: tok.end, literal: false };
			}
		}
		return q;
	}

	/** A NUMBER token with any unit name after it, and the canonical length unit it ends with. */
	private parseNumber(): { q: Quantity; unit?: LengthUnit } {
		const tok = this.consume('NUMBER');
		const number: Quantity = {
			v: tok.value as number,
			d: tok.unit ? 1 : 0,
			start: tok.pos,
			end: tok.end,
			literal: tok.bare === true,
		};
		const next = this.current();
		const trailing = next.type === 'IDENT' ? LENGTH_UNIT_NAMES[String(next.value).toLowerCase()] : undefined;
		const q = this.applyTrailingUnit(number);
		return { q, unit: tok.unit ?? (q !== number ? trailing : undefined) };
	}

	private parsePrimary(): Quantity {
		const tok = this.current();

		if (tok.type === 'NUMBER') {
			const { q, unit } = this.parseNumber();
			// Feet followed directly by inches is one length: 3' 4 1/2" or 3ft 4in.
			if (unit === 'ft' && this.current().type === 'NUMBER') {
				const resume = this.idx;
				const inches = this.parseNumber();
				if (inches.unit === 'in') return this.span(q, inches.q, q.v + inches.q.v, 1);
				this.idx = resume;
			}
			return q;
		}

		if (tok.type === 'LPAREN') {
			this.consume('LPAREN');
			const val = this.parseExpression();
			const close = this.consume('RPAREN');
			return this.applyTrailingUnit({ ...val, start: tok.pos, end: close.end, literal: false });
		}

		if (tok.type === 'IDENT') {
			const rawIdent = String(tok.value);
			const lowerIdent = rawIdent.toLowerCase();
			this.consume('IDENT');

			// Function call: func(...)
			if (this.current().type === 'LPAREN') {
				this.consume('LPAREN');
				const args: Quantity[] = [];
				if (this.current().type !== 'RPAREN') {
					args.push(this.parseExpression());
					while (this.current().type === 'COMMA') {
						this.consume('COMMA');
						args.push(this.parseExpression());
					}
				}
				const close = this.consume('RPAREN');
				const { v, d } = this.executeFunction(lowerIdent, args, tok.pos);
				return { v, d, start: tok.pos, end: close.end, literal: false };
			}

			// Constants
			if (lowerIdent in CONSTANTS) {
				return { v: CONSTANTS[lowerIdent], d: 0, start: tok.pos, end: tok.end, literal: false };
			}

			// Variable reference
			this.referencedVars.add(rawIdent);

			let val: number | undefined;
			if (this.lookup) {
				if (typeof this.lookup === 'function') {
					val = this.lookup(rawIdent);
					if (val === undefined && rawIdent !== lowerIdent) {
						val = this.lookup(lowerIdent);
					}
				} else if (this.lookup instanceof Map) {
					val = this.lookup.get(rawIdent) ?? this.lookup.get(lowerIdent);
				} else {
					val =
						(this.lookup as Record<string, number>)[rawIdent] ?? (this.lookup as Record<string, number>)[lowerIdent];
				}
			}

			if (val === undefined || Number.isNaN(val)) {
				throw new Error(`Unknown parameter '${rawIdent}' at index ${tok.pos}`);
			}

			const d = this.dimensions?.get(rawIdent) ?? this.dimensions?.get(lowerIdent) ?? 0;
			return this.applyTrailingUnit({ v: val, d, start: tok.pos, end: tok.end, literal: false });
		}

		throw new Error(`Unexpected token '${this.tokenToString(tok)}' at index ${tok.pos}`);
	}

	private executeFunction(fnName: string, args: Quantity[], pos: number): { v: number; d: number } {
		if (Object.hasOwn(UNARY_FUNCTIONS, fnName)) {
			if (args.length !== 1) throw new Error(`${fnName}() takes 1 argument at index ${pos}`);
			const [x] = args;
			const d = fnName === 'sqrt' ? x.d / 2 : ['abs', 'round', 'floor', 'ceil'].includes(fnName) ? x.d : 0;
			return { v: UNARY_FUNCTIONS[fnName](x.v, pos), d };
		}
		if (fnName === 'atan2') {
			if (args.length !== 2) throw new Error(`atan2() takes 2 arguments at index ${pos}`);
			const [y, x] = this.match(args[0], args[1]);
			return { v: toDeg(Math.atan2(y.v, x.v)), d: 0 };
		}
		if (fnName === 'min' || fnName === 'max') {
			if (args.length < 1) throw new Error(`${fnName}() takes at least 1 argument at index ${pos}`);
			const d = args.find(arg => arg.d !== 0)?.d ?? 0;
			const values = args.map(arg => this.promote(arg, d).v);
			return { v: fnName === 'min' ? Math.min(...values) : Math.max(...values), d };
		}
		throw new Error(`Unknown function '${fnName}()' at index ${pos}`);
	}
}

/**
 * Evaluates an arithmetic / algebraic expression in string form.
 */
export function evaluateExpression(expr: string, scope?: VariableLookup): number {
	const trimmed = expr.trim();
	if (!trimmed) {
		throw new Error('Expression is empty');
	}
	const lexer = new Lexer(trimmed);
	const tokens = lexer.tokenize();
	const parser = new ExpressionParser(tokens, scope);
	return parser.parse();
}

export interface EntryOptions {
	/** The unit a bare number means: the display unit when the value was typed. */
	unit: LengthUnit;
	/** 'length' when the result must be a length, so a pure-number result takes the unit too. */
	kind: 'length' | 'scalar';
	/** Length dimension of each parameter (evaluateParameterGraph). */
	dimensions?: ReadonlyMap<string, number>;
}

export interface EntryResult {
	isValid: boolean;
	/** Millimeters for a length. */
	value?: number;
	/** The input with the entry unit written into every bare number that took it. */
	text?: string;
	error?: string;
	referencedVars: string[];
}

/** True when the parenthesis opening the text closes at its end. */
function isWrapped(text: string): boolean {
	if (!text.startsWith('(')) return false;
	let depth = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '(') depth++;
		else if (text[i] === ')' && --depth === 0) return i === text.length - 1;
	}
	return false;
}

function writeUnits(text: string, promotions: readonly Promotion[], unit: LengthUnit): string {
	const edits: Array<{ pos: number; insert: string; size: number }> = [];
	for (const { start, end, literal, dimension } of promotions) {
		const span = text.slice(start, end);
		if (dimension === 1 && (literal || isWrapped(span))) {
			edits.push({ pos: end, insert: ` ${unit}`, size: end - start });
		} else {
			edits.push({ pos: start, insert: '(', size: end - start });
			const scale = dimension === 1 ? ` ${unit}` : ` * (1 ${unit})^${dimension}`;
			edits.push({ pos: end, insert: `)${scale}`, size: end - start });
		}
	}
	// From the end; at one position, wider spans first so inner closing text ends up before outer.
	edits.sort((a, b) => b.pos - a.pos || b.size - a.size);
	let out = text;
	for (const { pos, insert } of edits) out = out.slice(0, pos) + insert + out.slice(pos);
	return out;
}

/**
 * Evaluates typed input: a bare number combined with a length (or, for a length entry, standing
 * alone) is in the entry unit. The returned text has that unit written in, so it keeps its meaning
 * when the display unit changes: in inches, `waist/4 + 1` becomes `waist/4 + 1 in` and `5` becomes `5 in`.
 */
export function resolveEntry(expr: string, scope: VariableLookup | undefined, options: EntryOptions): EntryResult {
	const trimmed = expr.trim();
	if (!trimmed) return { isValid: false, error: 'Empty expression', referencedVars: [] };
	try {
		const parser = new ExpressionParser(new Lexer(trimmed).tokenize(), scope, {
			entryFactor: UNITS[options.unit],
			dimensions: options.dimensions,
		});
		let q = parser.parseQuantity();
		if (options.kind === 'length') q = parser.promote(q, 1);
		return {
			isValid: true,
			value: q.v,
			// A bare number in saved text already means millimeters.
			text: options.unit === 'mm' ? trimmed : writeUnits(trimmed, parser.promotions, options.unit),
			referencedVars: Array.from(parser.getReferencedVariables()),
		};
	} catch (err) {
		return { isValid: false, error: err instanceof Error ? err.message : String(err), referencedVars: [] };
	}
}

/** True when the expression uses parameters, as opposed to a plain quantity such as `5 1/2 in`. */
export function isFormula(expr: string | undefined): boolean {
	if (!expr) return false;
	try {
		return extractVariables(expr).size > 0;
	} catch {
		return true;
	}
}

/**
 * Safely evaluates an expression and returns result or detailed error.
 */
export function validateExpression(
	expr: string,
	scope?: VariableLookup
): { isValid: boolean; value?: number; error?: string; referencedVars: string[] } {
	const trimmed = expr.trim();
	if (!trimmed) {
		return { isValid: false, error: 'Empty expression', referencedVars: [] };
	}
	try {
		const lexer = new Lexer(trimmed);
		const tokens = lexer.tokenize();
		const parser = new ExpressionParser(tokens, scope);
		const val = parser.parse();
		return {
			isValid: true,
			value: val,
			referencedVars: Array.from(parser.getReferencedVariables()),
		};
	} catch (err) {
		// Even if execution failed (e.g. variable lookup), attempt to extract variables
		let vars: string[] = [];
		try {
			vars = Array.from(extractVariables(expr));
		} catch {
			// ignore
		}
		return {
			isValid: false,
			error: err instanceof Error ? err.message : String(err),
			referencedVars: vars,
		};
	}
}

/**
 * Extracts all variable names referenced in the expression without evaluating them.
 */
export function extractVariables(expr: string): Set<string> {
	const trimmed = expr.trim();
	if (!trimmed) return new Set();
	const lexer = new Lexer(trimmed);
	const tokens = lexer.tokenize();
	// Dummy lookup returning 1 for everything to trace identifiers
	const parser = new ExpressionParser(tokens, () => 1);
	try {
		parser.parse();
	} catch {
		// Ignore evaluation errors, we only care about referenced variables collected before failure
	}
	return parser.getReferencedVariables();
}

/**
 * Parameter definition for the parametric solver document.
 */
export interface SketchParameter {
	id: string;
	name: string;
	expression: string;
	value: number;
	comment?: string;
	/** Per-size expressions by size id (SIZ-7); expression holds the active size's one. */
	sizeExpressions?: Record<string, string>;
}

/**
 * Result of evaluating parameter dependency graph.
 */
export interface ParameterGraphResult {
	values: Map<string, number>;
	/** Length dimension of each parameter's value: 0 for a pure number, 1 for a length. */
	dimensions: Map<string, number>;
	errors: Map<string, string>;
	order: string[];
}

type ParameterExpression = Pick<SketchParameter, 'name' | 'expression'>;

/**
 * Evaluates all parameters in topological dependency order and detects circular dependencies.
 */
export function evaluateParameterGraph(
	parameters: ReadonlyMap<string, ParameterExpression> | ParameterExpression[]
): ParameterGraphResult {
	const paramList = Array.isArray(parameters) ? parameters : Array.from(parameters.values());
	const paramMap = new Map<string, ParameterExpression>();
	for (const p of paramList) {
		paramMap.set(p.name, p);
	}

	const adj = new Map<string, Set<string>>();
	for (const p of paramList) {
		try {
			adj.set(p.name, extractVariables(p.expression));
		} catch {
			// The evaluation below reports invalid syntax for this parameter.
		}
	}

	const values = new Map<string, number>();
	const dimensions = new Map<string, number>();
	const errors = new Map<string, string>();
	const order: string[] = [];

	// DFS cycle detection and topological sorting
	// 0: unvisited, 1: visiting (in stack), 2: visited
	const state = new Map<string, number>();
	const hasCycle = new Set<string>();

	function dfs(node: string, path: string[]): boolean {
		state.set(node, 1);
		path.push(node);

		const deps = adj.get(node) || new Set();
		for (const dep of deps) {
			if (!paramMap.has(dep)) {
				// Dependency is not a known parameter
				continue;
			}
			const depState = state.get(dep) || 0;
			if (depState === 1) {
				// Cycle found!
				const cycleIndex = path.indexOf(dep);
				const cyclePath = path.slice(cycleIndex).concat(dep).join(' -> ');
				errors.set(node, `Cyclic dependency: ${cyclePath}`);
				hasCycle.add(node);
				hasCycle.add(dep);
				return false;
			}
			if (depState === 0) {
				if (!dfs(dep, path)) {
					hasCycle.add(node);
					return false;
				}
			}
		}

		path.pop();
		state.set(node, 2);
		order.push(node);
		return true;
	}

	for (const p of paramList) {
		if ((state.get(p.name) || 0) === 0) {
			dfs(p.name, []);
		}
	}

	// Now evaluate in topological order
	for (const name of order) {
		if (hasCycle.has(name)) {
			if (!errors.has(name)) {
				errors.set(name, 'Depends on parameter with cyclic reference');
			}
			continue;
		}

		const p = paramMap.get(name)!;
		try {
			const trimmed = p.expression.trim();
			if (!trimmed) throw new Error('Expression is empty');
			const q = new ExpressionParser(new Lexer(trimmed).tokenize(), values, { dimensions }).parseQuantity();
			values.set(name, q.v);
			dimensions.set(name, q.d);
		} catch (err) {
			errors.set(name, err instanceof Error ? err.message : String(err));
		}
	}

	return { values, dimensions, errors, order };
}

/**
 * Checks if a parameter name is valid and not reserved.
 */
export function isValidParameterName(name: string): { isValid: boolean; error?: string } {
	const trimmed = name.trim();
	if (!trimmed) {
		return { isValid: false, error: 'Parameter name cannot be empty' };
	}
	if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmed)) {
		return {
			isValid: false,
			error:
				'Parameter name must start with a letter or underscore, and contain only letters, numbers, and underscores',
		};
	}
	if (RESERVED_WORDS.has(trimmed.toLowerCase())) {
		return {
			isValid: false,
			error: `'${trimmed}' is a reserved keyword or unit name`,
		};
	}
	return { isValid: true };
}

/**
 * Parses a string that may contain either a raw number or a mathematical expression,
 * returning the evaluated finite number or fallback.
 */
export function parseNumericOrExpression(text: string, fallback: number, scope?: VariableLookup): number {
	const trimmed = text.trim();
	if (!trimmed) return fallback;
	try {
		const val = evaluateExpression(trimmed, scope);
		if (Number.isFinite(val)) return val;
	} catch {
		const num = parseFloat(trimmed.replace(',', '.'));
		if (Number.isFinite(num)) return num;
	}
	return fallback;
}

/**
 * Safely replaces a parameter identifier in an expression string when a parameter is renamed.
 */
export function renameParameterInExpression(expr: string, oldName: string, newName: string): string {
	return renameParametersInExpression(expr, new Map([[oldName, newName]]));
}

export function renameParametersInExpression(expr: string, renames: ReadonlyMap<string, string>): string {
	return expr.replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g, name => renames.get(name) ?? name);
}

/**
 * Returns trimmed expression string if text represents a formula or variable expression
 * (i.e. valid and not a plain numeric literal). Returns undefined if invalid or plain number.
 */
export function getExpressionIfValid(text: string, scope?: VariableLookup): string | undefined {
	const trimmed = text.trim();
	if (!trimmed) return undefined;
	const res = validateExpression(trimmed, scope);
	if (!res.isValid || res.value === undefined || !isFinite(res.value)) {
		return undefined;
	}
	if (res.referencedVars.length > 0 || isNaN(Number(trimmed.replace(',', '.')))) {
		return trimmed;
	}
	return undefined;
}
