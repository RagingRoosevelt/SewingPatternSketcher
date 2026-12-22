import assert from 'node:assert/strict';
import test from 'node:test';
import { pickFontFace } from '../src/canvas/fonts.ts';

test('a system font is the family asked for, in the nearest style', () => {
	const face = (family: string, style?: string) => ({ family, style });
	const faces = [
		face('Academy Engraved LET', 'Plain'),
		face('Avenir', 'Bold'),
		face('Comic Sans MS', 'Bold'),
		face('Comic Sans MS', 'Regular'),
		face('Avenir Next', 'Demi Bold'),
		face('Avenir Next', 'Bold Italic'),
		face('Avenir Next', 'Heavy'),
		face('Avenir Next', 'Regular'),
		face('Avenir Next', 'Bold'),
		face('Avenir Next', 'Italic'),
	];
	const style = (family: string, bold = false, italic = false) => pickFontFace(faces, family, bold, italic)?.style;
	assert.equal(style('Comic Sans MS'), 'Regular');
	assert.equal(style('comic sans ms', true), 'Bold');
	assert.equal(style('Comic Sans MS', false, true), 'Regular', 'A family without italics gives its upright face');
	assert.equal(style('Avenir Next'), 'Regular');
	assert.equal(style('Avenir Next', true), 'Bold');
	assert.equal(style('Avenir Next', false, true), 'Italic');
	assert.equal(style('Avenir Next', true, true), 'Bold Italic');
	assert.equal(style('Missing Sans'), undefined, 'Never another family in its place');
});
