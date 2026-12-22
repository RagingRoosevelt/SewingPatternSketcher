import { UNITS, type LengthUnit } from '../math/expression';

export const LENGTH_UNITS: ReadonlyArray<{ id: LengthUnit; label: string }> = [
	{ id: 'in', label: 'Inches' },
	{ id: 'ft', label: 'Feet' },
	{ id: 'yd', label: 'Yards' },
	{ id: 'mm', label: 'Millimeters' },
	{ id: 'cm', label: 'Centimeters' },
	{ id: 'm', label: 'Meters' },
];
export const FRACTION_DENOMINATORS = [4, 8, 16, 32] as const;

/** How lengths are shown and what a typed bare number means. Saved with the sketch. */
export interface DisplaySettings {
	unit: LengthUnit;
	/** Decimal places in decimal formats; trailing zeros are dropped. */
	decimalPlaces: number;
	/** Inch display only. */
	inchFormat: 'decimal' | 'fractional';
	/** Feet display only. */
	feetFormat: 'decimal' | 'feet_inches';
	/** Fractional formats round to 1/this inch. */
	fractionDenominator: (typeof FRACTION_DENOMINATORS)[number];
}

/** Files saved before display settings existed, and sketches made in code, are in millimeters. */
export const DEFAULT_DISPLAY_SETTINGS: Readonly<DisplaySettings> = Object.freeze({
	unit: 'mm',
	decimalPlaces: 3,
	inchFormat: 'decimal',
	feetFormat: 'decimal',
	fractionDenominator: 16,
});
export const MAX_DECIMAL_PLACES = 6;

/** Validates untrusted settings (a file, localStorage); invalid fields take their defaults. */
export function readDisplaySettings(
	raw: unknown,
	defaults: DisplaySettings = DEFAULT_DISPLAY_SETTINGS
): DisplaySettings {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const decimals = r.decimalPlaces;
	return {
		unit: LENGTH_UNITS.some(({ id }) => id === r.unit) ? (r.unit as LengthUnit) : defaults.unit,
		decimalPlaces:
			Number.isInteger(decimals) && (decimals as number) >= 0 && (decimals as number) <= MAX_DECIMAL_PLACES
				? (decimals as number)
				: defaults.decimalPlaces,
		inchFormat: r.inchFormat === 'decimal' || r.inchFormat === 'fractional' ? r.inchFormat : defaults.inchFormat,
		feetFormat: r.feetFormat === 'decimal' || r.feetFormat === 'feet_inches' ? r.feetFormat : defaults.feetFormat,
		fractionDenominator: FRACTION_DENOMINATORS.includes(r.fractionDenominator as never)
			? (r.fractionDenominator as DisplaySettings['fractionDenominator'])
			: defaults.fractionDenominator,
	};
}

// One sketch is open at a time; SketchDocument.setDisplaySettings keeps this in step with it.
let current: DisplaySettings = { ...DEFAULT_DISPLAY_SETTINGS };

export function getDisplaySettings(): Readonly<DisplaySettings> {
	return current;
}

export function setCurrentDisplaySettings(settings: DisplaySettings): void {
	current = { ...settings };
}

export function isFractionalDisplay(s: Readonly<DisplaySettings> = current): boolean {
	return (s.unit === 'in' && s.inchFormat === 'fractional') || (s.unit === 'ft' && s.feetFormat === 'feet_inches');
}

// shortcut: field configs mark a length field with unit 'mm'; give fields a kind if more unit types appear.
export function isLengthField(unit: string | undefined): boolean {
	return unit === 'mm';
}

/** The unit name shown beside a length field: none when the value carries its own ' and " marks. */
export function lengthSuffix(s: Readonly<DisplaySettings> = current): string {
	return isFractionalDisplay(s) ? '' : s.unit;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Whole inches and a reduced fraction, from a count of 1/denominator inches. */
function inchesText(count: number, denominator: number): string {
	const whole = Math.floor(count / denominator);
	const num = count % denominator;
	if (!num) return `${whole}"`;
	const g = gcd(num, denominator);
	const fraction = `${num / g}/${denominator / g}`;
	return whole ? `${whole} ${fraction}"` : `${fraction}"`;
}

/** A length in millimeters, as the display settings show it. The text reads back as the same length. */
export function formatLength(mm: number, s: Readonly<DisplaySettings> = current): string {
	if (!Number.isFinite(mm)) return String(mm);
	if (isFractionalDisplay(s)) {
		const count = Math.round((Math.abs(mm) / UNITS.in) * s.fractionDenominator);
		const sign = count && mm < 0 ? '-' : '';
		if (s.unit === 'in') return sign + inchesText(count, s.fractionDenominator);
		const perFoot = 12 * s.fractionDenominator;
		const feet = Math.floor(count / perFoot);
		const inches = inchesText(count - feet * perFoot, s.fractionDenominator);
		return sign + (feet ? `${feet}' ${inches}` : inches);
	}
	const value = Number((mm / UNITS[s.unit]).toFixed(s.decimalPlaces));
	return String(value === 0 ? 0 : value);
}

/** A length in millimeters as a number in the display unit, for stepping a field. */
export function toDisplayUnit(mm: number, s: Readonly<DisplaySettings> = current): number {
	return mm / UNITS[s.unit];
}

/** One arrow-key step from a length: the fraction precision, or 0.1 of the display unit. */
export function stepLength(mm: number, direction: 1 | -1, s: Readonly<DisplaySettings> = current): number {
	const step = isFractionalDisplay(s) ? UNITS.in / s.fractionDenominator : 0.1 * UNITS[s.unit];
	return mm + direction * step;
}

/** A length with its unit name, as labels show it outside a length field. */
export function formatLengthWithUnit(mm: number, s: Readonly<DisplaySettings> = current): string {
	return `${formatLength(mm, s)} ${lengthSuffix(s)}`.trimEnd();
}
