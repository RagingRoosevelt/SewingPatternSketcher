import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { completeParameter } from '../src/ui/parameterCompletion';

const names = ['seam_allowance', 'waist', 'waist_ease', 'width'];
const at = (text: string) => completeParameter(text, text.length, names);

describe('parameter name completion', () => {
	it('completes a unique name', () => {
		assert.equal(at('2 * se')?.text, '2 * seam_allowance');
		assert.equal(at('2 * SE')?.text, '2 * seam_allowance');
	});

	it('completes to the shared prefix, then steps through matches', () => {
		const first = at('wa')!;
		assert.equal(first.text, 'waist');
		const second = completeParameter(first.text, first.caret, names, first)!;
		assert.equal(second.text, 'waist_ease');
		const third = completeParameter(second.text, second.caret, names, second)!;
		assert.equal(third.text, 'waist');
	});

	it('completes in the middle of an expression', () => {
		const r = completeParameter('wi + 3', 2, names)!;
		assert.equal(r.text, 'width + 3');
		assert.equal(r.caret, 5);
	});

	it('leaves units, numbers and finished names alone', () => {
		assert.equal(at('5mm'), null);
		assert.equal(at('12'), null);
		assert.equal(at('width'), null);
		assert.equal(at('zz'), null);
		assert.equal(completeParameter('wid', 1, names), null);
	});
});

describe('expression error text', () => {
	it('names an unknown parameter without a character position and points to Tab', async () => {
		const { readableError } = await import('../src/ui/expression-preview');
		assert.equal(readableError("Unknown parameter 'sea' at index 3"), "No parameter named 'sea' (Tab completes names)");
		assert.equal(readableError('Unexpected token at position 4'), 'Unexpected token');
		assert.equal(readableError(undefined), 'Invalid expression');
	});
});
