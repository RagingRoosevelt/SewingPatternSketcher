import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { evaluateExpression } from '../src/math/expression';
import { SketchDocument } from '../src/model/sketch';
import { writeParameterUnits } from '../src/model/parameterOperations';
import {
	DEFAULT_DISPLAY_SETTINGS,
	formatLength,
	readDisplaySettings,
	stepLength,
	type DisplaySettings,
} from '../src/model/units';

const settings = (overrides: Partial<DisplaySettings>): DisplaySettings => ({
	...DEFAULT_DISPLAY_SETTINGS,
	...overrides,
});
const inch = 25.4;

describe('formatLength', () => {
	const cases: Array<[Partial<DisplaySettings>, number, string]> = [
		[{ unit: 'mm' }, 12.34567, '12.346'],
		[{ unit: 'mm', decimalPlaces: 0 }, 12.5, '13'],
		[{ unit: 'mm' }, -0.0001, '0'],
		[{ unit: 'cm' }, 125, '12.5'],
		[{ unit: 'm' }, 1250, '1.25'],
		[{ unit: 'in' }, 4.5 * inch, '4.5'],
		[{ unit: 'yd' }, 914.4 / 2, '0.5'],
		[{ unit: 'ft' }, 3.375 * 304.8, '3.375'],
		[{ unit: 'in', inchFormat: 'fractional' }, 4.5 * inch, '4 1/2"'],
		[{ unit: 'in', inchFormat: 'fractional' }, 0.375 * inch, '3/8"'],
		[{ unit: 'in', inchFormat: 'fractional' }, 4 * inch, '4"'],
		[{ unit: 'in', inchFormat: 'fractional' }, 0, '0"'],
		[{ unit: 'in', inchFormat: 'fractional' }, -1.25 * inch, '-1 1/4"'],
		// Rounded to the nearest 1/16, then reduced.
		[{ unit: 'in', inchFormat: 'fractional' }, 4.53 * inch, '4 1/2"'],
		[{ unit: 'in', inchFormat: 'fractional', fractionDenominator: 32 }, (4 + 17 / 32) * inch, '4 17/32"'],
		[{ unit: 'in', inchFormat: 'fractional', fractionDenominator: 4 }, 4.9 * inch, '5"'],
		[{ unit: 'ft', feetFormat: 'feet_inches' }, 3 * 304.8 + 4.5 * inch, `3' 4 1/2"`],
		[{ unit: 'ft', feetFormat: 'feet_inches' }, 2 * 304.8, `2' 0"`],
		[{ unit: 'ft', feetFormat: 'feet_inches' }, 7 * inch, '7"'],
		// Rounding up to a whole foot carries into the feet.
		[{ unit: 'ft', feetFormat: 'feet_inches' }, 11.99 * inch, `1' 0"`],
		// The inch format does not apply to feet, and the feet format not to inches.
		[{ unit: 'ft', inchFormat: 'fractional' }, 304.8, '1'],
		[{ unit: 'in', feetFormat: 'feet_inches' }, inch, '1'],
	];
	for (const [overrides, mm, text] of cases) {
		it(`shows ${mm} mm as ${text} in ${JSON.stringify(overrides)}`, () => {
			assert.equal(formatLength(mm, settings(overrides)), text);
		});
	}

	it('reads back fractional text as the rounded length', () => {
		for (const s of [
			settings({ unit: 'in', inchFormat: 'fractional' }),
			settings({ unit: 'ft', feetFormat: 'feet_inches' }),
		]) {
			for (const mm of [3, 114.3, 1028.7, -50.8, 2000]) {
				const text = formatLength(mm, s);
				assert.ok(Math.abs(evaluateExpression(text) - mm) <= inch / 32 + 1e-9, `${text} for ${mm}`);
			}
		}
	});

	it('steps by the fraction precision or a tenth of the display unit', () => {
		assert.equal(stepLength(10, 1, settings({ unit: 'mm' })), 10.1);
		assert.equal(
			stepLength(0, 1, settings({ unit: 'in', inchFormat: 'fractional', fractionDenominator: 8 })),
			inch / 8
		);
		assert.ok(Math.abs(stepLength(0, -1, settings({ unit: 'in' })) + 2.54) < 1e-12);
	});
});

describe('readDisplaySettings', () => {
	it('keeps valid fields and defaults the rest', () => {
		assert.deepEqual(readDisplaySettings({ unit: 'yd', decimalPlaces: 9, inchFormat: 'x', fractionDenominator: 8 }), {
			...DEFAULT_DISPLAY_SETTINGS,
			unit: 'yd',
			fractionDenominator: 8,
		});
		assert.deepEqual(readDisplaySettings('junk'), DEFAULT_DISPLAY_SETTINGS);
	});
});

describe('units in a sketch', () => {
	it('saves display settings with the file and restores them', () => {
		const sketch = new SketchDocument();
		const chosen = settings({ unit: 'ft', feetFormat: 'feet_inches', fractionDenominator: 8, decimalPlaces: 2 });
		sketch.setDisplaySettings(chosen);
		const saved = sketch.exportSVG();

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(saved).success, true);
		assert.deepEqual(reopened.displaySettings, chosen);
	});

	it('opens a version 1 file in millimeters', () => {
		const v1 = readFileSync(new URL('./fixtures/file-versions/v1.svg', import.meta.url), 'utf8');
		const sketch = new SketchDocument();
		sketch.setDisplaySettings(settings({ unit: 'in' }));
		assert.equal(sketch.importSVG(v1).success, true);
		assert.deepEqual(sketch.displaySettings, DEFAULT_DISPLAY_SETTINGS);
	});

	it('types a bare number in the display unit and saves the unit with it', () => {
		const sketch = new SketchDocument();
		sketch.setDisplaySettings(settings({ unit: 'in' }));
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 100, y: 0 });
		sketch.addLine(a.id, b.id);
		const c = sketch.addDistanceConstraint(a.id, b.id, 100);
		assert.ok(c);

		const entry = sketch.resolveEntry('4 1/2', 'length');
		assert.equal(entry.text, '4 1/2 in');
		assert.equal(sketch.updateDimensionalConstraint(c.id, entry.text!), true);
		assert.equal(sketch.constraints.get(c.id)?.expression, '4 1/2 in');
		assert.ok(Math.abs(a.distanceTo(sketch.points.get(b.id)!) - 114.3) < 1e-6);

		// The saved text keeps its meaning in another display unit.
		sketch.setDisplaySettings(settings({ unit: 'mm' }));
		const reopened = new SketchDocument();
		reopened.importSVG(sketch.exportSVG());
		assert.equal(reopened.constraints.get(c.id)?.expression, '4 1/2 in');
		assert.ok(Math.abs(reopened.points.get(a.id)!.distanceTo(reopened.points.get(b.id)!) - 114.3) < 1e-6);
	});

	it('writes the unit into edited parameter expressions only', () => {
		const definitions = [
			{ name: 'waist', expression: '30 in' },
			{ name: 'ease', expression: 'waist / 4 + 1' },
			{ name: 'old', expression: 'waist + 2' },
			{ name: 'count', expression: '3' },
		];
		const written = writeParameterUnits(definitions, d => d.name !== 'old', 'in');
		assert.deepEqual(
			written.map(d => d.expression),
			['30 in', 'waist / 4 + 1 in', 'waist + 2', '3']
		);
		assert.deepEqual(
			writeParameterUnits(definitions, () => true, 'mm'),
			definitions
		);
	});
});
