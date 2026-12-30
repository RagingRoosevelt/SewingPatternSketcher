import * as opentype from 'opentype.js';

export interface FontInfo {
	id: string;
	name: string;
	family: string;
}

export const AVAILABLE_FONTS: FontInfo[] = [
	{ id: 'Arial', name: 'Arial (Sans-Serif)', family: 'Arial, sans-serif' },
	{ id: 'Times New Roman', name: 'Times New Roman (Serif)', family: '"Times New Roman", serif' },
	{ id: 'Courier New', name: 'Courier New (Monospace)', family: '"Courier New", monospace' },
];

const fontCache = new Map<string, opentype.Font>();
const FONT_STYLES = [
	[false, false],
	[true, false],
	[false, true],
	[true, true],
] as const;

// The bundled files are Liberation (SIL OFL 1.1, public/fonts/OFL.txt), drawn to the same metrics as
// Arial, Times New Roman and Courier New, so text keeps its size and files keep those names.
function getFontFileName(family: string, bold: boolean, italic: boolean): string {
	const fam = family.toLowerCase();
	const base = fam.includes('times')
		? 'LiberationSerif'
		: fam.includes('courier')
			? 'LiberationMono'
			: 'LiberationSans';
	const suffix = bold && italic ? '-BoldItalic' : bold ? '-Bold' : italic ? '-Italic' : '-Regular';
	return `${base}${suffix}.ttf`;
}

/** Whether the app itself serves the family, rather than another in its place. */
function isBundled(family: string): boolean {
	return ['arial', 'times new roman', 'courier new'].includes(family.toLowerCase());
}

function getCacheKey(family: string, bold: boolean, italic: boolean): string {
	return `${family}_${bold ? '1' : '0'}_${italic ? '1' : '0'}`;
}

function parseFontBuffer(buffer: any): opentype.Font {
	const parseFn = (opentype as any).parse ?? (opentype as any).default?.parse;
	return parseFn(buffer);
}

/** The font itself if it is loaded, never another one in its place. */
export function getLoadedFont(family = 'Arial', bold = false, italic = false): opentype.Font | null {
	return fontCache.get(getCacheKey(family, bold, italic)) ?? null;
}

/**
 * Synchronously retrieves a font, or while it is not loaded any other one that is.
 * In Node.js (tests), reads from public/fonts/.
 * In browser, returns cached font if already loaded.
 */
export function getFontSync(family = 'Arial', bold = false, italic = false): opentype.Font | null {
	const key = getCacheKey(family, bold, italic);
	if (fontCache.has(key)) {
		return fontCache.get(key)!;
	}

	// If in Node.js environment
	const proc = (globalThis as any).process;
	if (typeof proc !== 'undefined' && Boolean(proc?.versions?.node)) {
		try {
			const fs = proc?.getBuiltinModule?.('fs') ?? proc?.mainModule?.require?.('fs');
			const path = proc?.getBuiltinModule?.('path') ?? proc?.mainModule?.require?.('path');
			if (fs && path) {
				const filename = getFontFileName(family, bold, italic);
				const fullPath = path.join(proc?.cwd?.() || '.', 'public/fonts', filename);
				if (fs.existsSync(fullPath)) {
					const buf = fs.readFileSync(fullPath);
					const font = parseFontBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
					fontCache.set(key, font);
					return font;
				}
			}
		} catch {
			// ignore
		}
	}

	// Fallback to any already loaded font if exact key isn't loaded yet
	for (const font of fontCache.values()) {
		return font;
	}

	return null;
}

let onFontLoadedCallback: (() => void) | null = null;

export function setOnFontLoaded(callback: (() => void) | null): void {
	onFontLoadedCallback = callback;
}

const fontLoads = new Map<string, Promise<opentype.Font | null>>();

/**
 * Asynchronously loads a font: null if this very font cannot be had.
 * Works in both browser (via fetch) and Node.js.
 */
export function loadFontAsync(family = 'Arial', bold = false, italic = false): Promise<opentype.Font | null> {
	const key = getCacheKey(family, bold, italic);
	const cached = fontCache.get(key);
	if (cached) return Promise.resolve(cached);
	let load = fontLoads.get(key);
	if (!load) {
		load = loadFont(family, bold, italic).finally(() => fontLoads.delete(key));
		fontLoads.set(key, load);
	}
	return load;
}

async function loadFont(family: string, bold: boolean, italic: boolean): Promise<opentype.Font | null> {
	const key = getCacheKey(family, bold, italic);
	const proc = (globalThis as any).process;
	const isNode = typeof proc !== 'undefined' && Boolean(proc?.versions?.node);
	if (isNode) {
		const font = getFontSync(family, bold, italic);
		if (font) return font;
	}

	const filename = getFontFileName(family, bold, italic);

	if (!isNode && isBundled(family) && typeof window !== 'undefined' && typeof fetch === 'function') {
		try {
			const res = await fetch(new URL(`${import.meta.env.BASE_URL}fonts/${filename}`, document.baseURI));
			if (res.ok) {
				const buffer = await res.arrayBuffer();
				const font = parseFontBuffer(buffer);
				fontCache.set(key, font);
				onFontLoadedCallback?.();
				return font;
			}
		} catch (err) {
			console.warn(`Failed to fetch font /fonts/${filename}:`, err);
		}
	}

	if (isLocalFontAccessSupported()) {
		const sysFont = await loadSystemFontBlob(family, bold, italic);
		if (sysFont) return sysFont;
	}

	return null;
}

