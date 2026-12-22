import {
	DEFAULT_DISPLAY_SETTINGS,
	FRACTION_DENOMINATORS,
	LENGTH_UNITS,
	MAX_DECIMAL_PLACES,
	isFractionalDisplay,
	readDisplaySettings,
	type DisplaySettings,
} from '../model/units';

const STORAGE_KEY = 'sketcher.displaySettings';
/** What a new sketch starts with before the user has chosen anything (UNT-4). */
const FIRST_SKETCH_SETTINGS: DisplaySettings = { ...DEFAULT_DISPLAY_SETTINGS, unit: 'in' };

/** The user's last-used display settings, for a new sketch. */
export function loadPreferredDisplaySettings(): DisplaySettings {
	try {
		return readDisplaySettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'), FIRST_SKETCH_SETTINGS);
	} catch {
		// Storage unavailable or invalid: start from the defaults.
		return { ...FIRST_SKETCH_SETTINGS };
	}
}

export function savePreferredDisplaySettings(settings: DisplaySettings): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
	} catch {
		// The sketch still keeps its settings when storage is unavailable.
	}
}

export function unitsDialogMarkup(): string {
	return `
		<dialog class="svg-export-dialog units-dialog" id="units-dialog" aria-labelledby="units-title">
			<form method="dialog">
				<h2 id="units-title">Units</h2>
				<label class="svg-export-row">
					Show lengths in
					<select name="unit" autofocus>
						${LENGTH_UNITS.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('')}
					</select>
				</label>
				<fieldset data-for-unit="in">
					<legend>Inches</legend>
					<label><input type="radio" name="inchFormat" value="decimal" /> Decimal (4.5")</label>
					<label><input type="radio" name="inchFormat" value="fractional" /> Fraction (4 1/2")</label>
				</fieldset>
				<fieldset data-for-unit="ft">
					<legend>Feet</legend>
					<label><input type="radio" name="feetFormat" value="decimal" /> Decimal (3.375')</label>
					<label><input type="radio" name="feetFormat" value="feet_inches" /> Feet and inches (3' 4 1/2")</label>
				</fieldset>
				<label class="svg-export-row" data-when="fractional">
					Round to
					<select name="fractionDenominator">
						${FRACTION_DENOMINATORS.map(d => `<option value="${d}">1/${d}"</option>`).join('')}
					</select>
				</label>
				<label class="svg-export-row" data-when="decimal">
					Decimal places
					<input type="number" name="decimalPlaces" min="0" max="${MAX_DECIMAL_PLACES}" step="1" required />
				</label>
				<p>Saved with the sketch. A number typed without a unit is in this unit.</p>
				<div class="svg-export-actions">
					<button type="submit" class="btn-header primary">Done</button>
				</div>
			</form>
		</dialog>`;
}

/** Shows the settings that apply to the chosen unit and reports every valid change. */
export function bindUnitsDialog(
	dialog: HTMLDialogElement,
	getSettings: () => DisplaySettings,
	onChange: (settings: DisplaySettings) => void
): { open: () => void } {
	const form = dialog.querySelector('form')!;
	const field = <T extends HTMLElement>(name: string) => form.elements.namedItem(name) as T;
	const radios = (name: string) => form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);

	const read = (): DisplaySettings =>
		readDisplaySettings(
			{
				unit: field<HTMLSelectElement>('unit').value,
				inchFormat: Array.from(radios('inchFormat')).find(r => r.checked)?.value,
				feetFormat: Array.from(radios('feetFormat')).find(r => r.checked)?.value,
				fractionDenominator: Number(field<HTMLSelectElement>('fractionDenominator').value),
				decimalPlaces: field<HTMLInputElement>('decimalPlaces').valueAsNumber,
			},
			getSettings()
		);

	const showFor = (s: DisplaySettings) => {
		const fractional = isFractionalDisplay(s);
		form.querySelectorAll<HTMLElement>('[data-for-unit]').forEach(el => {
			el.hidden = el.dataset.forUnit !== s.unit;
		});
		form.querySelector<HTMLElement>('[data-when="fractional"]')!.hidden = !fractional;
		form.querySelector<HTMLElement>('[data-when="decimal"]')!.hidden = fractional;
	};

	const fill = (s: DisplaySettings) => {
		field<HTMLSelectElement>('unit').value = s.unit;
		radios('inchFormat').forEach(r => (r.checked = r.value === s.inchFormat));
		radios('feetFormat').forEach(r => (r.checked = r.value === s.feetFormat));
		field<HTMLSelectElement>('fractionDenominator').value = String(s.fractionDenominator);
		field<HTMLInputElement>('decimalPlaces').value = String(s.decimalPlaces);
		showFor(s);
	};

	form.addEventListener('change', () => {
		if (!field<HTMLInputElement>('decimalPlaces').validity.valid) return;
		const settings = read();
		showFor(settings);
		onChange(settings);
	});
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: () => {
			fill(getSettings());
			dialog.showModal();
		},
	};
}
