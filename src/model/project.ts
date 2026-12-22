import type { SketchDocument } from './sketch';
import type { LengthUnit } from '../math/expression';
import { addSketchParameter } from './parameterOperations';

/** Built-in parameter that holds the project's seam allowance (PRJ-3). */
export const SEAM_ALLOWANCE = 'seam_allowance';

const METRIC: ReadonlySet<LengthUnit> = new Set<LengthUnit>(['mm', 'cm', 'm']);

export function defaultSeamAllowance(unit: LengthUnit): string {
	return METRIC.has(unit) ? '1.5 cm' : '5/8 in';
}

/** Adds the seam allowance parameter when the sketch has none. Returns true when it was added. */
export function ensureSeamAllowance(sketch: SketchDocument): boolean {
	if (sketch.parameters.has(SEAM_ALLOWANCE)) return false;
	return addSketchParameter(
		sketch,
		SEAM_ALLOWANCE,
		defaultSeamAllowance(sketch.displaySettings.unit),
		'Seam allowance (Project Settings)'
	).success;
}

/** The seam allowance in millimeters, or undefined when the sketch has none. */
export function seamAllowance(sketch: SketchDocument): number | undefined {
	return sketch.parameters.get(SEAM_ALLOWANCE)?.value;
}
