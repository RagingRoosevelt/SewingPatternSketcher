import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getGridStep } from '../src/canvas/gridSpacing';

describe('getGridStep', () => {
	it('picks a round step in mm by default', () => {
		assert.equal(getGridStep(8).step, 10);
	});
	it('picks a round number of the display unit', () => {
		// 80 px at 2 px/mm is 40 mm, about 1.57 in: one inch.
		assert.equal(getGridStep(2, 25.4).step, 25.4);
	});
});
