import type { SketchDocument } from '../../model/sketch';
import { entitySizes } from '../../model/sizes';
import { escapeHtml } from './inspector/inlineValueControl';

/** Selected entities that can be put on sizes (SIZ-2): primitives and texts. */
export function selectedSizedIds(sketch: SketchDocument): string[] {
	const { constraintIds: _constraints, ...sets } = sketch.selection;
	return Object.values(sets).flatMap(set => [...set]);
}

/**
 * Inspector card that puts the selection on every size or on chosen sizes (SIZ-2). A size is
 * checked when every selected element is on it.
 */
export function renderSizeMembershipCard(sketch: SketchDocument): string {
	const { sizes } = sketch.sizeSettings;
	const ids = selectedSizedIds(sketch);
	if (!sizes.length || !ids.length) return '';
	const memberships = ids.map(id => {
		const entity = sketch.getSizedEntity(id);
		return entity && entitySizes(entity, sketch.sizeSettings);
	});
	const allSizes = memberships.every(m => !m);
	const checked = (sizeId: string) => !allSizes && memberships.every(m => m?.includes(sizeId));
	return `
		<div class="inspector-card size-membership" id="size-membership">
			<div class="inspector-row"><span class="inspector-param-label">Sizes</span></div>
			<label class="size-membership-all"><input type="checkbox" data-size-all ${allSizes ? 'checked' : ''} /> All sizes</label>
			<div class="size-membership-list">
				${sizes
					.map(
						s =>
							`<label style="--size-color: ${s.color}"><input type="checkbox" data-size-id="${escapeHtml(s.id)}" ${checked(s.id) ? 'checked' : ''} ${allSizes ? 'disabled' : ''} /> ${escapeHtml(s.name)}</label>`
					)
					.join('')}
			</div>
		</div>`;
}

/** The Sizes section of the canvas right-click menu (SIZ-2) for elements `ids`. */
export function sizeMenuEntries(
	sketch: SketchDocument,
	ids: string[]
): Array<{ label: string; checked: boolean; color?: string; run: () => void }> {
	const { sizes } = sketch.sizeSettings;
	if (!sizes.length || !ids.length) return [];
	const memberships = ids.map(id => {
		const entity = sketch.getSizedEntity(id);
		return entity && entitySizes(entity, sketch.sizeSettings);
	});
	const allSizes = memberships.every(m => !m);
	const on = new Set(sizes.map(s => s.id).filter(id => allSizes || memberships.every(m => !m || m.includes(id))));
	return [
		{ label: 'All sizes', checked: allSizes, run: () => sketch.setEntitySizes(ids, []) },
		...sizes.map(s => ({
			label: s.name,
			checked: on.has(s.id),
			color: s.color,
			run: () => {
				const next = new Set(on);
				if (next.has(s.id)) next.delete(s.id);
				else next.add(s.id);
				// Every size, or none, is the default: on all sizes.
				sketch.setEntitySizes(ids, next.size === sizes.length ? [] : sizes.map(x => x.id).filter(id => next.has(id)));
			},
		})),
	];
}

export function bindSizeMembershipCard(container: HTMLElement, sketch: SketchDocument): void {
	const card = container.querySelector<HTMLElement>('#size-membership');
	if (!card) return;
	card.addEventListener('change', e => {
		const target = e.target as HTMLInputElement;
		// The sidebar does not redraw while one of its inputs has focus.
		target.blur();
		const ids = selectedSizedIds(sketch);
		if (target.matches('[data-size-all]')) {
			// Leaving "All sizes" starts the selection on the active size alone.
			const active = sketch.sizeSettings.active ?? sketch.sizeSettings.sizes[0]?.id;
			sketch.setEntitySizes(ids, target.checked || !active ? [] : [active]);
			return;
		}
		const chosen = Array.from(card.querySelectorAll<HTMLInputElement>('[data-size-id]'))
			.filter(input => input.checked)
			.map(input => input.dataset.sizeId!);
		// Unchecking the last size puts the selection back on every size.
		sketch.setEntitySizes(ids, chosen);
	});
}
