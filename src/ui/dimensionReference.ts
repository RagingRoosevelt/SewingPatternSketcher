/** Switching a dimension between imposed and reference (CON-4), from the inspector or the canvas menu. */
import type { SketchDocument } from '../model/sketch';
import type { IConstraint } from '../solver/types';
import { showToast } from './toast';

/** Whether a constraint is a dimension that can be imposed or a reference. */
export const canBeReference = (c: IConstraint): boolean => !!c.isDimensional && !!c.updateReferenceValue && !c.isSoft;

/** Makes a dimension a reference or imposed, saying why when it cannot be imposed. */
export function setDimensionReference(sketch: SketchDocument, id: string, reference: boolean): void {
	if (sketch.setDimensionReference(id, reference) === 'dependent')
		showToast('The rest of the sketch already sets this dimension, so it stays a reference.');
}
