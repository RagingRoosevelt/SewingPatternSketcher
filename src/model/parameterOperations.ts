import type { SketchDocument } from './sketch';
import { CircularPatternConstraint, RectangularPatternConstraint } from '../solver/constraints';
import {
	validateExpression,
	resolveEntry,
	type EntryResult,
	type LengthUnit,
	evaluateParameterGraph,
	isValidParameterName,
	renameParametersInExpression,
	type SketchParameter,
} from '../math/expression';

export function getParameterValuesMap(sketch: SketchDocument): Map<string, number> {
	const map = new Map<string, number>();
	for (const [name, p] of sketch.parameters) {
		map.set(name, p.value);
	}
	return map;
}

export function evaluateSketchExpression(
	sketch: SketchDocument,
	expr: string
): {
	value?: number;
	isValid: boolean;
	error?: string;
	referencedVars: string[];
} {
	return validateExpression(expr, getParameterValuesMap(sketch));
}

export function resolveSketchEntry(sketch: SketchDocument, text: string, kind: 'length' | 'scalar'): EntryResult {
	const { dimensions } = evaluateParameterGraph(sketch.parameters);
	return resolveEntry(text, getParameterValuesMap(sketch), { unit: sketch.displaySettings.unit, kind, dimensions });
}

/**
 * Writes the entry unit into the bare numbers that typed parameter expressions combine with lengths
 * (UNT-2): in inches, `waist/4 + 1` becomes `waist/4 + 1 in`. Unedited expressions keep their text.
 */
export function writeParameterUnits(
	definitions: readonly ParameterDefinition[],
	isEdited: (definition: ParameterDefinition) => boolean,
	unit: LengthUnit
): ParameterDefinition[] {
	if (unit === 'mm') return [...definitions];
	const { values, dimensions } = evaluateParameterGraph([...definitions]);
	return definitions.map(definition => {
		if (!isEdited(definition)) return definition;
		const entry = resolveEntry(definition.expression, values, { unit, kind: 'scalar', dimensions });
		return entry.isValid && entry.text ? { ...definition, expression: entry.text } : definition;
	});
}

export function addSketchParameter(
	sketch: SketchDocument,
	name: string,
	expression: string,
	comment?: string
): { success: boolean; error?: string; parameter?: SketchParameter } {
	const nameCheck = isValidParameterName(name);
	if (!nameCheck.isValid) {
		return { success: false, error: nameCheck.error };
	}
	if (sketch.parameters.has(name)) {
		return { success: false, error: `Parameter '${name}' already exists` };
	}
	const result = applySketchParameters(sketch, [...sketch.getAllParameters(), { name, expression, comment }]);
	return result.success ? { success: true, parameter: sketch.getParameter(name) } : result;
}

export function updateSketchParameter(
	sketch: SketchDocument,
	name: string,
	newName: string,
	newExpr: string,
	comment?: string
): { success: boolean; error?: string } {
	const existing = sketch.parameters.get(name);
	if (!existing) {
		return { success: false, error: `Parameter '${name}' not found` };
	}
	if (newName !== name) {
		const nameCheck = isValidParameterName(newName);
		if (!nameCheck.isValid) {
			return { success: false, error: nameCheck.error };
		}
		if (sketch.parameters.has(newName)) {
			return { success: false, error: `Parameter '${newName}' already exists` };
		}
	}
	const renames = name === newName ? new Map<string, string>() : new Map([[name, newName]]);
	const definitions = sketch.getAllParameters().map(p => {
		if (p === existing) return { ...p, name: newName, expression: newExpr, comment };
		return renames.size ? renameInDefinition(p, renames) : p;
	});
	return applySketchParameters(sketch, definitions, renames);
}

export function deleteSketchParameter(sketch: SketchDocument, name: string): { success: boolean; error?: string } {
	if (!sketch.parameters.has(name)) {
		return { success: false, error: `Parameter '${name}' not found` };
	}
	return applySketchParameters(
		sketch,
		sketch.getAllParameters().filter(p => p.name !== name)
	);
}

export type ParameterDefinition = Pick<SketchParameter, 'name' | 'expression' | 'comment' | 'sizeExpressions'> & {
	id?: string;
};

