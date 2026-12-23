/** A size in the project's size range (SIZ-1). */
export interface SizeDef {
	id: string;
	name: string;
	color: string;
	/** The size's line style: a dash pattern in mm, [] solid (SIZ-5). Absent: by its place in the range. */
	dash?: number[];
}

/** Named line styles, given to sizes in turn so they stay apart in black and white (SIZ-5). */
export const SIZE_LINE_STYLES: ReadonlyArray<{ name: string; dash: readonly number[] }> = [
	{ name: 'solid', dash: [] },
	{ name: 'dashed', dash: [3, 1] },
	{ name: 'dotted', dash: [0.8, 0.8] },
	{ name: 'dash-dot', dash: [4, 1, 0.8, 1] },
	{ name: 'even dashes', dash: [2, 2] },
	{ name: 'long dashes', dash: [5, 1.5] },
	{ name: 'fine dots', dash: [0.5, 1.5] },
	{ name: 'dash-dot-dot', dash: [3, 1, 0.8, 1, 0.8, 1] },
];

/** A size's dash pattern: its own, or the style for its place in the range. */
export function sizeDash(sizes: readonly SizeDef[], size: SizeDef): readonly number[] {
	return size.dash ?? SIZE_LINE_STYLES[Math.max(0, sizes.indexOf(size)) % SIZE_LINE_STYLES.length].dash;
}

/** A dash pattern's name: a named style's, or its lengths in mm. */
export function lineStyleName(dash: readonly number[]): string {
	const named = SIZE_LINE_STYLES.find(s => s.dash.join() === dash.join());
	return named ? named.name : `dashes ${dash.map(d => Number(d.toFixed(2))).join('/')} mm`;
}

/** The project's size range and how the editor shows it (SIZ-1, SIZ-3, SIZ-8). */
export interface SizeSettings {
	sizes: SizeDef[];
	/** Size whose per-size parameter values drive the drawing; null when there are no sizes. */
	active: string | null;
	/** Sizes whose elements are not drawn. */
	hidden: string[];
}

/** Something that can be put on chosen sizes. No list, or an empty one, means every size. */
export interface SizedEntity {
	id: string;
	sizes?: string[];
}

export const SIZE_TEMPLATES = [
	{ id: 'letter', label: 'Letter sizes (XS–4XL)', names: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'] },
	{
		id: 'us-misses',
		label: "US women's (0–24)",
		names: ['0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22', '24'],
	},
	{
		id: 'us-plus',
		label: "US women's plus (14W–32W)",
		names: ['14W', '16W', '18W', '20W', '22W', '24W', '26W', '28W', '30W', '32W'],
	},
	{
		id: 'eu-women',
		label: "European women's (32–56)",
		names: ['32', '34', '36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56'],
	},
	{
		id: 'us-men-pants',
		label: "US men's pants, waist (28–44)",
		names: ['28', '29', '30', '31', '32', '33', '34', '36', '38', '40', '42', '44'],
	},
	{
		id: 'eu-men',
		label: "European men's (42–60)",
		names: ['42', '44', '46', '48', '50', '52', '54', '56', '58', '60'],
	},
	{
		id: 'us-children',
		label: "US children's (2T–16)",
		names: ['2T', '3T', '4T', '5', '6', '7', '8', '10', '12', '14', '16'],
	},
] as const;

// Distinct hues in size order, readable on light and dark canvases.
const PALETTE = [
	'#e11d48',
	'#ea580c',
	'#ca8a04',
	'#65a30d',
	'#059669',
	'#0891b2',
	'#2563eb',
	'#7c3aed',
	'#c026d3',
	'#db2777',
	'#b45309',
	'#4d7c0f',
	'#0e7490',
];

export const sizeColor = (index: number): string => PALETTE[index % PALETTE.length];

export const EMPTY_SIZE_SETTINGS: Readonly<SizeSettings> = Object.freeze({ sizes: [], active: null, hidden: [] });

/** A new size id that the range does not use yet. */
export function newSizeId(sizes: readonly SizeDef[]): string {
	const used = new Set(sizes.map(s => s.id));
	let n = sizes.length + 1;
	while (used.has(`size_${n}`)) n++;
	return `size_${n}`;
}

export function sizesFromTemplate(templateId: string): SizeDef[] {
	const template = SIZE_TEMPLATES.find(t => t.id === templateId);
	const sizes: SizeDef[] = [];
	for (const [i, name] of (template?.names ?? []).entries()) {
		sizes.push({ id: newSizeId(sizes), name, color: sizeColor(i) });
	}
	return sizes;
}

/** Validates untrusted settings (a file); invalid parts are dropped. */
export function readSizeSettings(raw: unknown): SizeSettings {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const sizes: SizeDef[] = [];
	const seen = new Set<string>();
	for (const s of Array.isArray(r.sizes) ? r.sizes : []) {
		if (!s || typeof s !== 'object') continue;
		const { id, name, color, dash } = s as Record<string, unknown>;
		if (typeof id !== 'string' || !id || seen.has(id) || typeof name !== 'string') continue;
		seen.add(id);
		sizes.push({
			id,
			name,
			color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : sizeColor(sizes.length),
			...(Array.isArray(dash) &&
			dash.length <= 12 &&
			dash.every(d => typeof d === 'number' && Number.isFinite(d) && d >= 0)
				? { dash: dash as number[] }
				: {}),
		});
	}
	const active = typeof r.active === 'string' && seen.has(r.active) ? r.active : (sizes[0]?.id ?? null);
	const hidden = Array.isArray(r.hidden) ? r.hidden.filter((id): id is string => seen.has(id as string)) : [];
	return { sizes, active, hidden: [...new Set(hidden)] };
}

/** The sizes an entity is on, among those that exist; undefined means every size. */
export function entitySizes(entity: SizedEntity, settings: SizeSettings): string[] | undefined {
	if (!entity.sizes?.length) return undefined;
	const known = entity.sizes.filter(id => settings.sizes.some(s => s.id === id));
	return known.length ? known : undefined;
}

/** The sizes not drawn: the hidden ones, less the active size, which is always shown (SIZ-3). */
export function hiddenSizes(settings: SizeSettings): string[] {
	return settings.hidden.filter(id => id !== settings.active);
}

/** True when an entity is only on hidden sizes (SIZ-3). Entities on every size are always shown. */
export function isHiddenBySize(entity: SizedEntity, settings: SizeSettings): boolean {
	const hidden = hiddenSizes(settings);
	if (!hidden.length) return false;
	const sizes = entitySizes(entity, settings);
	return !!sizes && sizes.every(id => hidden.includes(id));
}
