import type { SketchDocument } from '../model/sketch';
import {
	SIZE_LINE_STYLES,
	SIZE_TEMPLATES,
	lineStyleName,
	newSizeId,
	sizeColor,
	sizeDash,
	sizesFromTemplate,
	type SizeDef,
} from '../model/sizes';
import type { SettingsSection } from './projectSettingsDialog';
import { escapeHtml } from './panels/inspector/inlineValueControl';

/** The Sizes section of Project Settings: the size range, from a template or DIY (SIZ-1, SIZ-4). */
export function sizesSection(getSketch: () => SketchDocument): SettingsSection {
	return {
		id: 'sizes',
		label: 'Sizes',
		markup: `
			<div class="svg-export-row">
				<select name="sizeTemplate" aria-label="Size template">
					${SIZE_TEMPLATES.map(t => `<option value="${t.id}">${t.label}</option>`).join('')}
				</select>
				<button type="button" class="btn-header" data-action="template">Use template</button>
			</div>
			<ol class="size-list" aria-label="Sizes"></ol>
			<div class="svg-export-row">
				<button type="button" class="btn-header" data-action="add">Add size</button>
			</div>
			<p>Every size is a layer in every pattern piece. Put elements on sizes from the inspector;
			choose the active and visible sizes from the Sizes button in the header.</p>`,
		bind: section => {
			const list = section.querySelector<HTMLOListElement>('.size-list')!;
			const set = (sizes: SizeDef[]) => {
				const sketch = getSketch();
				sketch.setSizeSettings({ ...sketch.sizeSettings, sizes });
				fill();
			};
			const remove = (size: SizeDef): boolean => {
				const sketch = getSketch();
				const count = sketch.entitiesOnlyOnSize(size.id).length;
				if (count && !window.confirm(`Delete size ${size.name}? ${count} element(s) only on it will be deleted.`)) {
					return false;
				}
				sketch.deleteSize(size.id);
				return true;
			};
			// Line style choices: by place in the range, the named styles, and the size's own pattern if not one of them.
			const styleOptions = (sizes: SizeDef[], s: SizeDef) => {
				const own = s.dash && !SIZE_LINE_STYLES.some(n => n.dash.join() === s.dash!.join());
				return [
					`<option value="auto" ${s.dash ? '' : 'selected'}>Auto (${lineStyleName(sizeDash(sizes, { ...s, dash: undefined }))})</option>`,
					...SIZE_LINE_STYLES.map(
						n =>
							`<option value="${JSON.stringify(n.dash)}" ${s.dash && !own && n.dash.join() === s.dash.join() ? 'selected' : ''}>${n.name}</option>`
					),
					own ? `<option value="${JSON.stringify(s.dash)}" selected>${lineStyleName(s.dash!)}</option>` : '',
				].join('');
			};
			const fill = () => {
				const { sizes } = getSketch().sizeSettings;
				list.innerHTML = sizes.length
					? sizes
							.map(
								(s, i) => `
						<li data-size-id="${escapeHtml(s.id)}">
							<input type="color" value="${s.color}" aria-label="Color of ${escapeHtml(s.name)}" />
							<input type="text" value="${escapeHtml(s.name)}" aria-label="Size name" required />
							<select data-dash aria-label="Line style of ${escapeHtml(s.name)}">${styleOptions(sizes, s)}</select>
							<button type="button" class="btn-header btn-icon" data-move="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
							<button type="button" class="btn-header btn-icon" data-move="1" aria-label="Move down" ${i === sizes.length - 1 ? 'disabled' : ''}>↓</button>
							<button type="button" class="btn-header btn-icon" data-delete aria-label="Delete ${escapeHtml(s.name)}">×</button>
						</li>`
							)
							.join('')
					: '<li class="size-list-empty">No sizes: every element is on one implicit size.</li>';
			};
			section.querySelector('[data-action="template"]')!.addEventListener('click', () => {
				const sketch = getSketch();
				const current = sketch.sizeSettings.sizes;
				const templateId = section.querySelector<HTMLSelectElement>('[name="sizeTemplate"]')!.value;
				if (current.length && !window.confirm(`Replace the ${current.length} current sizes?`)) return;
				for (const size of current) if (!remove(size)) return;
				const sizes = sizesFromTemplate(templateId);
				sketch.setSizeSettings({ sizes, active: sizes[0]?.id ?? null, hidden: [] });
				fill();
			});
			section.querySelector('[data-action="add"]')!.addEventListener('click', () => {
				const { sizes } = getSketch().sizeSettings;
				set([...sizes, { id: newSizeId(sizes), name: `Size ${sizes.length + 1}`, color: sizeColor(sizes.length) }]);
				list.querySelector<HTMLInputElement>('li:last-child input[type="text"]')?.select();
			});
			list.addEventListener('change', e => {
				const item = (e.target as HTMLElement).closest<HTMLElement>('[data-size-id]');
				if (!item) return;
				const id = item.dataset.sizeId!;
				const name = item.querySelector<HTMLInputElement>('input[type="text"]')!.value.trim();
				const color = item.querySelector<HTMLInputElement>('input[type="color"]')!.value;
				const style = item.querySelector<HTMLSelectElement>('select[data-dash]')!.value;
				if (!name) return;
				set(
					getSketch().sizeSettings.sizes.map(s => {
						if (s.id !== id) return s;
						const { dash: _old, ...rest } = s;
						return style === 'auto'
							? { ...rest, name, color }
							: { ...rest, name, color, dash: JSON.parse(style) as number[] };
					})
				);
			});
			list.addEventListener('click', e => {
				const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
				const id = button?.closest<HTMLElement>('[data-size-id]')?.dataset.sizeId;
				if (!button || !id) return;
				const sizes = [...getSketch().sizeSettings.sizes];
				const index = sizes.findIndex(s => s.id === id);
				if (button.hasAttribute('data-delete')) {
					if (remove(sizes[index])) fill();
					return;
				}
				const to = index + Number(button.dataset.move);
				[sizes[index], sizes[to]] = [sizes[to], sizes[index]];
				set(sizes);
			});
			return { fill };
		},
	};
}