/** Renames parameters in a definition's expression and its per-size expressions. */
export function renameInDefinition<T extends ParameterDefinition>(
	definition: T,
	renames: ReadonlyMap<string, string>
): T {
	const sizeExpressions =
		definition.sizeExpressions &&
		Object.fromEntries(
			Object.entries(definition.sizeExpressions).map(([id, e]) => [id, renameParametersInExpression(e, renames)])
		);
	return {
		...definition,
		expression: renameParametersInExpression(definition.expression, renames),
		...(sizeExpressions && { sizeExpressions }),
	};
}

/** The definitions as they are for one size: per-size parameters take that size's expression (SIZ-7). */
export function definitionsForSize<T extends ParameterDefinition>(
	definitions: readonly T[],
	sizeId: string | null
): T[] {
	return definitions.map(d => {
		const expression = sizeId === null ? undefined : d.sizeExpressions?.[sizeId];
		return expression === undefined ? d : { ...d, expression };
	});
}

/** Makes a size the active one and re-solves with its per-size parameter values (SIZ-8). */
export function setActiveSize(sketch: SketchDocument, sizeId: string): ParameterEditResult {
	const result = applySketchParameters(sketch, definitionsForSize(sketch.getAllParameters(), sizeId));
	if (result.success) sketch.setSizeSettings({ ...sketch.sizeSettings, active: sizeId });
	return result;
}

/**
 * Fills a per-size parameter from a base size and a grade step (SIZ-7): each size gets the base
 * expression plus its distance from the base size, in sizes, times the step.
 */
export function gradeExpressions(
	sizeIds: readonly string[],
	baseId: string,
	baseExpression: string,
	step: string
): Record<string, string> {
	const base = sizeIds.indexOf(baseId);
	const result: Record<string, string> = {};
	sizeIds.forEach((id, i) => {
		const k = i - base;
		result[id] = k === 0 ? baseExpression : `(${baseExpression}) ${k > 0 ? '+' : '-'} ${Math.abs(k)} * (${step})`;
	});
	return result;
}

type ParameterEditResult = { success: boolean; error?: string };

// Evaluate the entire draft before changing any targets. A valid parameter graph
// can still leave a dimension undefined or outside its allowed range.
function prepareParameterUpdates(
	sketch: SketchDocument,
	definitions: readonly ParameterDefinition[],
	renames: ReadonlyMap<string, string>
) {
	const { values, errors } = evaluateParameterGraph([...definitions]);
	const updates = new Map<string, () => boolean>();
	for (const c of sketch.constraints.values()) {
		if (c.isReference) continue;
		const evaluate = (expression: string) => {
			const formula = renames.size ? renameParametersInExpression(expression, renames) : expression;
			const result = validateExpression(formula, values);
			if (result.value === undefined) {
				errors.set(c.id, `${formula} — ${result.error}`);
				return;
			}
			return { formula, value: result.value };
		};

		if (c instanceof RectangularPatternConstraint) {
			const first = c.distance1Expression ? evaluate(c.distance1Expression) : undefined;
			const second = c.distance2Expression ? evaluate(c.distance2Expression) : undefined;
			if (first || second) {
				updates.set(c.id, () =>
					sketch.updateRectangularPattern(c.id, {
						distance1: first?.value,
						distance1Expression: first?.formula,
						distance2: second?.value,
						distance2Expression: second?.formula,
					})
				);
			}
		} else if (c instanceof CircularPatternConstraint) {
			if (!c.totalAngleExpression) continue;
			const angle = evaluate(c.totalAngleExpression);
			if (!angle) continue;
			if (Math.abs(angle.value) <= 1e-3) {
				errors.set(c.id, `${angle.formula} — Pattern angle magnitude must exceed 0.001°`);
				continue;
			}
			updates.set(c.id, () =>
				sketch.updateCircularPattern(c.id, {
					totalAngle: angle.value,
					totalAngleExpression: angle.formula,
				})
			);
		} else if (c.expression) {
			const dimension = evaluate(c.expression);
			if (!dimension) continue;
			if (dimension.value <= 0) {
				errors.set(c.id, `${dimension.formula} = ${dimension.value} — Dimension must be positive`);
				continue;
			}
			updates.set(c.id, () => {
				if (!sketch.applyConstraintValueDirectly(c, dimension.value)) return false;
				c.expression = dimension.formula;
				return true;
			});
		}
	}

	function applyUpdates() {
		for (const [id, update] of updates) {
			if (!update()) {
				errors.set(id, 'Cannot apply the calculated value to this constraint');
				break;
			}
		}
	}
	return { values, errors, applyUpdates };
}

