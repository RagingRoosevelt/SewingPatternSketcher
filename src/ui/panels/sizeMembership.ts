import type { SketchDocument } from '../../model/sketch';
import { entitySizes } from '../../model/sizes';
import { entityViews, type ViewedEntity } from '../../model/views';
import { escapeHtml } from './inspector/inlineValueControl';

/** Selected entities that can be put on sizes or views (SIZ-2, VIEW-2): primitives and texts. */
export function selectedSizedIds(sketch: SketchDocument): string[] {
	const { constraintIds: _constraints, ...sets } = sketch.selection;
	return Object.values(sets).flatMap(set => [...set]);
}

/** A layer kind elements can be put on: sizes (SIZ-2) or views (VIEW-2). */
export interface LayerAxis {
	key: 'size' | 'view';
	/** Plural heading, e.g. "Sizes" or "Versions". */
	title: string;
	items: readonly { id: string; name: string; color: string }[];
	active: string | null;
	/** The layers an entity is on; undefined means all. */
	of: (id: string) => string[] | undefined;
	/** Puts entities on the given layers, or on all when empty. */
	set: (ids: string[], layers: string[]) => void;
}

export function layerAxes(sketch: SketchDocument): LayerAxis[] {
	const word = sketch.viewSettings.word;
	return [
		{
			key: 'size',
			title: 'Sizes',
			items: sketch.sizeSettings.sizes,
			active: sketch.sizeSettings.active,
			of: id => {
				const entity = sketch.getSizedEntity(id);
				return entity && entitySizes(entity, sketch.sizeSettings);
			},
			set: (ids, layers) => sketch.setEntitySizes(ids, layers),
		},
		{
			key: 'view',
			title: `${word}s`,
			items: sketch.viewSettings.views,
			active: sketch.viewSettings.active,
			of: id => {
				const entity = sketch.getSizedEntity(id) as ViewedEntity | undefined;
				return entity && entityViews(entity, sketch.viewSettings);
			},
			set: (ids, layers) => sketch.setEntityViews(ids, layers),
		},
	];
}

/**
 * Inspector cards that put the selection on every size or view, or on chosen ones (SIZ-2,
 * VIEW-2). A layer is checked when every selected element is on it. With "All" checked, checking
 * a layer puts the selection on that one alone, with no need to uncheck "All" first.
 */
export function renderSizeMembershipCard(sketch: SketchDocument): string {
	const ids = selectedSizedIds(sketch);
	if (!ids.length) return '';
	return layerAxes(sketch)
		.filter(axis => axis.items.length)
		.map(axis => {
			const memberships = ids.map(axis.of);
			const all = memberships.every(m => !m);
			const checked = (id: string) => !all && memberships.every(m => m?.includes(id));
			return `
		<div class="inspector-card size-membership" data-axis="${axis.key}">
			<div class="inspector-row"><span class="inspector-param-label">${escapeHtml(axis.title)}</span></div>
			<label class="size-membership-all"><input type="checkbox" data-layer-all ${all ? 'checked' : ''} /> All ${escapeHtml(axis.title.toLowerCase())}</label>
			<div class="size-membership-list">
				${axis.items
					.map(
						s =>
							`<label style="--size-color: ${s.color}"><input type="checkbox" data-layer-id="${escapeHtml(s.id)}" ${checked(s.id) ? 'checked' : ''} /> ${escapeHtml(s.name)}</label>`
					)
					.join('')}
			</div>
		</div>`;
		})
		.join('');
}

/** A layer section of the canvas right-click menu (SIZ-2, VIEW-2) for elements `ids`. */
export function sizeMenuEntries(
	axis: LayerAxis,
	ids: string[]
): Array<{ label: string; checked: boolean; color?: string; run: () => void }> {
	const { items } = axis;
	if (!items.length || !ids.length) return [];
	const memberships = ids.map(axis.of);
	const all = memberships.every(m => !m);
	const on = new Set(items.map(s => s.id).filter(id => all || memberships.every(m => !m || m.includes(id))));
	return [
		{ label: `All ${axis.title.toLowerCase()}`, checked: all, run: () => axis.set(ids, []) },
		...items.map(s => ({
			label: s.name,
			checked: on.has(s.id),
			color: s.color,
			run: () => {
				const next = new Set(on);
				if (next.has(s.id)) next.delete(s.id);
				else next.add(s.id);
				// All of them, or none, is the default: on all.
				axis.set(ids, next.size === items.length ? [] : items.map(x => x.id).filter(id => next.has(id)));
			},
		})),
	];
}

export function bindSizeMembershipCard(container: HTMLElement, sketch: SketchDocument): void {
	container.querySelectorAll<HTMLElement>('.size-membership[data-axis]').forEach(card => {
		card.addEventListener('change', e => {
			const axis = layerAxes(sketch).find(a => a.key === card.dataset.axis)!;
			const target = e.target as HTMLInputElement;
			// The sidebar does not redraw while one of its inputs has focus.
			target.blur();
			const ids = selectedSizedIds(sketch);
			if (target.matches('[data-layer-all]')) {
				// Leaving "All" starts the selection on the active layer alone.
				const active = axis.active ?? axis.items[0]?.id;
				axis.set(ids, target.checked || !active ? [] : [active]);
				return;
			}
			// From "All", the one just checked (the others show unchecked); else those checked.
			const chosen = Array.from(card.querySelectorAll<HTMLInputElement>('[data-layer-id]'))
				.filter(input => input.checked)
				.map(input => input.dataset.layerId!);
			// Unchecking the last one puts the selection back on all.
			axis.set(ids, chosen);
		});
	});
}
