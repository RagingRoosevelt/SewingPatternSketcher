/** A pattern view: a variation that uses some of the pieces and marks (VIEW-1). */
export interface ViewDef {
	id: string;
	name: string;
	color: string;
}

/** The project's views and how the editor shows them (VIEW-1, VIEW-3, VIEW-5). */
export interface ViewSettings {
	views: ViewDef[];
	/** The view being edited; null when there are no views. */
	active: string | null;
	/** Views whose elements are not drawn; the active view is always drawn. */
	hidden: string[];
	/** The word for a view: View, Version, Variation, or the user's own (VIEW-5). */
	word: string;
}

/** Something that can be put in chosen views. No list, or an empty one, means every view. */
export interface ViewedEntity {
	views?: string[];
}

export const VIEW_WORDS = ['View', 'Version', 'Variation'] as const;

/** Distinct from the size palette, so a view's color is not read as a size. */
const PALETTE = ['#7c3aed', '#0891b2', '#b45309', '#be185d', '#15803d', '#1d4ed8', '#9f1239', '#4d7c0f'];
export const viewColor = (index: number): string => PALETTE[index % PALETTE.length];

export function newViewId(views: readonly ViewDef[]): string {
	const used = new Set(views.map(v => v.id));
	let n = views.length + 1;
	while (used.has(`view_${n}`)) n++;
	return `view_${n}`;
}

export function readViewSettings(raw: unknown): ViewSettings {
	const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const views: ViewDef[] = [];
	const seen = new Set<string>();
	for (const v of Array.isArray(r.views) ? r.views : []) {
		if (!v || typeof v !== 'object') continue;
		const { id, name, color } = v as Record<string, unknown>;
		if (typeof id !== 'string' || !id || seen.has(id) || typeof name !== 'string') continue;
		seen.add(id);
		views.push({
			id,
			name,
			color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : viewColor(views.length),
		});
	}
	const active = typeof r.active === 'string' && seen.has(r.active) ? r.active : (views[0]?.id ?? null);
	const hidden = Array.isArray(r.hidden) ? r.hidden.filter((id): id is string => seen.has(id as string)) : [];
	const word = typeof r.word === 'string' && r.word.trim() ? r.word.trim().slice(0, 40) : 'View';
	return { views, active, hidden: [...new Set(hidden)], word };
}

/** The views an entity or piece is in, among those that exist; undefined means every view. */
export function entityViews(entity: ViewedEntity, settings: ViewSettings): string[] | undefined {
	if (!entity.views?.length) return undefined;
	const known = entity.views.filter(id => settings.views.some(v => v.id === id));
	return known.length ? known : undefined;
}

/** The views not drawn: the hidden ones, less the active view, which is always shown (VIEW-3). */
export function hiddenViews(settings: ViewSettings): string[] {
	return settings.hidden.filter(id => id !== settings.active);
}

/** True when an entity is only in views that are not drawn. Entities in every view always are. */
export function isHiddenByView(entity: ViewedEntity, settings: ViewSettings): boolean {
	const hidden = hiddenViews(settings);
	if (!hidden.length) return false;
	const views = entityViews(entity, settings);
	return !!views && views.every(id => hidden.includes(id));
}

/** Whether an entity is in none of the chosen views (VIEW-4); undefined when it is in every view. */
export function outsideViews(
	entity: ViewedEntity,
	settings: ViewSettings,
	chosen: readonly string[]
): boolean | undefined {
	const views = entityViews(entity, settings);
	return views && !views.some(id => chosen.includes(id));
}
