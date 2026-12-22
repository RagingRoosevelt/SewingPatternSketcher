import { SEAM_ALLOWANCE } from '../model/project';
import {
	evaluateParameterGraph,
	isValidParameterName,
	renameParametersInExpression,
	type SketchParameter,
} from '../math/expression';
import {
	applySketchParameters,
	definitionsForSize,
	gradeExpressions,
	renameInDefinition,
	writeParameterUnits,
	type ParameterDefinition,
} from '../model/parameterOperations';
import { formatLengthWithUnit } from '../model/units';
import type { SketchDocument } from '../model/sketch';
import { ICONS } from './icons';

interface ParameterRow {
	original?: SketchParameter;
	name: HTMLInputElement;
	expression: HTMLInputElement;
	comment: HTMLInputElement;
	value: HTMLTableCellElement;
	/** Per-size expressions by size id, when the parameter is per size (SIZ-7). */
	sizeInputs?: Map<string, HTMLInputElement>;
	sizeRow?: HTMLTableRowElement;
}

export class ParametersPopup {
	private readonly sketch: SketchDocument;
	private readonly container = document.createElement('dialog');
	private readonly table: HTMLTableSectionElement;
	private readonly error: HTMLElement;
	private readonly rows = new Map<HTMLTableRowElement, ParameterRow>();

	constructor(sketch: SketchDocument) {
		this.sketch = sketch;
		this.container.className = 'param-modal-backdrop';
		this.container.setAttribute('aria-labelledby', 'param-modal-title');
		this.container.innerHTML = `
			<form class="param-modal-dialog">
				<div class="param-modal-header">
					<div class="param-modal-title-wrap">
						<div class="param-modal-icon">${ICONS.parameters}</div>
						<h2 id="param-modal-title" class="param-modal-title">Parameters</h2>
					</div>
					<button type="button" class="btn-modal-close" id="btn-close-param-modal" title="Close (Esc)" aria-label="Close">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>

				<div class="param-modal-body">
					<div class="param-table-container">
						<table class="param-table">
							<thead>
								<tr>
									<th style="width: 22%">Name</th>
									<th style="width: 32%">Expression</th>
									<th style="width: 18%">Value</th>
									<th style="width: 20%">Comment</th>
									<th style="width: 8%; text-align: center;"></th>
								</tr>
							</thead>
							<tbody id="param-table-body"></tbody>
						</table>
					</div>
				</div>

				<div class="param-val-error param-apply-error" role="alert" hidden></div>
				<div class="param-modal-footer">
					<button type="button" class="btn-param-action" id="btn-add-param">Add Parameter</button>
					<div class="param-modal-actions">
						<button type="button" class="btn-param-action" id="btn-cancel-param">Cancel</button>
						<button type="submit" class="btn-param-action primary" id="btn-apply-param">Apply</button>
					</div>
				</div>
			</form>
		`;
		this.table = this.container.querySelector('tbody')!;
		this.error = this.container.querySelector<HTMLElement>('.param-apply-error')!;
		const form = this.container.querySelector('form')!;
		form.addEventListener('submit', event => {
			event.preventDefault();
			const draft = this.readDraft();
			if (!draft) {
				form.reportValidity();
				return;
			}
			const originals = new Map([...this.sketch.parameters.values()].map(p => [p.id, p.expression]));
			const unit = this.sketch.displaySettings.unit;
			let definitions = writeParameterUnits(
				draft.definitions,
				d => {
					const original = d.id === undefined ? undefined : originals.get(d.id);
					return original === undefined || renameParametersInExpression(original, draft.renames) !== d.expression;
				},
				unit
			);
			// Each size's expressions must evaluate, and get the entry unit written in like any other.
			const { sizes, active } = this.sketch.sizeSettings;
			for (const size of definitions.some(d => d.sizeExpressions) ? sizes : []) {
				const forSize = writeParameterUnits(definitionsForSize(definitions, size.id), d => !!d.sizeExpressions, unit);
				const graph = evaluateParameterGraph(forSize);
				const failed = [...graph.errors][0];
				if (failed) {
					this.error.textContent = `Size ${size.name}: ${failed[0]} — ${failed[1]}`;
					this.error.hidden = false;
					return;
				}
				definitions = definitions.map((d, i) =>
					d.sizeExpressions ? { ...d, sizeExpressions: { ...d.sizeExpressions, [size.id]: forSize[i].expression } } : d
				);
			}
			definitions = definitionsForSize(definitions, active);
			const result = applySketchParameters(this.sketch, definitions, draft.renames);
			if (!result.success) {
				this.error.textContent = result.error ?? 'Unable to apply parameters';
				this.error.hidden = false;
				return;
			}
			this.container.close();
		});
		this.container.querySelector('#btn-add-param')!.addEventListener('click', () => this.addRow().name.focus());
		this.container.querySelectorAll('#btn-close-param-modal, #btn-cancel-param').forEach(button => {
			button.addEventListener('click', () => this.container.close());
		});
		this.table.addEventListener('input', () => this.preview());
		this.container.addEventListener('pointermove', event => event.stopPropagation());
		this.container.addEventListener('mousemove', event => event.stopPropagation());
		this.container.addEventListener('keydown', event => {
			event.stopPropagation();
			if (event.code === 'KeyP' && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				this.container.close();
			}
		});
		this.setupDragging();
		document.body.append(this.container);
	}

