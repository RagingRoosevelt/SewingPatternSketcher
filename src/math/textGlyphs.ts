import type * as opentype from 'opentype.js';
import type { GeoCurve } from './intersection';
import type { TextLayoutOptions } from './textPath';
import type { TextGeometryInput, TextGlyph } from '../kernel/textTypes';

/** The glyphs of a text in the order they are laid out in, each with its line. */
export function layoutGlyphs(
	{ mode, text }: Pick<TextLayoutOptions, 'mode' | 'text'>,
	font: opentype.Font
): { line: number; glyph: opentype.Glyph }[] {
	const lines = mode === 'text' ? text.split(/\r?\n/) : [text.replace(/\r?\n+/g, ' ')];
	return lines.flatMap((content, line) => font.stringToGlyphs(content).map(glyph => ({ line, glyph })));
}

/** Extract font-owned data only; all placement, spacing and geometric transforms belong to the kernel. */
export function prepareTextGlyphs(
	options: TextLayoutOptions,
	font: opentype.Font,
	curve?: GeoCurve | null
): TextGeometryInput | null {
	if (!options.text || options.height <= 0) return null;
	if (options.mode === 'text' ? !options.rectangleCorners : !curve) return null;
	const glyphs: TextGlyph[] = [];
	// A glyph's outline is immutable within one request; repeated letters share extraction work.
	const outlines = new Map<opentype.Glyph, TextGlyph['commands']>();
	for (const { line, glyph } of layoutGlyphs(options, font)) {
		let commands = outlines.get(glyph);
		if (!commands) {
			commands = glyph.getPath(0, 0, options.height).commands;
			outlines.set(glyph, commands);
		}
		glyphs.push({ line, advance: glyph.advanceWidth || 0, commands });
	}
	if (options.mode === 'text_on_path' && !glyphs.length) return null;
	return {
		mode: options.mode,
		height: options.height,
		unitsPerEm: font.unitsPerEm,
		ascender: options.mode === 'text' ? font.ascender || 0 : 0,
		descender: options.mode === 'text' ? font.descender || 0 : 0,
		capHeight:
			options.mode === 'text_on_path' && (options.placement === 'below' ? !options.flipVertical : options.flipVertical)
				? font.charToGlyph('H').getBoundingBox().y2
				: 0,
		characterSpacing: options.characterSpacing,
		alignment: options.alignment,
		verticalAlignment: options.verticalAlignment ?? 'middle',
		placement: options.placement,
		fitToPath: options.fitToPath,
		flipHorizontal: options.flipHorizontal,
		flipVertical: options.flipVertical,
		svg: options.coordSystem === 'svg',
		lineCount: options.mode === 'text' ? options.text.split(/\r?\n/).length : 1,
		glyphs,
		...(options.mode === 'text' ? { rectangle: options.rectangleCorners } : { curve: curve! }),
	};
}
