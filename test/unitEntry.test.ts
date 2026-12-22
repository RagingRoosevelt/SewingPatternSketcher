import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	evaluateExpression,
	evaluateParameterGraph,
	isFormula,
	resolveEntry,
	type EntryOptions,
} from '../src/math/expression';

const close = (actual: number | undefined, expected: number) =>
	assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

describe('length input', () => {
	for (const [text, mm] of [
		['4 1/2in', 114.3],
		['4 1/2"', 114.3],
		['4 1/2 in', 114.3],
		['3/8in', 9.525],
		['3/8"', 9.525],
		[`3' 4 1/2"`, 1028.7],
		['3ft 4 1/2in', 1028.7],
		[`-3' 4"`, -1016],
		['2yd', 1828.8],
		['1 yard + 1 ft', 1219.2],
		['10/2', 5],
		['2 cm', 20],
		// A hyphen is subtraction: 4 minus half an inch.
		['4-1/2"', 4 - 12.7],
	] as const) {
		it(`reads ${text}`, () => close(evaluateExpression(text), mm));
	}

	it('keeps variables and division as before', () => {
		close(evaluateExpression('width/2', { width: 60 }), 30);
		close(evaluateExpression('width / 2 + 1', { width: 60 }), 31);
	});
});

describe('resolveEntry', () => {
	const inches: EntryOptions = { unit: 'in', kind: 'length' };
	const cases: Array<[string, EntryOptions, string, number, Record<string, number>?]> = [
		['5', inches, '5 in', 127],
		['4 1/2', inches, '4 1/2 in', 114.3],
		['-2', inches, '-2 in', -50.8],
		['(1 + 2)', inches, '(1 + 2) in', 76.2],
		['10 / 4', inches, '(10 / 4) in', 63.5],
		['4-1/2"', inches, '4 in-1/2"', 88.9],
		[`3' 4 1/2"`, inches, `3' 4 1/2"`, 1028.7],
		['5 mm', inches, '5 mm', 5],
		['5', { unit: 'ft', kind: 'length' }, '5 ft', 1524],
		['5', { unit: 'mm', kind: 'length' }, '5', 5],
		['width + 2', { unit: 'mm', kind: 'length', dimensions: new Map([['width', 1]]) }, 'width + 2', 62, { width: 60 }],
		['45', { unit: 'in', kind: 'scalar' }, '45', 45],
		['count * 2', { unit: 'in', kind: 'scalar', dimensions: new Map([['count', 0]]) }, 'count * 2', 6, { count: 3 }],
		[
			'count * 2',
			{ unit: 'in', kind: 'length', dimensions: new Map([['count', 0]]) },
			'(count * 2) in',
			152.4,
			{ count: 3 },
		],
		[
			'waist/4 + 1',
			{ unit: 'in', kind: 'length', dimensions: new Map([['waist', 1]]) },
			'waist/4 + 1 in',
			216.035,
			{ waist: 762.54 },
		],
		[
			'waist/4 + 1',
			{ unit: 'in', kind: 'length', dimensions: new Map([['waist', 0]]) },
			'(waist/4 + 1) in',
			215.9,
			{ waist: 30 },
		],
	];
	for (const [text, options, written, mm, scope] of cases) {
		it(`writes ${text} as ${written}`, () => {
			const result = resolveEntry(text, scope, options);
			assert.equal(result.error, undefined);
			assert.equal(result.text, written);
			close(result.value, mm);
			// The written text means the same with no entry unit at all.
			close(evaluateExpression(result.text!, scope), mm);
		});
	}

	it('writes the unit into a squared sum', () => {
		const result = resolveEntry(
			'w * w + 2',
			{ w: 10 },
			{ unit: 'in', kind: 'scalar', dimensions: new Map([['w', 1]]) }
		);
		assert.equal(result.text, 'w * w + (2) * (1 in)^2');
		close(result.value, 100 + 2 * 645.16);
		close(evaluateExpression(result.text!, { w: 10 }), 100 + 2 * 645.16);
	});

	it('reports invalid input', () => {
		assert.equal(resolveEntry('5 +', undefined, inches).isValid, false);
		assert.equal(resolveEntry('', undefined, inches).isValid, false);
	});
});

describe('parameter dimensions', () => {
	it('tracks which parameters are lengths', () => {
		const { values, dimensions } = evaluateParameterGraph([
			{ name: 'waist', expression: '30 in' },
			{ name: 'count', expression: '3' },
			{ name: 'quarter', expression: 'waist / 4' },
			{ name: 'ratio', expression: 'waist / quarter' },
		]);
		assert.deepEqual(Object.fromEntries(dimensions), { waist: 1, count: 0, quarter: 1, ratio: 0 });
		close(values.get('quarter'), 190.5);
	});
});

describe('isFormula', () => {
	it('is true only when parameters are used', () => {
		assert.equal(isFormula('5 1/2 in'), false);
		assert.equal(isFormula(`3' 4"`), false);
		assert.equal(isFormula('width / 2'), true);
		assert.equal(isFormula(undefined), false);
	});
});
