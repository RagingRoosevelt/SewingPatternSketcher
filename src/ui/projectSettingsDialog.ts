/** A tab of the Project Settings dialog (PRJ-1). */
export interface SettingsSection {
	id: string;
	label: string;
	markup: string;
	/** Binds the section once; returns how to refresh it from the sketch when the dialog opens. */
	bind: (section: HTMLElement) => { fill: () => void };
}

export function projectSettingsMarkup(sections: readonly SettingsSection[]): string {
	return `
		<dialog class="svg-export-dialog project-settings-dialog" id="project-settings-dialog" aria-labelledby="project-settings-title">
			<form method="dialog">
				<h2 id="project-settings-title">Project Settings</h2>
				<div class="settings-tabs" role="tablist">
					${sections
						.map(
							(s, i) =>
								`<button type="button" role="tab" id="settings-tab-${s.id}" aria-controls="settings-panel-${s.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${s.label}</button>`
						)
						.join('')}
				</div>
				${sections
					.map(
						(s, i) =>
							`<section class="settings-panel" role="tabpanel" id="settings-panel-${s.id}" aria-labelledby="settings-tab-${s.id}"${i === 0 ? '' : ' hidden'}>${s.markup}</section>`
					)
					.join('')}
				<div class="svg-export-actions">
					<button type="submit" class="btn-header primary">Done</button>
				</div>
			</form>
		</dialog>`;
}

export function bindProjectSettings(
	dialog: HTMLDialogElement,
	sections: readonly SettingsSection[]
): { open: (sectionId?: string) => void } {
	const tabs = sections.map(s => dialog.querySelector<HTMLButtonElement>(`#settings-tab-${s.id}`)!);
	const panels = sections.map(s => dialog.querySelector<HTMLElement>(`#settings-panel-${s.id}`)!);
	const bound = sections.map((s, i) => s.bind(panels[i]));
	const select = (index: number) => {
		tabs.forEach((tab, i) => {
			tab.setAttribute('aria-selected', String(i === index));
			tab.tabIndex = i === index ? 0 : -1;
			panels[i].hidden = i !== index;
		});
	};
	tabs.forEach((tab, i) => {
		tab.addEventListener('click', () => select(i));
		tab.addEventListener('keydown', e => {
			const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
			if (!step) return;
			const next = (i + step + tabs.length) % tabs.length;
			select(next);
			tabs[next].focus();
		});
	});
	dialog.addEventListener('keydown', e => e.stopPropagation());
	return {
		open: sectionId => {
			for (const b of bound) b.fill();
			const index = sectionId ? sections.findIndex(s => s.id === sectionId) : -1;
			if (index >= 0) select(index);
			dialog.showModal();
		},
	};
}
