import type { SketchDocument } from '../model/sketch';
import { setActiveSize } from '../model/parameterOperations';
import { escapeHtml } from './panels/inspector/inlineValueControl';

/** Header control for the active size and which sizes are shown (SIZ-3, SIZ-8). */
export function sizeBarMarkup(): string {
	return `
		<div class="size-bar" id="size-bar" hidden>
			<button type="button" class="btn-header" id="btn-size-bar" aria-haspopup="true" aria-expanded="false" aria-controls="size-bar-menu">
				Size: <strong id="size-bar-active"></strong>
			</button>
			<div class="size-bar-menu" id="size-bar-menu" role="group" aria-label="Sizes" hidden></div>
		</div>`;
}

export function bindSizeBar(root: HTMLElement, sketch: SketchDocument, showError: (message: string) => void): void {
	const bar = root.querySelector<HTMLElement>('#size-bar')!;
	const button = root.querySelector<HTMLButtonElement>('#btn-size-bar')!;
	const menu = root.querySelector<HTMLElement>('#size-bar-menu')!;
	const activeLabel = root.querySelector<HTMLElement>('#size-bar-active')!;

	const renderMenu = () => {
		const { sizes, active, hidden } = sketch.sizeSettings;
		menu.innerHTML = `
			<div class="size-bar-head"><span>Active</span><span>Shown</span></div>
			${sizes
				.map(
					s => `
				<div class="size-bar-row" style="--size-color: ${s.color}">
					<label><input type="radio" name="activeSize" value="${escapeHtml(s.id)}" ${s.id === active ? 'checked' : ''} /> ${escapeHtml(s.name)}</label>
					${
						// The active size is always shown; its own choice comes back when another size is active.
						s.id === active
							? '<span class="size-bar-always" aria-hidden="true"></span>'
							: `<input type="checkbox" data-visible="${escapeHtml(s.id)}" aria-label="Show ${escapeHtml(s.name)}" ${hidden.includes(s.id) ? '' : 'checked'} />`
					}
				</div>`
				)
				.join('')}
			<button type="button" class="btn-header" data-show-all>Show all</button>`;
	};
	const update = () => {
		const { sizes, active } = sketch.sizeSettings;
		bar.hidden = !sizes.length;
		activeLabel.textContent = sizes.find(s => s.id === active)?.name ?? '—';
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
		const settings = sketch.sizeSettings;
		if (target.name === 'activeSize') {
			const result = setActiveSize(sketch, target.value);
			if (!result.success) showError(result.error ?? 'This size does not solve');
			update();
			return;
		}
		const id = target.dataset.visible;
		if (!id) return;
		const hidden = target.checked ? settings.hidden.filter(h => h !== id) : [...settings.hidden, id];
		sketch.setSizeSettings({ ...settings, hidden });
	});
	menu.addEventListener('click', e => {
		if (!(e.target as HTMLElement).matches('[data-show-all]')) return;
		sketch.setSizeSettings({ ...sketch.sizeSettings, hidden: [] });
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
