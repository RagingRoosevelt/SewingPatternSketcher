import type { SketchDocument } from '../model/sketch';
import { SEAM_ALLOWANCE, ensureSeamAllowance } from '../model/project';
import { updateSketchParameter } from '../model/parameterOperations';
import { formatLengthWithUnit } from '../model/units';
import type { SettingsSection } from './projectSettingsDialog';

/** The Seam allowance section of Project Settings (PRJ-3). */
export function seamAllowanceSection(getSketch: () => SketchDocument): SettingsSection {
	return {
		id: 'seam-allowance',
		label: 'Seam allowance',
		markup: `
			<label class="svg-export-row">
				Seam allowance
				<input type="text" name="seamAllowance" autocomplete="off" spellcheck="false" data-expression />
			</label>
			<p class="settings-value" aria-live="polite"></p>
			<p>Use it in any expression as <code>${SEAM_ALLOWANCE}</code>; it is also the Offset tool's
			starting distance. Changing it updates every dimension that uses it.</p>`,
		bind: section => {
			const input = section.querySelector<HTMLInputElement>('[name="seamAllowance"]')!;
			const status = section.querySelector<HTMLElement>('.settings-value')!;
			const show = () => {
				const parameter = getSketch().parameters.get(SEAM_ALLOWANCE);
				status.textContent = parameter ? `= ${formatLengthWithUnit(parameter.value)}` : '';
			};
			input.addEventListener('change', () => {
				const sketch = getSketch();
				ensureSeamAllowance(sketch);
				const entry = sketch.resolveEntry(input.value, 'length');
				if (!entry.isValid || entry.text === undefined || !(entry.value! > 0)) {
					input.setCustomValidity(entry.error ?? 'Enter a positive length');
					status.textContent = entry.error ?? 'Enter a positive length';
					return;
				}
				const comment = sketch.parameters.get(SEAM_ALLOWANCE)?.comment;
				const result = updateSketchParameter(sketch, SEAM_ALLOWANCE, SEAM_ALLOWANCE, entry.text, comment);
				input.setCustomValidity(result.success ? '' : (result.error ?? 'Invalid seam allowance'));
				if (result.success) {
					input.value = entry.text;
					show();
				} else {
					status.textContent = result.error ?? 'Invalid seam allowance';
				}
			});
			return {
				fill: () => {
					const sketch = getSketch();
					ensureSeamAllowance(sketch);
					input.value = sketch.parameters.get(SEAM_ALLOWANCE)?.expression ?? '';
					input.setCustomValidity('');
					show();
				},
			};
		},
	};
}
