import { validateExpression, type EntryResult, type VariableLookup } from '../math/expression';
import { formatLength, isLengthField, lengthSuffix } from '../model/units';

export interface ExpressionPreviewResult {
	isValid: boolean;
	value?: number;
	error?: string;
}

/**
 * Updates an inline preview element with the evaluated result of a mathematical expression.
 * If the expression is a plain number without variables or operators, the preview is kept hidden.
 * If the expression is a valid formula or variable (e.g. 'w', 'w * 2', '50 + 10'), it displays '= <val> <unit>'.
 * If the expression contains a syntax or evaluation error, it displays '! <error>'.
 */
export function updateExpressionPreview(
	text: string,
	unit: string,
	previewEl: HTMLElement | null,
	scope?: VariableLookup,
	wrapperEl?: HTMLElement | null,
	resolve?: (text: string) => EntryResult
): ExpressionPreviewResult {
	if (!previewEl) return { isValid: true };
	const trimmed = text.trim();
	if (!trimmed) {
		previewEl.classList.add('hidden');
		previewEl.textContent = '';
		wrapperEl?.classList.remove('error');
		return { isValid: false };
	}

	const length = isLengthField(unit) && resolve !== undefined;
	const res = length ? resolve(trimmed) : validateExpression(trimmed, scope);

	const isPlainNumber = !isNaN(Number(trimmed.replace(',', '.'))) && res.referencedVars.length === 0;

	if (isPlainNumber) {
		previewEl.classList.add('hidden');
		previewEl.textContent = '';
		wrapperEl?.classList.remove('error');
		return { isValid: true, value: res.value };
	}

	if (res.isValid && res.value !== undefined) {
		if (Number.isFinite(res.value)) {
			const fmtVal = Number.isInteger(res.value) ? res.value.toFixed(1) : Number(res.value.toFixed(2)).toString();
			previewEl.textContent = length
				? `= ${formatLength(res.value)} ${lengthSuffix()}`.trimEnd()
				: `= ${fmtVal} ${unit}`;
			previewEl.classList.remove('hidden', 'error');
			wrapperEl?.classList.remove('error');
			return { isValid: true, value: res.value };
		} else {
			previewEl.textContent = '! Non-finite result';
			previewEl.classList.remove('hidden');
			previewEl.classList.add('error');
			wrapperEl?.classList.add('error');
			return { isValid: false, error: 'Non-finite result' };
		}
	} else {
		previewEl.textContent = `! ${readableError(res.error)}`;
		previewEl.classList.remove('hidden');
		previewEl.classList.add('error');
		wrapperEl?.classList.add('error');
		return { isValid: false, error: res.error };
	}
}

/** The error for a person typing: no character positions, and a pointer to Tab completion. */
export function readableError(error: string | undefined): string {
	if (!error) return 'Invalid expression';
	const unknown = error.match(/^Unknown parameter '([^']+)'/);
	if (unknown) return `No parameter named '${unknown[1]}' (Tab completes names)`;
	return error.replace(/ at (index|position) \d+$/, '');
}
