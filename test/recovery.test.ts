import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clearRecovery, loadRecovery, storeRecovery } from '../src/storage/recovery';

function fakeStorage(full = false) {
	const data = new Map<string, string>();
	(globalThis as { localStorage?: unknown }).localStorage = {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => {
			if (full) throw new Error('QuotaExceededError');
			data.set(k, v);
		},
		removeItem: (k: string) => data.delete(k),
	};
	return data;
}

describe('unsaved work recovery (PWA-7)', () => {
	it('keeps, returns and clears the unsaved project', () => {
		fakeStorage();
		assert.equal(loadRecovery(), null);
		const svg = '<svg><metadata id="sketcher-metadata"></metadata></svg>';
		assert.equal(storeRecovery(svg, 'dress.svg'), true);
		const work = loadRecovery();
		assert.equal(work?.svg, svg);
		assert.equal(work?.fileName, 'dress.svg');
		clearRecovery();
		assert.equal(loadRecovery(), null);
	});

	it('reports when storage is full, and ignores what is not a sketch', () => {
		const data = fakeStorage(true);
		assert.equal(storeRecovery('<svg/>'), false);
		data.set('sketcher.recovery', JSON.stringify({ svg: '<svg>not ours</svg>' }));
		assert.equal(loadRecovery(), null);
		data.set('sketcher.recovery', '{broken');
		assert.equal(loadRecovery(), null);
		delete (globalThis as { localStorage?: unknown }).localStorage;
		assert.equal(storeRecovery('<svg/>'), false);
		assert.equal(loadRecovery(), null);
	});
});
