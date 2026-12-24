import type { SketchDocument } from '../model/sketch';
import { newViewId, VIEW_WORDS, type ViewDef, viewColor } from '../model/views';
import { escapeHtml } from './panels/inspector/inlineValueControl';
import type { SettingsSection } from './projectSettingsDialog';

/** The Views section of Project Settings: the views and the word for them (VIEW-1, VIEW-5). */
export function viewsSection(getSketch: () => SketchDocument): SettingsSection {
	return {
		id: 'views',
		label: 'Views',
		markup: `
			<div class="svg-export-row">
				<label for="view-word">Call them</label>
				<span class="view-word">
					<select id="view-word" name="viewWord">
						${VIEW_WORDS.map(w => `<option value="${w}">${w}s</option>`).join('')}
						<option value="custom">Your own word…</option>
					</select>
					<input type="text" name="viewWordCustom" aria-label="Your word for a view" placeholder="e.g. Style" hidden />
				</span>
			</div>
			<ol class="size-list" aria-label="Views"></ol>
			<div class="svg-export-row">
				<button type="button" class="btn-header" data-action="add"></button>
			</div>
			<p>A view is a variation of the pattern. Pieces and elements are in every view unless you choose
			some: from the inspector for elements, and from the pieces panel for pieces.</p>`,
		bind: section => {
			const list = section.querySelector<HTMLOListElement>('.size-list')!;
			const wordSelect = section.querySelector<HTMLSelectElement>('[name="viewWord"]')!;
			const wordInput = section.querySelector<HTMLInputElement>('[name="viewWordCustom"]')!;
			const addButton = section.querySelector<HTMLButtonElement>('[data-action="add"]')!;
			const set = (changes: Partial<{ views: ViewDef[]; word: string }>) => {
				const sketch = getSketch();
				sketch.setViewSettings({ ...sketch.viewSettings, ...changes });
				fill();
			};
			const fill = () => {
				const { views, word } = getSketch().viewSettings;
				const known = (VIEW_WORDS as readonly string[]).includes(word);
				wordSelect.value = known ? word : 'custom';
				wordInput.hidden = known;
				if (!known) wordInput.value = word;
				addButton.textContent = `Add ${word.toLowerCase()}`;
				// The tab is named with the project's word.
				const tab = document.getElementById('settings-tab-views');
				if (tab) tab.textContent = `${word}s`;
				list.innerHTML = views.length
					? views
							.map(
								(v, i) => `
						<li data-view-id="${escapeHtml(v.id)}">
							<input type="color" value="${v.color}" aria-label="Color of ${escapeHtml(v.name)}" />
							<input type="text" value="${escapeHtml(v.name)}" aria-label="${escapeHtml(word)} name" required />
							<button type="button" class="btn-header btn-icon" data-move="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
							<button type="button" class="btn-header btn-icon" data-move="1" aria-label="Move down" ${i === views.length - 1 ? 'disabled' : ''}>↓</button>
							<button type="button" class="btn-header btn-icon" data-delete aria-label="Delete ${escapeHtml(v.name)}">×</button>
						</li>`
							)
							.join('')
					: `<li class="size-list-empty">No ${escapeHtml(word.toLowerCase())}s: everything is in one.</li>`;
			};
			wordSelect.addEventListener('change', () => {
				if (wordSelect.value === 'custom') {
					wordInput.hidden = false;
					wordInput.focus();
				} else set({ word: wordSelect.value });
			});
			wordInput.addEventListener('change', () => {
				if (wordInput.value.trim()) set({ word: wordInput.value.trim() });
			});
			addButton.addEventListener('click', () => {
				const { views, word } = getSketch().viewSettings;
				set({
					views: [
						...views,
						{
							id: newViewId(views),
							name: `${word} ${String.fromCharCode(65 + (views.length % 26))}`,
							color: viewColor(views.length),
						},
					],
				});
				list.querySelector<HTMLInputElement>('li:last-child input[type="text"]')?.select();
			});
			list.addEventListener('change', e => {
				const item = (e.target as HTMLElement).closest<HTMLElement>('[data-view-id]');
				if (!item) return;
				const name = item.querySelector<HTMLInputElement>('input[type="text"]')!.value.trim();
				const color = item.querySelector<HTMLInputElement>('input[type="color"]')!.value;
				if (!name) return;
				set({
					views: getSketch().viewSettings.views.map(v => (v.id === item.dataset.viewId ? { ...v, name, color } : v)),
				});
			});
			list.addEventListener('click', e => {
				const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
				const id = button?.closest<HTMLElement>('[data-view-id]')?.dataset.viewId;
				if (!button || !id) return;
				const views = [...getSketch().viewSettings.views];
				const index = views.findIndex(v => v.id === id);
				// Deleting a view leaves what was only in it in every view (VIEW-1): its id is no longer known.
				if (button.hasAttribute('data-delete')) views.splice(index, 1);
				else {
					const to = index + Number(button.dataset.move);
					[views[index], views[to]] = [views[to], views[index]];
				}
				set({ views });
			});
			return { fill };
		},
	};
}
