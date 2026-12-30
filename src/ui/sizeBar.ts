import type { SketchDocument } from '../model/sketch';
import { setActiveSize } from '../model/parameterOperations';
import { escapeHtml } from './panels/inspector/inlineValueControl';

/**
 * A header picker for a layer kind: the active one, and which others are shown. Used for sizes
 * (SIZ-3, SIZ-8) and views (VIEW-3).
 */
interface LayerBarConfig {
	/** Element id prefix: `${key}-bar`. */
	key: string;
	/** The kind's name, for the button and menu. */
	label: () => string;
	settings: () => Readonly<{
		items: readonly { id: string; name: string; color: string }[];
		active: string | null;
		hidden: readonly string[];
	}>;
	setActive: (id: string) => { success: boolean; error?: string };
	setHidden: (hidden: string[]) => void;
}

function layerBarMarkup(key: string): string {
	return `
		<div class="size-bar" id="${key}-bar" hidden>
			<button type="button" class="btn-header" id="btn-${key}-bar" aria-haspopup="true" aria-expanded="false" aria-controls="${key}-bar-menu">
				<span id="${key}-bar-label"></span><strong id="${key}-bar-active"></strong>
			</button>
			<div class="size-bar-menu" id="${key}-bar-menu" role="group" hidden></div>
		</div>`;
}

function bindLayerBar(
	root: HTMLElement,
	sketch: SketchDocument,
	config: LayerBarConfig,
	showError: (m: string) => void
) {
	const { key } = config;
	const bar = root.querySelector<HTMLElement>(`#${key}-bar`)!;
	const button = root.querySelector<HTMLButtonElement>(`#btn-${key}-bar`)!;
	const menu = root.querySelector<HTMLElement>(`#${key}-bar-menu`)!;
	const label = root.querySelector<HTMLElement>(`#${key}-bar-label`)!;
	const activeLabel = root.querySelector<HTMLElement>(`#${key}-bar-active`)!;

	const renderMenu = () => {
		const { items, active, hidden } = config.settings();
		menu.setAttribute('aria-label', config.label());
		menu.innerHTML = `
			<div class="size-bar-head"><span>Active</span><span>Shown</span></div>
			${items
				.map(
					s => `
				<div class="size-bar-row" style="--size-color: ${s.color}">
					<label><input type="radio" name="active-${key}" value="${escapeHtml(s.id)}" ${s.id === active ? 'checked' : ''} /> ${escapeHtml(s.name)}</label>
					${
						// The active one is always shown; its own choice comes back when another is active.
						s.id === active
							? '<span class="size-bar-always" aria-hidden="true"></span>'
							: `<input type="checkbox" data-visible="${escapeHtml(s.id)}" aria-label="Show ${escapeHtml(s.name)}" ${hidden.includes(s.id) ? '' : 'checked'} />`
					}
				</div>`
				)
				.join('')}
			${
				// With every one shown, hide them all instead (the active one stays shown).
				items.every(s => s.id === active || !hidden.includes(s.id))
					? '<button type="button" class="btn-header" data-hide-all>Hide all</button>'
					: '<button type="button" class="btn-header" data-show-all>Show all</button>'
			}`;
	};
	const update = () => {
		const { items, active } = config.settings();
		bar.hidden = !items.length;
		label.textContent = `${config.label()}:`;
		activeLabel.textContent = items.find(s => s.id === active)?.name ?? '—';
		if (!menu.hidden) renderMenu();
	};
	const close = () => {
		menu.hidden = true;
		button.setAttribute('aria-expanded', 'false');
	};

	button.addEventListener('click', () => {
		if (!menu.hidden) return close();
		renderMenu();
		menu.hidden = false;
		button.setAttribute('aria-expanded', 'true');
	});
	menu.addEventListener('change', e => {
		const target = e.target as HTMLInputElement;
		if (target.name === `active-${key}`) {
			const result = config.setActive(target.value);
			if (!result.success) showError(result.error ?? 'This choice does not solve');
			update();
			return;
		}
		const id = target.dataset.visible;
		if (!id) return;
		const { hidden } = config.settings();
		config.setHidden(target.checked ? hidden.filter(h => h !== id) : [...hidden, id]);
	});
	menu.addEventListener('click', e => {
		const target = e.target as HTMLElement;
		if (target.matches('[data-show-all]')) config.setHidden([]);
		else if (target.matches('[data-hide-all]')) config.setHidden(config.settings().items.map(s => s.id));
	});
	menu.addEventListener('keydown', e => {
		e.stopPropagation();
		if (e.key === 'Escape') {
			close();
			button.focus();
		}
	});
	document.addEventListener('pointerdown', e => {
		if (!bar.contains(e.target as Node)) close();
	});
	sketch.onChange(update);
	update();
}

/** Header pickers for the active size and view, and which are shown (SIZ-3, SIZ-8, VIEW-3). */
export function sizeBarMarkup(): string {
	return layerBarMarkup('size') + layerBarMarkup('view');
}

export function bindSizeBar(root: HTMLElement, sketch: SketchDocument, showError: (message: string) => void): void {
	bindLayerBar(
		root,
		sketch,
		{
			key: 'size',
			label: () => 'Size',
			settings: () => ({ ...sketch.sizeSettings, items: sketch.sizeSettings.sizes }),
			setActive: id => setActiveSize(sketch, id),
			setHidden: hidden => sketch.setSizeSettings({ ...sketch.sizeSettings, hidden }),
		},
		showError
	);
	bindLayerBar(
		root,
		sketch,
		{
			key: 'view',
			label: () => sketch.viewSettings.word,
			settings: () => ({ ...sketch.viewSettings, items: sketch.viewSettings.views }),
			setActive: id => {
				sketch.setViewSettings({ ...sketch.viewSettings, active: id });
				return { success: true };
			},
			setHidden: hidden => sketch.setViewSettings({ ...sketch.viewSettings, hidden }),
		},
		showError
	);
}
