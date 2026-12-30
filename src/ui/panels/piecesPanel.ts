import type { SketchDocument } from '../../model/sketch';
import { layoutGroups, type PieceRecord } from '../../model/pieces';
import {
	addGhost,
	moveSizeToGroup,
	movePieceInList,
	removeGhost,
	renamePiece,
	setGhostHidden,
	setGhostPlacement,
	setPieceNotes,
	setPieceViews,
	setSizeGrouping,
} from '../../model/pieceOperations';
import { entityViews, isHiddenByView } from '../../model/views';
import { formatLength, lengthSuffix } from '../../model/units';
import { escapeHtml } from './inspector/inlineValueControl';
import { ICONS } from '../icons';
import { renderNoteMarkdown } from '../markdown';

/** What the piece list asks the app to do; the app owns the viewport each piece keeps. */
export interface PieceActions {
	switchTo(id: string): void;
	add(copyOf?: string): void;
	remove(id: string): void;
	/** Opens the editor that places a size group's sizes relative to each other (PCE-11). */
	arrange(pieceId: string, groupId: string): void;
}

/** Which views the piece is in (VIEW-2): all, or the checked ones; checking one from "All" picks it alone. */
function pieceViewsMarkup(sketch: SketchDocument, piece: PieceRecord): string {
	const { views, word } = sketch.viewSettings;
	if (!views.length) return '';
	const on = entityViews(piece, sketch.viewSettings);
	const title = escapeHtml(`${word}s`);
	return `<div class="size-membership piece-views">
		<div class="inspector-row"><span class="inspector-param-label">${title}</span></div>
		<label class="size-membership-all"><input type="checkbox" data-piece-views-all ${on ? '' : 'checked'} /> All ${title.toLowerCase()}</label>
		<div class="size-membership-list">
			${views
				.map(
					v =>
						`<label style="--size-color: ${v.color}"><input type="checkbox" data-piece-view="${escapeHtml(v.id)}" ${on?.includes(v.id) ? 'checked' : ''} /> ${escapeHtml(v.name)}</label>`
				)
				.join('')}
		</div>
	</div>`;
}

/** How a piece's sizes print as layout elements: together, each apart, or in custom groups (PCE-11). */
function sizeLayoutMarkup(sketch: SketchDocument, piece: PieceRecord): string {
	const sizes = sketch.sizeSettings.sizes;
	if (sizes.length < 2) return '';
	const groups = layoutGroups(
		piece,
		sizes.map(s => s.id)
	);
	const mode = !piece.sizeGroups
		? 'together'
		: groups.length === sizes.length && groups.every(g => g.sizeIds.length === 1)
			? 'separate'
			: 'custom';
	const name = (id: string) => escapeHtml(sizes.find(s => s.id === id)?.name ?? id);
	const option = (value: string, label: string) =>
		`<option value="${value}"${mode === value ? ' selected' : ''}>${label}</option>`;
	return `<div class="piece-size-layout">
		<label class="svg-export-row">Print layout
			<select data-size-grouping aria-label="How the sizes print as layout elements">
				${option('together', 'All sizes as one element')}
				${option('separate', 'Each size as its own element')}
				${option('custom', 'Groups of sizes')}
			</select>
		</label>
		${
			mode === 'custom'
				? sizes
						.map(size => {
							const at = groups.findIndex(g => g.sizeIds.includes(size.id));
							return `<label class="svg-export-row">${escapeHtml(size.name)}
						<select data-size-group="${escapeHtml(size.id)}" aria-label="Group of size ${escapeHtml(size.name)}">
							${groups.map((_, i) => `<option value="${i}"${i === at ? ' selected' : ''}>Group ${i + 1}</option>`).join('')}
							<option value="${groups.length}">New group</option>
						</select>
					</label>`;
						})
						.join('')
				: ''
		}
		${groups
			.filter(g => g.sizeIds.length > 1)
			.map(
				g =>
					`<button type="button" class="btn-header" data-arrange-group="${escapeHtml(g.id)}">Arrange ${g.sizeIds.map(name).join(', ')}…</button>`
			)
			.join('')}
	</div>`;
}

