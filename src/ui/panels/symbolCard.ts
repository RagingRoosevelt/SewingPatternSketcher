import type { SketchDocument } from '../../model/sketch';
import {
	DEFAULT_LABEL,
	notchLook,
	SYMBOL_LABELS,
	symbolOf,
	updateSymbol,
	type PatternSymbol,
} from '../../model/symbols';
import { formatLength, lengthSuffix } from '../../model/units';
import { escapeHtml } from './inspector/inlineValueControl';
import { selectedSizedIds } from './sizeMembership';

/** The one symbol the selection belongs to, if it belongs to exactly one. */
function selectedSymbol(sketch: SketchDocument): PatternSymbol | undefined {
	const symbols = new Set(selectedSizedIds(sketch).map(id => symbolOf(sketch, id)));
	return symbols.size === 1 ? [...symbols][0] : undefined;
}

const option = (value: string, label: string, current: string | undefined) =>
	`<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`;
const check = (key: string, label: string, on: boolean | undefined) =>
	`<label><input type="checkbox" data-symbol-key="${key}" ${on ? 'checked' : ''} /> ${label}</label>`;

/** Inspector card for a selected symbol's options (SYM-3 to SYM-9a, SYM-12). */
export function renderSymbolCard(sketch: SketchDocument): string {
	const symbol = selectedSymbol(sketch);
	if (!symbol) return '';
	const rows: string[] = [];
	if ('lineId' in symbol) {
		rows.push(
			// Without a label of its own it prints the project graphic's wording, else the type's (SYM-14).
			`<label class="symbol-row">Label <input type="text" data-symbol-key="label" value="${escapeHtml(symbol.label ?? '')}" placeholder="${escapeHtml(sketch.customSymbols[symbol.type]?.label?.text ?? DEFAULT_LABEL[symbol.type] ?? 'None')}" /></label>`
		);
		if (symbol.type === 'buttonhole') rows.push(check('keyhole', 'Keyhole (bar at one end)', symbol.keyhole));
		if (symbol.type === 'place_on_fold') rows.push(check('side', 'Bracket on the other side', symbol.side === -1));
	} else if ('pointId' in symbol) {
		if (symbol.type === 'notch') {
			const look = notchLook(symbol);
			rows.push(
				`<label class="symbol-row">Count <select data-symbol-key="count">${[1, 2, 3].map(n => option(String(n), String(n), String(symbol.count ?? 1))).join('')}</select></label>`,
				`<label class="symbol-row">Style <select data-symbol-key="notchStyle">${option('triangle', 'Triangle', look.shape)}${option('slit', 'Slit', look.shape)}${option('slot', 'Slot', look.shape)}</select></label>`,
				// The one control for which way it goes: across its edge, out of the piece or into it.
				`<div class="symbol-row">Direction: ${look.direction === 'out' ? 'out of the piece' : 'into the piece'} <button type="button" class="btn-header" data-notch-flip title="Point the notch the other way across its edge">Flip direction</button></div>`
			);
		} else if (symbol.type === 'button') {
			rows.push(
				`<label class="symbol-row">Diameter <input type="text" data-symbol-key="diameter" data-expression value="${escapeHtml(formatLength(symbol.diameter ?? 15))}" /> ${lengthSuffix()}</label>`
			);
		} else {
			rows.push(check('flip', 'Point the other way', symbol.flip));
		}
	} else {
		rows.push(
			`<label class="symbol-row">Fold <select data-symbol-key="fold">${option('a', 'Toward the first side', symbol.fold)}${option('b', 'Toward the second side', symbol.fold)}${option('split', 'Pressed open', symbol.fold)}</select></label>`
		);
	}
	return `
		<div class="inspector-card symbol-card" id="symbol-card" data-symbol-id="${escapeHtml(symbol.id)}">
			<div class="inspector-row"><span class="inspector-param-label">${SYMBOL_LABELS[symbol.type]}${'double' in symbol && symbol.double ? ' (double-pointed)' : ''}</span></div>
			${rows.join('')}
		</div>`;
}

export function bindSymbolCard(container: HTMLElement, sketch: SketchDocument): void {
	const card = container.querySelector<HTMLElement>('#symbol-card');
	if (!card) return;
	const id = card.getAttribute('data-symbol-id')!;
	card.addEventListener('keydown', e => e.stopPropagation());
	// Flips a notch between pointing out of the piece and into it (SYM-5).
	card.querySelector('[data-notch-flip]')?.addEventListener('click', () => {
		const symbol = sketch.symbols.get(id);
		if (symbol && 'pointId' in symbol)
			updateSymbol(sketch, id, { notchDirection: notchLook(symbol).direction === 'out' ? 'in' : 'out' });
	});
	card.addEventListener('change', e => {
		const target = e.target as HTMLInputElement | HTMLSelectElement;
		const key = target.dataset.symbolKey;
		if (!key) return;
		target.blur();
		const checked = target instanceof HTMLInputElement && target.checked;
		const value = target.value;
		let change: Record<string, unknown>;
		if (key === 'label') change = { label: value.trim() || undefined };
		else if (key === 'keyhole' || key === 'flip') change = { [key]: checked };
		else if (key === 'side') change = { side: checked ? -1 : 1 };
		else if (key === 'count') change = { count: Number(value) };
		else if (key === 'notchStyle') {
			// A notch keeps its direction when its shape changes (SYM-5).
			const symbol = sketch.symbols.get(id);
			change = {
				notchStyle: value,
				...(symbol && 'pointId' in symbol ? { notchDirection: notchLook(symbol).direction } : {}),
			};
		} else if (key === 'diameter') {
			const entry = sketch.resolveEntry(value, 'length');
			if (!entry.isValid || !(entry.value! > 0)) return;
			change = { diameter: entry.value };
		} else change = { [key]: value };
		updateSymbol(sketch, id, change as Partial<PatternSymbol>);
	});
}
