import type { SketchDocument } from '../model/sketch';
import { savePreferredSymbolSettings, type ButtonStyle } from '../model/symbols';
import type { SettingsSection } from './projectSettingsDialog';

/** The Symbols section of Project Settings (SYM-6). The choice is also the user's default for new projects. */
export function symbolSettingsSection(getSketch: () => SketchDocument): SettingsSection {
	return {
		id: 'symbols',
		label: 'Symbols',
		markup: `
			<fieldset>
				<legend>Buttons</legend>
				<label><input type="radio" name="buttonStyle" value="dots" /> Circle with two dots</label>
				<label><input type="radio" name="buttonStyle" value="x" /> Circle with an X</label>
			</fieldset>
			<p>New projects start with the style you chose last.</p>`,
		bind: section => {
			const radios = section.querySelectorAll<HTMLInputElement>('[name="buttonStyle"]');
			section.addEventListener('change', () => {
				const style = (Array.from(radios).find(r => r.checked)?.value ?? 'dots') as ButtonStyle;
				const sketch = getSketch();
				sketch.symbolSettings = { buttonStyle: style };
				savePreferredSymbolSettings(sketch.symbolSettings);
				sketch.notify();
			});
			return {
				fill: () => {
					const style = getSketch().symbolSettings.buttonStyle;
					radios.forEach(r => {
						r.checked = r.value === style;
					});
				},
			};
		},
	};
}