/** The piece's notes (PCE-14): Markdown in a plain text box, and its preview once there is any. */
function notesMarkup(piece: PieceRecord): string {
	const notes = piece.notes ?? '';
	return `<div class="piece-notes">
		<label class="inspector-param-label" for="piece-notes-text">Notes</label>
		<textarea id="piece-notes-text" class="layout-info-text piece-notes-text" data-piece-notes rows="3" spellcheck="true" placeholder="Markdown: # heading, **bold**, *italic*, - list">
${escapeHtml(notes)}</textarea>
		<div class="piece-notes-preview" data-piece-notes-preview aria-label="Notes preview"${notes.trim() ? '' : ' hidden'}>${renderNoteMarkdown(notes)}</div>
	</div>`;
}

/** Sidebar list of pattern pieces (PCE-5), the active piece's ghosts, size grouping and notes. */
export function renderPiecesPanel(sketch: SketchDocument): string {
	const name = (id: string) => sketch.pieces.find(p => p.id === id)?.name ?? id;
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	const field = (key: 'x' | 'y' | 'rotation', label: string, value: number, suffix: string, ghost = '') =>
		`<label class="piece-place-field">${label}<input type="text" data-place="${key}"${ghost ? ` data-ghost="${escapeHtml(ghost)}" aria-label="${label} of ghost"` : ''}${key === 'rotation' ? '' : ' data-expression'} value="${escapeHtml(value === 0 ? '0' : key === 'rotation' ? String(Number(value.toFixed(2))) : formatLength(value))}" autocomplete="off" spellcheck="false" /><span>${suffix}</span></label>`;
	// The selected piece's own settings sit in their own section, below the picker.
	const settings = active
		? (
				pieceViewsMarkup(sketch, active) +
				ghostsMarkup(sketch, active, field, name) +
				sizeLayoutMarkup(sketch, active) +
				notesMarkup(active)
			).trim()
		: '';
	return `
		<div class="tree-group pieces-panel" id="pieces-panel">
			<div class="tree-header"><span class="tree-title">Pieces (${sketch.pieces.length})</span>
				<button type="button" class="btn-header btn-icon" data-piece-action="add" title="Add piece" aria-label="Add piece">+</button>
			</div>
			<ol class="piece-list">
				${sketch.pieces
					.map(
						(p, i) => `
					<li class="piece-item${p.id === sketch.activePieceId ? ' is-active' : ''}${isHiddenByView(p, sketch.viewSettings) ? ' is-dimmed' : ''}" data-piece-id="${escapeHtml(p.id)}">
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
			${settings ? `<section class="piece-settings" aria-label="Settings for ${escapeHtml(active.name)}"><div class="tree-title piece-settings-title">${escapeHtml(active.name)}</div>${settings}</section>` : ''}
		</div>`;
}

function ghostsMarkup(
	sketch: SketchDocument,
	active: PieceRecord | undefined,
	field: (key: 'x' | 'y' | 'rotation', label: string, value: number, suffix: string, ghost?: string) => string,
	name: (id: string) => string
): string {
	return `${
		active && sketch.pieces.length > 1
			? `<div class="piece-ghosts">
				<label class="piece-ghost-add">Ghost of
					<select data-ghost-add aria-label="Show a ghost of another piece">
						<option value="">Add…</option>
						${sketch.pieces
							.filter(p => p.id !== active.id)
							.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
							.join('')}
					</select>
				</label>
				${(active.ghosts ?? [])
					.map(
						g => `<div class="piece-ghost${g.hidden ? ' is-hidden' : ''}" data-ghost-row="${escapeHtml(g.id)}">
					<span class="piece-ghost-name">${escapeHtml(name(g.pieceId))}</span>
					<button type="button" class="btn-header btn-icon" data-ghost-visible="${escapeHtml(g.id)}" aria-pressed="${!g.hidden}" aria-label="${g.hidden ? 'Show' : 'Hide'} ghost of ${escapeHtml(name(g.pieceId))}" title="${g.hidden ? 'Show' : 'Hide'}">${g.hidden ? ICONS.eye_off : ICONS.eye}</button>
					<button type="button" class="btn-header btn-icon" data-ghost-remove="${escapeHtml(g.id)}" aria-label="Remove ghost of ${escapeHtml(name(g.pieceId))}" title="Remove">×</button>
					<div class="piece-place">
						${field('x', 'X', g.placement.x, lengthSuffix(), g.id)}
						${field('y', 'Y', g.placement.y, lengthSuffix(), g.id)}
						${field('rotation', 'Rotation', g.placement.rotation, '°', g.id)}
					</div>
				</div>`
					)
					.join('')}
			</div>`
			: ''
	}`;
}

export function bindPiecesPanel(
	container: HTMLElement,
	sketch: SketchDocument,
	actions: PieceActions | undefined
): void {
	const panel = container.querySelector<HTMLElement>('#pieces-panel');
	if (!panel || !actions) return;
	panel.addEventListener('click', e => {
		const arrange = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-arrange-group]');
		if (arrange) return actions.arrange(sketch.activePieceId, arrange.getAttribute('data-arrange-group')!);
		const visible = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ghost-visible]');
		if (visible) {
			const id = visible.dataset.ghostVisible!;
			const shown = sketch.pieces.find(p => p.id === sketch.activePieceId)?.ghosts?.find(g => g.id === id);
			return shown && setGhostHidden(sketch, id, !shown.hidden);
		}
		const ghost = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ghost-remove]');
		if (ghost) return removeGhost(sketch, ghost.dataset.ghostRemove!);
		const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-piece-action]');
		if (!button) return;
		const id = button.closest<HTMLElement>('[data-piece-id]')?.dataset.pieceId;
		const action = button.dataset.pieceAction;
		if (action === 'add') return actions.add();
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
		if (input.matches('[data-piece-views-all]')) {
			// Leaving "All" starts the piece in the active view alone.
			const first = sketch.viewSettings.active ?? sketch.viewSettings.views[0]?.id;
			setPieceViews(sketch, active.id, input.checked || !first ? [] : [first]);
			return;
		}
		if (input.matches('[data-piece-view]')) {
			const chosen = Array.from(panel.querySelectorAll<HTMLInputElement>('[data-piece-view]'))
				.filter(box => box.checked)
				.map(box => box.dataset.pieceView!);
			setPieceViews(sketch, active.id, chosen);
			return;
		}
		if (input.matches('[data-size-grouping]')) {
			const mode = input.value;
			setSizeGrouping(sketch, active.id, mode === 'separate' || mode === 'custom' ? mode : 'together');
			return;
		}
		const sizeId = input.getAttribute('data-size-group');
		if (sizeId) {
			moveSizeToGroup(sketch, active.id, sizeId, Number(input.value));
			return;
		}
		if (input.matches('[data-ghost-add]')) {
			if (input.value) addGhost(sketch, input.value);
			return;
		}
		if (input.classList.contains('piece-name')) {
			renamePiece(sketch, active.id, input.value);
			return;
		}
		if (input.matches('[data-piece-notes]')) {
			setPieceNotes(sketch, active.id, input.value);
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
		const ghostId = input.dataset.ghost;
		const ghost = ghostId && active.ghosts?.find(g => g.id === ghostId);
		if (ghost) setGhostPlacement(sketch, ghost.id, { ...ghost.placement, [key]: value });
	});
	// Notes are kept as they are typed, so they reach the recovery copy and count as unsaved work.
	panel.addEventListener('input', e => {
		const box = e.target as HTMLTextAreaElement;
		if (!box.matches('[data-piece-notes]')) return;
		setPieceNotes(sketch, sketch.activePieceId, box.value);
		const preview = panel.querySelector<HTMLElement>('[data-piece-notes-preview]');
		if (!preview) return;
		preview.innerHTML = renderNoteMarkdown(box.value);
		preview.hidden = !box.value.trim();
	});
	// Typing in the panel is no canvas shortcut.
	panel.addEventListener('keydown', e => {
		if ((e.target as HTMLElement).matches('input, textarea')) e.stopPropagation();
	});
}
