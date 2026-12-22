/**
 * Parameter name completion in expression fields: any text input marked with data-expression.
 * While a name is being typed, the rest of the highlighted match shows as a ghost after the caret
 * and every match is listed under the field. Tab (or a click) takes the highlighted match; the
 * arrow keys move through the list and Escape closes it. With no match, Tab moves focus as usual.
 */

const WORD = /[A-Za-z_][A-Za-z0-9_]*$/;

export interface Candidates {
	/** Where the name being typed starts. */
	start: number;
	word: string;
	/** Matching names, best first. */
	candidates: string[];
}

/** The names that complete the word at the caret, or null when there is nothing to complete. */
export function candidatesAt(text: string, caret: number, names: readonly string[]): Candidates | null {
	const before = text.slice(0, caret);
	// A name continues past the caret only at the end of a word.
	if (/^[A-Za-z0-9_]/.test(text.slice(caret))) return null;
	const word = before.match(WORD)?.[0];
	// A word right after a digit is a unit, as in 5mm.
	if (!word || /[0-9.]$/.test(before.slice(0, -word.length))) return null;
	const lower = word.toLowerCase();
	const candidates = [...new Set(names)]
		.filter(n => n.toLowerCase().startsWith(lower) && n !== word)
		// Exact-case prefixes first, then shorter names.
		.sort(
			(a, b) => Number(!a.startsWith(word)) - Number(!b.startsWith(word)) || a.length - b.length || a.localeCompare(b)
		);
	return candidates.length ? { start: caret - word.length, word, candidates } : null;
}

/** The field's text with `name` in place of the word at the caret, and the caret after it. */
export function applyCompletion(
	text: string,
	caret: number,
	start: number,
	name: string
): { text: string; caret: number } {
	return { text: text.slice(0, start) + name + text.slice(caret), caret: start + name.length };
}

let measure: CanvasRenderingContext2D | null = null;
const textWidth = (text: string, font: string) => {
	measure ??= document.createElement('canvas').getContext('2d');
	if (!measure) return 0;
	measure.font = font;
	return measure.measureText(text).width;
};

/** Watches expression fields everywhere; getNames gives the names in scope for a field. */
export function installParameterCompletion(getNames: (input: HTMLInputElement) => string[]): void {
	const list = document.createElement('ul');
	list.className = 'completion-list';
	list.id = 'parameter-completion-list';
	list.setAttribute('role', 'listbox');
	list.setAttribute('aria-label', 'Parameters');
	const ghost = document.createElement('span');
	ghost.className = 'completion-ghost';
	ghost.setAttribute('aria-hidden', 'true');
	let state: { input: HTMLInputElement; found: Candidates; index: number } | null = null;

	const hide = () => {
		state?.input.removeAttribute('aria-activedescendant');
		state?.input.setAttribute('aria-expanded', 'false');
		state = null;
		list.remove();
		ghost.remove();
	};

	const show = () => {
		if (!state) return;
		const { input, found, index } = state;
		// Inside a modal dialog the popup must be in the dialog to show above it.
		const host = input.closest('dialog') ?? document.body;
		if (list.parentElement !== host) host.append(list, ghost);
		const rect = input.getBoundingClientRect();
		list.replaceChildren(
			...found.candidates.map((name, i) => {
				const item = document.createElement('li');
				item.id = `parameter-completion-${i}`;
				item.setAttribute('role', 'option');
				item.setAttribute('aria-selected', String(i === index));
				item.textContent = name;
				item.addEventListener('mousedown', e => {
					// Keep focus in the field.
					e.preventDefault();
					accept(i);
				});
				return item;
			})
		);
		list.style.left = `${rect.left}px`;
		list.style.top = `${rect.bottom + 2}px`;
		list.style.minWidth = `${Math.max(rect.width, 120)}px`;
		input.setAttribute('aria-controls', list.id);
		input.setAttribute('aria-expanded', 'true');
		input.setAttribute('aria-activedescendant', `parameter-completion-${index}`);

		// The ghost: the rest of the highlighted name, drawn after the caret when nothing follows it.
		const caret = input.selectionStart ?? input.value.length;
		const rest = found.candidates[index].slice(found.word.length);
		const style = getComputedStyle(input);
		if (input.value.slice(caret).trim() || !rest) {
			ghost.remove();
			return;
		}
		const x =
			rect.left +
			parseFloat(style.borderLeftWidth) +
			parseFloat(style.paddingLeft) +
			textWidth(input.value.slice(0, caret), style.font) -
			input.scrollLeft;
		ghost.textContent = rest;
		ghost.style.font = style.font;
		ghost.style.left = `${x}px`;
		ghost.style.top = `${rect.top}px`;
		ghost.style.height = `${rect.height}px`;
		ghost.style.lineHeight = `${rect.height}px`;
		// Clipped at the field's right edge, like the text itself.
		ghost.style.maxWidth = `${Math.max(0, rect.right - parseFloat(style.paddingRight) - x)}px`;
	};

	const update = (input: HTMLInputElement) => {
		const caret = input.selectionStart ?? input.value.length;
		const found =
			document.activeElement === input && input.selectionStart === input.selectionEnd
				? candidatesAt(input.value, caret, getNames(input))
				: null;
		if (!found) return hide();
		// Keep the highlighted name while it still matches.
		const previous = state?.input === input ? state.found.candidates[state.index] : undefined;
		const index = Math.max(0, previous ? found.candidates.indexOf(previous) : 0);
		state = { input, found, index };
		show();
	};

	const accept = (index = state?.index ?? 0) => {
		if (!state) return;
		const { input, found } = state;
		const next = applyCompletion(
			input.value,
			input.selectionStart ?? input.value.length,
			found.start,
			found.candidates[index]
		);
		hide();
		input.value = next.text;
		input.setSelectionRange(next.caret, next.caret);
		input.dispatchEvent(new Event('input', { bubbles: true }));
		hide();
	};

	const field = (target: EventTarget | null) =>
		target instanceof HTMLInputElement && target.hasAttribute('data-expression') ? target : null;

	document.addEventListener(
		'input',
		e => {
			const input = field(e.target);
			if (input) update(input);
		},
		true
	);
	document.addEventListener(
		'keydown',
		e => {
			const input = field(e.target);
			if (!input || state?.input !== input) return;
			const count = state.found.candidates.length;
			let handled = true;
			if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) accept();
			else if (e.key === 'ArrowDown') state.index = (state.index + 1) % count;
			else if (e.key === 'ArrowUp') state.index = (state.index + count - 1) % count;
			else if (e.key === 'Escape') hide();
			else handled = false;
			if (!handled) return;
			// Completing replaces moving focus, stepping the value or closing the popup.
			e.preventDefault();
			e.stopPropagation();
			if (state) show();
		},
		true
	);
	// Moving the caret changes the word being completed.
	document.addEventListener(
		'keyup',
		e => {
			const input = field(e.target);
			if (input && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(input);
		},
		true
	);
	document.addEventListener('click', e => {
		const input = field(e.target);
		if (input) update(input);
		else if (!list.contains(e.target as Node)) hide();
	});
	document.addEventListener('focusout', e => {
		if (field(e.target) && state?.input === e.target) hide();
	});
	window.addEventListener('resize', hide);
	document.addEventListener('scroll', hide, true);
}
