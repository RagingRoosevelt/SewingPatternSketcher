import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyCompletion, candidatesAt } from '../src/ui/parameterCompletion';

const names = ['seam_allowance', 'waist', 'waist_ease', 'width', 'Waistband'];
const at = (text: string) => candidatesAt(text, text.length, names);

describe('parameter name completion', () => {
	it('lists the names the word being typed starts, best first', () => {
		assert.deepEqual(at('2 * sea')?.candidates, ['seam_allowance']);
		// Exact-case prefixes first, then shorter names.
		assert.deepEqual(at('wa')?.candidates, ['waist', 'waist_ease', 'Waistband']);
		assert.deepEqual(at('Wa')?.candidates, ['Waistband', 'waist', 'waist_ease']);
		// A finished name still offers the longer ones.
		assert.deepEqual(at('waist')?.candidates, ['waist_ease', 'Waistband']);
	});

	it('completes in the middle of an expression', () => {
		const found = candidatesAt('wi + 3', 2, names)!;
		assert.deepEqual(applyCompletion('wi + 3', 2, found.start, found.candidates[0]), { text: 'width + 3', caret: 5 });
	});

	it('leaves units, numbers and unknown words alone', () => {
		assert.equal(at('5mm'), null);
		assert.equal(at('12'), null);
		assert.equal(at('zz'), null);
		assert.equal(candidatesAt('wid', 1, names), null);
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