function firstError(errors: Map<string, string>): ParameterEditResult {
	const [id, message] = errors.entries().next().value!;
	return { success: false, error: `${id}: ${message}` };
}

export function applySketchParameters(
	sketch: SketchDocument,
	definitions: readonly ParameterDefinition[],
	renames: ReadonlyMap<string, string> = new Map()
): ParameterEditResult {
	const { values, errors, applyUpdates } = prepareParameterUpdates(sketch, definitions, renames);
	if (errors.size) return firstError(errors);
	const existing = sketch.getAllParameters();
	if (
		definitions.length === existing.length &&
		definitions.every((definition, index) => {
			const current = existing[index];
			return (
				definition.id === current.id &&
				definition.name === current.name &&
				definition.expression === current.expression &&
				(definition.comment ?? '') === (current.comment ?? '') &&
				JSON.stringify(definition.sizeExpressions ?? null) === JSON.stringify(current.sizeExpressions ?? null)
			);
		})
	)
		return { success: true };

	const ids = new Set(existing.map(parameter => parameter.id));
	const previous = new Map(existing.map(parameter => [parameter.id, parameter]));
	sketch.beginTransaction();
	try {
		sketch.parameters.clear();
		for (const definition of definitions) {
			let id = definition.id;
			if (id === undefined) {
				do {
					id = sketch.nextId('Param');
				} while (ids.has(id));
				ids.add(id);
			}
			const parameter: SketchParameter = { ...definition, id, value: values.get(definition.name)! };
			if (!definition.sizeExpressions) delete parameter.sizeExpressions;
			const current = previous.get(id);
			if (current && !definition.sizeExpressions) delete current.sizeExpressions;
			sketch.parameters.set(definition.name, current ? Object.assign(current, parameter) : parameter);
		}
		applyUpdates();
		if (errors.size) {
			sketch.rollbackTransaction();
			return firstError(errors);
		}
		sketch.solve();
	} catch (error) {
		sketch.rollbackTransaction();
		throw error;
	}
	sketch.commitTransaction(false);
	if (renames.size) renameInOtherPieces(sketch, renames);
	return { success: true };
}

/** Parameters are shared (PCE-6), so a rename reaches the stored pieces' formulas too. */
function renameInOtherPieces(sketch: SketchDocument, renames: ReadonlyMap<string, string>): void {
	const rename = (record: Record<string, unknown>) =>
		Object.fromEntries(
			Object.entries(record).map(([key, value]) => [
				key,
				typeof value === 'string' && /(^e|E)xpression$/.test(key)
					? renameParametersInExpression(value, renames)
					: value,
			])
		);
	for (const piece of sketch.pieces) {
		if (!piece.snapshot?.constraints) continue;
		piece.snapshot = {
			...piece.snapshot,
			constraints: piece.snapshot.constraints.map(c =>
				rename(c as unknown as Record<string, unknown>)
			) as unknown as typeof piece.snapshot.constraints,
		};
	}
}

export function recomputeParametersAndConstraints(
	sketch: SketchDocument,
	pushHistory = false
): {
	success: boolean;
	errors: Map<string, string>;
} {
	const { values, errors, applyUpdates } = prepareParameterUpdates(sketch, sketch.getAllParameters(), new Map());
	if (errors.size) return { success: false, errors };
	if (pushHistory) sketch.pushHistory();
	for (const [name, value] of values) sketch.parameters.get(name)!.value = value;
	applyUpdates();
	sketch.solve();
	if (!sketch.isInTransaction()) sketch.notify();
	return { success: errors.size === 0, errors };
}