/**
 * Loads a custom font from a File or Blob (e.g. user selected from disk).
 */
export async function loadFontFromFile(file: File | Blob, nameHint?: string): Promise<FontInfo> {
	const buffer = await file.arrayBuffer();
	const font = parseFontBuffer(buffer);
	const familyName =
		(font.names.fontFamily && (font.names.fontFamily.en || Object.values(font.names.fontFamily)[0])) ||
		nameHint ||
		(typeof File !== 'undefined' && file instanceof File ? file.name.replace(/\.[^/.]+$/, '') : 'Custom Font');

	const id = familyName;
	for (const [b, i] of FONT_STYLES) {
		fontCache.set(getCacheKey(id, b, i), font);
	}

	let info = AVAILABLE_FONTS.find(f => f.id === id);
	if (!info) {
		info = { id, name: `${familyName} (Custom)`, family: `"${familyName}", sans-serif` };
		AVAILABLE_FONTS.push(info);
	}

	onFontLoadedCallback?.();
	return info;
}

/**
 * Checks if the Local Font Access API (window.queryLocalFonts) is supported in this browser.
 */
export function isLocalFontAccessSupported(): boolean {
	return typeof window !== 'undefined' && 'queryLocalFonts' in window;
}

/**
 * Queries available system fonts using the Local Font Access API (Chrome/Edge).
 */
export async function querySystemFonts(): Promise<FontInfo[]> {
	if (!isLocalFontAccessSupported()) {
		throw new Error('Local Font Access API is not supported in this browser.');
	}
	const fonts: any[] = await (window as any).queryLocalFonts();
	const added: FontInfo[] = [];
	const seen = new Set<string>();

	for (const f of fonts) {
		const family = f.family;
		if (!family || seen.has(family)) continue;
		seen.add(family);

		if (!AVAILABLE_FONTS.some(af => af.id === family)) {
			const info: FontInfo = {
				id: family,
				name: family,
				family: `"${family}", sans-serif`,
			};
			AVAILABLE_FONTS.push(info);
			added.push(info);
		}
	}

	if (added.length > 0) {
		const standard = ['Arial', 'Times New Roman', 'Courier New'];
		AVAILABLE_FONTS.sort((a, b) => {
			const aStd = standard.indexOf(a.id);
			const bStd = standard.indexOf(b.id);
			if (aStd !== -1 && bStd !== -1) return aStd - bStd;
			if (aStd !== -1) return -1;
			if (bStd !== -1) return 1;
			return a.name.localeCompare(b.name);
		});
	}

	return added;
}

type SystemFontFace = { family: string; style?: string };

/** The family's face nearest to the style. The browser lists every font on the computer, whichever it is asked for. */
export function pickFontFace<T extends SystemFontFace>(
	faces: readonly T[],
	family: string,
	bold = false,
	italic = false
): T | undefined {
	const wanted = family.toLowerCase();
	const misses = ({ style = '' }: T) => {
		const isBold = /\bbold\b/i.test(style);
		const isItalic = /italic|oblique/i.test(style);
		const isPlain = /^(regular|normal|roman|book|(bold )?(italic|oblique)|bold)$/i.test(style.trim());
		return (isBold !== bold ? 4 : 0) + (isItalic !== italic ? 2 : 0) + (isPlain ? 0 : 1);
	};
	return faces
		.filter(face => face.family?.toLowerCase() === wanted)
		.reduce<T | undefined>((best, face) => (best && misses(best) <= misses(face) ? best : face), undefined);
}

/**
 * Loads the binary font data for a system font discovered via queryLocalFonts.
 */
export async function loadSystemFontBlob(family: string, bold = false, italic = false): Promise<opentype.Font | null> {
	if (!isLocalFontAccessSupported()) return null;
	const key = getCacheKey(family, bold, italic);
	if (fontCache.has(key)) return fontCache.get(key)!;

	try {
		const chosen = pickFontFace<any>(await (window as any).queryLocalFonts(), family, bold, italic);
		if (!chosen) return null;

		const blob = await chosen.blob();
		const buffer = await blob.arrayBuffer();
		const font = parseFontBuffer(buffer);
		fontCache.set(key, font);
		onFontLoadedCallback?.();
		return font;
	} catch (err) {
		console.warn(`Failed to load system font ${family}:`, err);
		return null;
	}
}

/**
 * Preload standard fonts on app startup.
 */
export async function preloadFonts(): Promise<void> {
	await Promise.all(
		['Arial', 'Times New Roman', 'Courier New'].flatMap(fam => FONT_STYLES.map(([b, i]) => loadFontAsync(fam, b, i)))
	);
}