	public toggle(): void {
		if (this.container.open) {
			this.container.close();
			return;
		}
		this.rows.clear();
		this.table.replaceChildren();
		// The built-in seam allowance (PRJ-3) comes first.
		const parameters = this.sketch.getAllParameters();
		const ordered = [
			...parameters.filter(p => p.name === SEAM_ALLOWANCE),
			...parameters.filter(p => p.name !== SEAM_ALLOWANCE),
		];
		for (const parameter of ordered) this.addRow(parameter);
		this.preview();
		this.container.showModal();
	}

	private addRow(parameter?: SketchParameter): ParameterRow {
		const row = this.table.insertRow();
		const field = (label: string, className: string, value = '') => {
			const input = document.createElement('input');
			input.classList.add('param-cell-input', className);
			input.setAttribute('aria-label', label);
			input.spellcheck = false;
			input.autocomplete = 'off';
			input.value = value;
			row.insertCell().append(input);
			return input;
		};
		const name = field('Name', 'param-name-input', parameter?.name);
		const expression = field('Expression', 'param-expr-input', parameter?.expression);
		expression.setAttribute('data-expression', '');
		name.setAttribute('data-parameter-name', '');
		const value = row.insertCell();
		value.className = 'param-cell-value';
		const comment = field('Comment', 'param-comment-input', parameter?.comment);
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'btn-param-row-delete';
		remove.title = 'Delete parameter';
		remove.setAttribute('aria-label', remove.title);
		remove.innerHTML = ICONS.delete;
		remove.addEventListener('click', () => {
			this.rows.delete(row);
			entry.sizeRow?.remove();
			row.remove();
			this.preview();
		});
		const action = row.insertCell();
		action.style.textAlign = 'center';
		const entry: ParameterRow = { original: parameter, name, expression, comment, value };
		if (this.sketch.sizeSettings.sizes.length) {
			const perSize = document.createElement('button');
			perSize.type = 'button';
			perSize.className = 'btn-param-row-sizes';
			perSize.textContent = 'Sizes';
			perSize.title = 'A value for each size';
			perSize.setAttribute('aria-pressed', 'false');
			perSize.addEventListener('click', () => {
				if (entry.sizeInputs) this.removeSizeRow(entry);
				else this.addSizeRow(row, entry, undefined);
				perSize.setAttribute('aria-pressed', String(!!entry.sizeInputs));
				this.preview();
			});
			action.append(perSize);
			if (parameter?.sizeExpressions) {
				this.addSizeRow(row, entry, parameter.sizeExpressions);
				perSize.setAttribute('aria-pressed', 'true');
			}
		}
		if (parameter?.name === SEAM_ALLOWANCE) {
			// Built-in (PRJ-3): its value can change here, but not its name, and it cannot be removed.
			name.readOnly = true;
			name.tabIndex = -1;
			name.classList.add('parameter-name-fixed');
			name.title = 'Built-in; set it here or in Project Settings';
			row.classList.add('parameter-row-builtin');
		} else {
			action.append(remove);
		}
		this.rows.set(row, entry);
		return entry;
	}

	/** A row under the parameter with one expression per size and a grade fill (SIZ-7). */
	private addSizeRow(row: HTMLTableRowElement, entry: ParameterRow, values: Record<string, string> | undefined): void {
		const { sizes, active } = this.sketch.sizeSettings;
		const sizeRow = this.table.insertRow(row.sectionRowIndex + 1);
		sizeRow.className = 'param-size-row';
		const cell = sizeRow.insertCell();
		cell.colSpan = 5;
		const grid = document.createElement('div');
		grid.className = 'param-size-grid';
		const inputs = new Map<string, HTMLInputElement>();
		for (const size of sizes) {
			const label = document.createElement('label');
			label.style.setProperty('--size-color', size.color);
			label.textContent = size.name;
			const input = document.createElement('input');
			input.className = 'param-cell-input';
			input.setAttribute('data-expression', '');
			input.spellcheck = false;
			input.autocomplete = 'off';
			input.value = values?.[size.id] ?? entry.expression.value;
			input.addEventListener('input', () => {
				if (size.id === active) entry.expression.value = input.value;
			});
			label.append(input);
			grid.append(label);
			inputs.set(size.id, input);
		}
		const grade = document.createElement('div');
		grade.className = 'param-size-grade';
		grade.innerHTML = `Fill from <select aria-label="Base size">${sizes
			.map(s => `<option value="${s.id}"${s.id === active ? ' selected' : ''}>${s.name}</option>`)
			.join(
				''
			)}</select> stepping <input class="param-cell-input" aria-label="Grade step" placeholder="1 in" /> per size <button type="button" class="btn-param-action">Fill</button>`;
		grade.querySelector('button')!.addEventListener('click', () => {
			const base = grade.querySelector('select')!.value;
			const step = grade.querySelector('input')!.value.trim();
			const baseExpression = inputs.get(base)!.value.trim();
			if (!step || !baseExpression) return;
			const filled = gradeExpressions(
				sizes.map(s => s.id),
				base,
				baseExpression,
				step
			);
			for (const [id, input] of inputs) input.value = filled[id];
			if (active) entry.expression.value = filled[active];
			this.preview();
		});
		cell.append(grid, grade);
		entry.expression.readOnly = true;
		entry.expression.title = 'Set per size below';
		if (active) entry.expression.value = inputs.get(active)!.value;
		entry.sizeInputs = inputs;
		entry.sizeRow = sizeRow;
	}

