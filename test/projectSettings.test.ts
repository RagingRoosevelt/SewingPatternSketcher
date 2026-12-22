import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { SEAM_ALLOWANCE, defaultSeamAllowance, ensureSeamAllowance, seamAllowance } from '../src/model/project';
import { updateSketchParameter } from '../src/model/parameterOperations';
import { DEFAULT_DISPLAY_SETTINGS } from '../src/model/units';

describe('seam allowance', () => {
	it('defaults to 5/8 in, or 1.5 cm in metric units', () => {
		assert.equal(defaultSeamAllowance('in'), '5/8 in');
		assert.equal(defaultSeamAllowance('ft'), '5/8 in');
		assert.equal(defaultSeamAllowance('mm'), '1.5 cm');
		assert.equal(defaultSeamAllowance('m'), '1.5 cm');
	});

	it('is added once, in the sketch display unit', () => {
		const sketch = new SketchDocument();
		sketch.setDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, unit: 'in' });
		assert.equal(ensureSeamAllowance(sketch), true);
		assert.equal(ensureSeamAllowance(sketch), false);
		assert.ok(Math.abs(seamAllowance(sketch)! - 15.875) < 1e-9);
	});

	it('drives every dimension that uses it', () => {
		const sketch = new SketchDocument();
		ensureSeamAllowance(sketch);
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 30, y: 0 });
		sketch.addLine(a.id, b.id);
		const c = sketch.addDistanceConstraint(a.id, b.id, 30)!;
		assert.equal(sketch.updateDimensionalConstraint(c.id, `2 * ${SEAM_ALLOWANCE}`), true);
		assert.ok(Math.abs(a.distanceTo(sketch.points.get(b.id)!) - 30) < 1e-6);

		assert.equal(updateSketchParameter(sketch, SEAM_ALLOWANCE, SEAM_ALLOWANCE, '1 cm').success, true);
		assert.ok(Math.abs(sketch.points.get(a.id)!.distanceTo(sketch.points.get(b.id)!) - 20) < 1e-6);
	});
});
