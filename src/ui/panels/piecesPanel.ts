import type { SketchDocument } from '../../model/sketch';
import { overlappingPieces } from '../../model/pieces';
import { movePieceInList, renamePiece, setPiecePlacement } from '../../model/pieceOperations';
import { formatLength, lengthSuffix } from '../../model/units';
import { escapeHtml } from './inspector/inlineValueControl';

/** What the piece list asks the app to do; the app owns the viewport each piece keeps. */
export interface PieceActions {
	switchTo(id: string): void;
	add(copyOf?: string): void;
	remove(id: string): void;
	showAll(): void;
	/** Shows or hides the other pieces behind the one being edited (PCE-5). */
	toggleOthers(): void;
	othersVisible(): boolean;
}

/** Sidebar list of pattern pieces (PCE-5) with the active piece's place on the sheet (PCE-3). */
export function renderPiecesPanel(sketch: SketchDocument, othersVisible = true): string {
	const overlaps = overlappingPieces(sketch);
	const name = (id: string) => sketch.pieces.find(p => p.id === id)?.name ?? id;
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	const field = (key: 'x' | 'y' | 'rotation', label: string, value: number, suffix: string) =>
		`<label class="piece-place-field">${label}<input type="text" data-place="${key}"${key === 'rotation' ? '' : ' data-expression'} value="${escapeHtml(value === 0 ? '0' : key === 'rotation' ? String(Number(value.toFixed(2))) : formatLength(value))}" autocomplete="off" spellcheck="false" /><span>${suffix}</span></label>`;
	return `
		<div class="tree-group pieces-panel" id="pieces-panel">
			<div class="tree-header"><span class="tree-title">Pieces (${sketch.pieces.length})</span>
				${
					sketch.pieces.length > 1
						? `<button type="button" class="btn-header btn-icon" data-piece-action="toggle-others" aria-pressed="${othersVisible}" title="${othersVisible ? 'Hide' : 'Show'} other pieces" aria-label="Show other pieces">${othersVisible ? '◉' : '○'}</button>`
						: ''
				}
				<button type="button" class="btn-header btn-icon" data-piece-action="show-all" title="Show all pieces" aria-label="Show all pieces">⤢</button>
				<button type="button" class="btn-header btn-icon" data-piece-action="add" title="Add piece" aria-label="Add piece">+</button>
			</div>
			<ol class="piece-list">
				${sketch.pieces
					.map(
						(p, i) => `
					<li class="piece-item${p.id === sketch.activePieceId ? ' is-active' : ''}" data-piece-id="${escapeHtml(p.id)}">
						${
							p.id === sketch.activePieceId
								? `<input type="text" class="piece-name" value="${escapeHtml(p.name)}" aria-label="Piece name" />`
								: `<button type="button" class="piece-switch" data-piece-action="switch">${escapeHtml(p.name)}</button>`
						}
						<button type="button" class="btn-header btn-icon" data-piece-action="up" aria-label="Move ${escapeHtml(p.name)} up" ${i === 0 ? 'disabled' : ''}>↑</button>
						<button type="button" class="btn-header btn-icon" data-piece-action="down" aria-label="Move ${escapeHtml(p.name)} down" ${i === sketch.pieces.length - 1 ? 'disabled' : ''}>↓</button>
						<button type="button" class="btn-header btn-icon" data-piece-action="duplicate" aria-label="Duplicate ${escapeHtml(p.name)}" title="Duplicate">⧉</button>
						<button type="button" class="btn-header btn-icon" data-piece-action="delete" aria-label="Delete ${escapeHtml(p.name)}" title="Delete" ${sketch.pieces.length === 1 ? 'disabled' : ''}>×</button>
					</li>`
					)
					.join('')}
			</ol>
			${
				active && sketch.pieces.length > 1
					? `<div class="piece-place" aria-label="Place on the sheet">
				${field('x', 'X', active.placement.x, lengthSuffix())}
				${field('y', 'Y', active.placement.y, lengthSuffix())}
				${field('rotation', 'Rotation', active.placement.rotation, '°')}
			</div>`
					: ''
			}
			${overlaps.map(([a, b]) => `<p class="piece-warning" role="alert">${escapeHtml(name(a))} and ${escapeHtml(name(b))} overlap on the sheet.</p>`).join('')}
		</div>`;
}

export function bindPiecesPanel(
	container: HTMLElement,
	sketch: SketchDocument,
	actions: PieceActions | undefined
): void {
	const panel = container.querySelector<HTMLElement>('#pieces-panel');
	if (!panel || !actions) return;
	panel.addEventListener('click', e => {
		const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-piece-action]');
		if (!button) return;
		const id = button.closest<HTMLElement>('[data-piece-id]')?.dataset.pieceId;
		const action = button.dataset.pieceAction;
		if (action === 'add') return actions.add();
		if (action === 'show-all') return actions.showAll();
		if (action === 'toggle-others') return actions.toggleOthers();
		if (!id) return;
		if (action === 'switch') actions.switchTo(id);
		else if (action === 'duplicate') actions.add(id);
		else if (action === 'delete') actions.remove(id);
		else if (action === 'up' || action === 'down') movePieceInList(sketch, id, action === 'up' ? -1 : 1);
	});
	panel.addEventListener('change', e => {
		const input = e.target as HTMLInputElement;
		const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
		if (!active) return;
		input.blur();
		if (input.classList.contains('piece-name')) {
			renamePiece(sketch, active.id, input.value);
			return;
		}
		const key = input.dataset.place as 'x' | 'y' | 'rotation' | undefined;
		if (!key) return;
		const entry = key === 'rotation' ? undefined : sketch.resolveEntry(input.value, 'length');
		const value = entry ? entry.value : Number(input.value);
		if (value === undefined || !Number.isFinite(value)) {
			input.setCustomValidity(entry?.error ?? 'Enter a number');
			input.reportValidity();
			return;
		}
		setPiecePlacement(sketch, active.id, { ...active.placement, [key]: value });
	});
	panel.addEventListener('keydown', e => {
		if ((e.target as HTMLElement).matches('input')) e.stopPropagation();
	});
}
