import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { baseFileName, projectFileName } from '../src/model/io/fileNames';

describe('project file names (FIL-5)', () => {
	it('saves as .pdscad.svg, whatever the name was opened or typed as', () => {
		assert.equal(projectFileName('pocket'), 'pocket.pdscad.svg');
		assert.equal(projectFileName('pocket.svg'), 'pocket.pdscad.svg');
		assert.equal(projectFileName('pocket.PDSCAD.SVG'), 'pocket.pdscad.svg');
		assert.equal(projectFileName(' bodice v2.svg '), 'bodice v2.pdscad.svg');
		assert.equal(projectFileName(''), 'sketch.pdscad.svg');
		assert.equal(projectFileName('.svg'), 'sketch.pdscad.svg');
	});

	it('names a project without its extensions, once', () => {
		assert.equal(baseFileName('pocket.pdscad.svg'), 'pocket');
		assert.equal(baseFileName('pocket.svg'), 'pocket');
		assert.equal(baseFileName('pocket.pdscad.svg.pdscad'), 'pocket.pdscad.svg.pdscad');
		assert.equal(baseFileName('pocket.pdscad.pdscad.svg'), 'pocket.pdscad');
		assert.equal(baseFileName('pattern.v1.2'), 'pattern.v1.2');
	});
});