	private removeSizeRow(entry: ParameterRow): void {
		entry.sizeRow?.remove();
		entry.sizeRow = undefined;
		entry.sizeInputs = undefined;
		entry.expression.readOnly = false;
		entry.expression.title = '';
	}

	private readDraft(): { definitions: ParameterDefinition[]; renames: Map<string, string> } | undefined {
		const definitions: ParameterDefinition[] = [];
		const names = new Set<string>();
		const renames = new Map<string, string>();
		let valid = true;
		for (const row of this.rows.values()) {
			const name = row.name.value.trim();
			const expression = row.expression.value.trim();
			const comment = row.comment.value.trim() || undefined;
			const empty = !row.original && !name && !expression && !comment;
			const nameError = empty
				? ''
				: (isValidParameterName(name).error ?? (names.has(name) ? `Parameter '${name}' already exists` : ''));
			row.name.setCustomValidity(nameError);
			row.expression.setCustomValidity(empty || expression ? '' : 'Enter an expression');
			if (empty) continue;
			if (nameError || !expression) valid = false;
			names.add(name);
			if (row.original && row.original.name !== name) renames.set(row.original.name, name);
			const definition: ParameterDefinition = { id: row.original?.id, name, expression, comment };
			if (row.sizeInputs) {
				definition.sizeExpressions = {};
				for (const [sizeId, input] of row.sizeInputs) {
					const text = input.value.trim();
					input.setCustomValidity(text ? '' : 'Enter an expression');
					if (!text) valid = false;
					definition.sizeExpressions[sizeId] = text;
				}
			}
			definitions.push(definition);
		}
		if (!valid) return;
		const active = this.sketch.sizeSettings.active;
		const renamed = definitions.map(d => renameInDefinition(d, renames));
		return { definitions: definitionsForSize(renamed, active), renames };
	}

	private preview(): void {
		this.error.hidden = true;
		const draft = this.readDraft();
		const graph = draft && evaluateParameterGraph(draft.definitions);
		for (const row of this.rows.values()) {
			const name = row.name.value.trim();
			const value = graph?.values.get(name);
			const error = graph?.errors.get(name);
			row.value.classList.toggle('param-val-error', Boolean(error));
			row.value.title = error ?? '';
			row.value.textContent = error
				? '! Error'
				: value === undefined
					? '—'
					: graph?.dimensions.get(name) === 1
						? formatLengthWithUnit(value)
						: Number.isInteger(value)
							? value.toFixed(1)
							: String(Number(value.toFixed(2)));
		}
	}

	private setupDragging(): void {
		const dialog = this.container.querySelector<HTMLElement>('.param-modal-dialog');
		const header = dialog?.querySelector<HTMLElement>('.param-modal-header');
		if (!dialog || !header) return;

		let x = 0;
		let y = 0;
		let drag: { pointerId: number; offsetX: number; offsetY: number } | null = null;
		const moveTo = (nextX: number, nextY: number) => {
			const maxX = Math.max(0, (this.container.clientWidth - dialog.offsetWidth) / 2);
			const maxY = Math.max(0, (this.container.clientHeight - dialog.offsetHeight) / 2);
			x = Math.max(-maxX, Math.min(maxX, nextX));
			y = Math.max(-maxY, Math.min(maxY, nextY));
			dialog.style.translate = `${x}px ${y}px`;
		};

		header.addEventListener('pointerdown', e => {
			if (drag || e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return;
			drag = { pointerId: e.pointerId, offsetX: e.clientX - x, offsetY: e.clientY - y };
			header.setPointerCapture(e.pointerId);
			header.classList.add('dragging');
		});
		header.addEventListener('pointermove', e => {
			if (!this.container.open || drag?.pointerId !== e.pointerId) return;
			moveTo(e.clientX - drag.offsetX, e.clientY - drag.offsetY);
		});
		header.addEventListener('lostpointercapture', e => {
			if (drag?.pointerId !== e.pointerId) return;
			drag = null;
			header.classList.remove('dragging');
		});

		const observer = new ResizeObserver(() => {
			if (this.container.open) moveTo(x, y);
		});
		observer.observe(this.container);
		observer.observe(dialog);
	}
}
