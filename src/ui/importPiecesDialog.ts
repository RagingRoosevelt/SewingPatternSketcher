import type { SketchDocument } from '../model/sketch';
import { escapeHtml } from './panels/inspector/inlineValueControl';

export function importPiecesDialogMarkup(): string {
	return `
		<dialog class="svg-export-dialog" id="import-pieces-dialog" aria-labelledby="import-pieces-title">
			<form method="dialog">
				<h2 id="import-pieces-title">Import pieces</h2>
				<p id="import-pieces-file"></p>
				<fieldset>
					<legend>Pieces to bring in</legend>
					<div id="import-pieces-list"></div>
				</fieldset>
				<p class="print-help">Parameters this project lacks are added; where both files define one, this project's
					definition is kept. Sizes are matched by name; elements on sizes this project lacks go on all sizes.</p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-cancel-import-pieces">Cancel</button>
					<button type="submit" class="btn-header primary" id="btn-confirm-import-pieces">Import</button>
				</div>
			</form>
		</dialog>`;
}

/** Lists another project's pieces to choose from (PCE-9); onImport gets the chosen piece ids. */
export function bindImportPiecesDialog(
	dialog: HTMLDialogElement,
	onImport: (source: SketchDocument, pieceIds: string[]) => void
): { open: (source: SketchDocument, fileName: string) => void } {
	const form = dialog.querySelector('form')!;
	const list = dialog.querySelector<HTMLElement>('#import-pieces-list')!;
	const importButton = dialog.querySelector<HTMLButtonElement>('#btn-confirm-import-pieces')!;
	let source: SketchDocument | null = null;
	const chosen = () => Array.from(list.querySelectorAll<HTMLInputElement>('input:checked'), input => input.value);
	list.addEventListener('change', () => {
		importButton.disabled = !chosen().length;
	});
	form.addEventListener('submit', e => {
		e.preventDefault();
		const ids = chosen();
		if (source && ids.length) onImport(source, ids);
		dialog.close();
	});
	dialog.querySelector('#btn-cancel-import-pieces')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('keydown', e => e.stopPropagation());
	return {
		open: (from, fileName) => {
			source = from;
			dialog.querySelector('#import-pieces-file')!.textContent = `From ${fileName}`;
			list.innerHTML = from.pieces
				.map(p => `<label><input type="checkbox" value="${escapeHtml(p.id)}" checked /> ${escapeHtml(p.name)}</label>`)
				.join('');
			importButton.disabled = !from.pieces.length;
			dialog.showModal();
		},
	};
}
