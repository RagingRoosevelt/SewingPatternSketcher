/**
 * Tab completion of parameter names in expression fields: any text input marked with
 * data-expression. Tab completes the name being typed to the longest prefix all matches share;
 * when that adds nothing, each Tab steps to the next match. With no match, Tab moves focus as usual.
 */

export interface Completion {
	text: string;
	caret: number;
}

const WORD = /[A-Za-z_][A-Za-z0-9_]*$/;

/** The completion at the caret, or null for none. `previous` is the last completion, for cycling. */
export function completeParameter(
	text: string,
	caret: number,
	names: readonly string[],
	previous?: { candidates: string[]; index: number; start: number }
): (Completion & { candidates: string[]; index: number; start: number }) | null {
	const before = text.slice(0, caret);
	const after = text.slice(caret);
	// A name continues past the caret only at the end of a word.
	if (/^[A-Za-z0-9_]/.test(after)) return null;
	if (previous && before.slice(previous.start) === previous.candidates[previous.index]) {
		const index = (previous.index + 1) % previous.candidates.length;
		const name = previous.candidates[index];
		const { candidates, start } = previous;
		return { text: before.slice(0, start) + name + after, caret: start + name.length, candidates, start, index };
	}
	const word = before.match(WORD)?.[0];
	// A word right after a digit is a unit, as in 5mm.
	if (!word || /[0-9.]$/.test(before.slice(0, -word.length))) return null;
	const lower = word.toLowerCase();
	const candidates = [...new Set(names)].filter(n => n.toLowerCase().startsWith(lower) && n !== word).sort();
	if (!candidates.length) return null;
	const start = caret - word.length;
	let common = candidates[0];
	for (const name of candidates) {
		while (!name.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
	}
	const name = candidates.length === 1 ? candidates[0] : common.length > word.length ? common : candidates[0];
	const index = candidates.indexOf(name);
	return { text: before.slice(0, start) + name + after, caret: start + name.length, candidates, index: Math.max(0, index), start };
}

/** Listens for Tab in expression fields everywhere; getNames gives the names in scope. */
export function installParameterCompletion(getNames: (input: HTMLInputElement) => string[]): void {
	let last: { input: HTMLInputElement; candidates: string[]; index: number; start: number } | null = null;
	document.addEventListener(
		'keydown',
		e => {
			const input = e.target;
			if (!(input instanceof HTMLInputElement) || !input.hasAttribute('data-expression')) return;
			if (e.key !== 'Tab') {
				if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) last = null;
				return;
			}
			if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || input.selectionStart !== input.selectionEnd) return;
			const result = completeParameter(
				input.value,
				input.selectionStart ?? input.value.length,
				getNames(input),
				last?.input === input ? last : undefined
			);
			if (!result) return;
			// Completing replaces moving focus.
			e.preventDefault();
			e.stopPropagation();
			input.value = result.text;
			input.setSelectionRange(result.caret, result.caret);
			input.dispatchEvent(new Event('input', { bubbles: true }));
			last = result.candidates.length > 1 ? { input, ...result } : null;
		},
		true
	);
}
