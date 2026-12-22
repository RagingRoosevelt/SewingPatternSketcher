import changelogRaw from '../../CHANGELOG.md?raw';
import roadmapRaw from '../../ROADMAP.md?raw';
import { changelogMarkdown } from '../model/changelog';
import { renderMarkdown } from './markdown';

export type HelpPage = 'about' | 'changelog' | 'roadmap';

const ABOUT = `# Sewing Pattern Sketcher

Draft sewing patterns that stay editable: dimensions, constraints and named measurements keep a
pattern in shape as you change it, for every size at once. It runs in your browser, works offline,
and keeps your files on your computer.

Source code and issues: [github.com/RagingRoosevelt/SewingPatternSketcher](https://github.com/RagingRoosevelt/SewingPatternSketcher).
Released under the Apache License 2.0.

## Credits

- Built on [SVG Sketcher](https://github.com/damir3/SVGSketcher) by damir3 (Apache License 2.0),
  its parametric drawing and constraint solver.
- Logo: "Pattern" from [SVG Repo](https://www.svgrepo.com/svg/153702/pattern).
- PDFs are made with [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT).
- Text outlines come from [opentype.js](https://github.com/opentypejs/opentype.js) (MIT).
- Text is drawn in the [Liberation fonts](https://github.com/liberationfonts/liberation-fonts) by
  Red Hat (SIL Open Font License 1.1), in place of Arial, Times New Roman and Courier New.
- Offline support uses [Workbox](https://github.com/GoogleChrome/workbox) (MIT).
- The geometry kernel uses [wasm-bindgen](https://github.com/rustwasm/wasm-bindgen) (MIT or Apache 2.0).
`;

const PAGES: Record<HelpPage, { label: string; html: () => string }> = {
	about: { label: 'About', html: () => renderMarkdown(ABOUT) },
	changelog: { label: 'Changelog', html: () => renderMarkdown(changelogMarkdown(changelogRaw)) },
	roadmap: { label: 'Roadmap', html: () => renderMarkdown(roadmapRaw) },
};

export function helpDialogMarkup(): string {
	return `
		<dialog class="svg-export-dialog help-dialog" id="help-dialog" aria-label="Help">
			<form method="dialog">
				<div class="settings-tabs" role="tablist" aria-label="Help pages">
					${Object.entries(PAGES)
						.map(
							([id, p]) =>
								`<button type="button" role="tab" data-help-page="${id}" aria-controls="help-body">${p.label}</button>`
						)
						.join('')}
				</div>
				<div class="help-body" id="help-body" role="tabpanel" tabindex="0"></div>
				<div class="svg-export-actions">
					<button type="submit" class="btn-header primary">Close</button>
				</div>
			</form>
		</dialog>`;
}

/** Help › About, Changelog and Roadmap, in one dialog with a tab for each. */
export function bindHelpDialog(dialog: HTMLDialogElement): { open: (page: HelpPage) => void } {
	const body = dialog.querySelector<HTMLElement>('#help-body')!;
	const show = (page: HelpPage) => {
		for (const tab of Array.from(dialog.querySelectorAll<HTMLElement>('[data-help-page]'))) {
			tab.setAttribute('aria-selected', String(tab.getAttribute('data-help-page') === page));
		}
		body.innerHTML = PAGES[page].html();
		body.scrollTop = 0;
	};
	dialog.addEventListener('click', e => {
		const tab = (e.target as Element).closest('[data-help-page]');
		if (tab) show(tab.getAttribute('data-help-page') as HelpPage);
	});
	return {
		open: page => {
			show(page);
			if (!dialog.open) dialog.showModal();
		},
	};
}
