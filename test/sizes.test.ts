import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import {
	SIZE_TEMPLATES,
	isHiddenBySize,
	lineStyleName,
	readSizeSettings,
	sizeDash,
	sizesFromTemplate,
	type SizeSettings,
} from '../src/model/sizes';
import {
	applySketchParameters,
	gradeExpressions,
	setActiveSize,
	updateSketchParameter,
} from '../src/model/parameterOperations';
import { evaluateExpression } from '../src/math/expression';

function sketchWithLine() {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 0 });
	const b = sketch.addPoint({ x: 10, y: 0 });
	const c = sketch.addPoint({ x: 0, y: 20 });
	const ab = sketch.addLine(a.id, b.id);
	const ac = sketch.addLine(a.id, c.id);
	return { sketch, a, b, c, ab, ac };
}

const twoSizes = (): SizeSettings => ({
	sizes: [
		{ id: 's', name: 'S', color: '#ff0000' },
		{ id: 'm', name: 'M', color: '#00ff00' },
	],
	active: 's',
	hidden: [],
});

describe('size range', () => {
	it('builds every template with unique ids and colors', () => {
		for (const template of SIZE_TEMPLATES) {
			const sizes = sizesFromTemplate(template.id);
			assert.deepEqual(
				sizes.map(s => s.name),
				[...template.names]
			);
			assert.equal(new Set(sizes.map(s => s.id)).size, sizes.length);
			assert.ok(sizes.every(s => /^#[0-9a-f]{6}$/.test(s.color)));
		}
	});

	it('drops invalid sizes and unknown ids from untrusted settings', () => {
		const read = readSizeSettings({
			sizes: [
				{ id: 'a', name: 'A', color: 'red' },
				{ id: 'a', name: 'dup' },
				{ name: 'no id' },
				{ id: 'b', name: 'B' },
			],
			active: 'zz',
			hidden: ['b', 'b', 'zz'],
		});
		assert.deepEqual(
			read.sizes.map(s => s.id),
			['a', 'b']
		);
		assert.match(read.sizes[0].color, /^#[0-9a-f]{6}$/);
		assert.equal(read.active, 'a');
		assert.deepEqual(read.hidden, ['b']);
		assert.deepEqual(readSizeSettings(null), { sizes: [], active: null, hidden: [] });
	});

	it('treats an element with no sizes as on every size', () => {
		const settings = { ...twoSizes(), active: 'm', hidden: ['s', 'm'] };
		assert.equal(isHiddenBySize({ id: 'x' }, settings), false);
		assert.equal(isHiddenBySize({ id: 'x', sizes: ['s'] }, settings), true);
		assert.equal(isHiddenBySize({ id: 'x', sizes: ['s', 'm'] }, { ...settings, hidden: ['s'] }), false);
	});

	it('always shows the active size, keeping its own choice for when another size is active', () => {
		const settings = { ...twoSizes(), hidden: ['s'] };
		assert.equal(isHiddenBySize({ id: 'x', sizes: ['s'] }, settings), false);
		assert.equal(isHiddenBySize({ id: 'x', sizes: ['s'] }, { ...settings, active: 'm' }), true);
	});
});

describe('size layers', () => {
	it('hides elements on hidden sizes and points only they use', () => {
		const { sketch, a, b, c, ab, ac } = sketchWithLine();
		sketch.setSizeSettings(twoSizes());
		sketch.setEntitySizes([ab.id], ['m']);
		assert.equal(sketch.getHiddenBySizeIds().size, 0);

		sketch.setSizeSettings({ ...twoSizes(), hidden: ['m'] });
		const hidden = sketch.getHiddenBySizeIds();
		assert.ok(hidden.has(ab.id) && hidden.has(b.id));
		// a is shared with a line on every size.
		assert.ok(!hidden.has(a.id) && !hidden.has(c.id) && !hidden.has(ac.id));
	});

	it('undoes a size change and keeps sizes through save and reopen', () => {
		const { sketch, ab } = sketchWithLine();
		sketch.setSizeSettings(twoSizes());
		sketch.setEntitySizes([ab.id], ['s']);
		assert.deepEqual(sketch.lines.get(ab.id)!.sizes, ['s']);

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.lines.get(ab.id)!.sizes, ['s']);
		assert.deepEqual(reopened.sizeSettings, twoSizes());

		sketch.undo();
		assert.equal(sketch.lines.get(ab.id)!.sizes, undefined);
	});

	it('deletes elements only on a deleted size and strips it from the rest', () => {
		const { sketch, ab, ac } = sketchWithLine();
		sketch.setSizeSettings(twoSizes());
		sketch.setEntitySizes([ab.id], ['m']);
		sketch.setEntitySizes([ac.id], ['s', 'm']);
		assert.deepEqual(sketch.entitiesOnlyOnSize('m'), [ab.id]);

		sketch.deleteSize('m');
		assert.equal(sketch.lines.has(ab.id), false);
		assert.deepEqual(sketch.lines.get(ac.id)!.sizes, ['s']);
		assert.deepEqual(
			sketch.sizeSettings.sizes.map(s => s.id),
			['s']
		);
	});
});

describe('per-size parameters', () => {
	it('grades from a base size by a step', () => {
		const graded = gradeExpressions(['a', 'b', 'c', 'd'], 'b', '26 in', '1 in');
		assert.equal(graded.b, '26 in');
		assert.equal(evaluateExpression(graded.a), 25 * 25.4);
		assert.equal(evaluateExpression(graded.d), 28 * 25.4);
	});

	it('drives geometry from the active size', () => {
		const { sketch, a, b } = sketchWithLine();
		sketch.setSizeSettings(twoSizes());
		const result = applySketchParameters(sketch, [
			{ name: 'waist', expression: '20 mm', sizeExpressions: { s: '20 mm', m: '30 mm' } },
		]);
		assert.equal(result.success, true);
		const c = sketch.addDistanceConstraint(a.id, b.id, 10)!;
		assert.equal(sketch.updateDimensionalConstraint(c.id, 'waist'), true);
		const length = () => sketch.points.get(a.id)!.distanceTo(sketch.points.get(b.id)!);
		assert.ok(Math.abs(length() - 20) < 1e-6);

		assert.equal(setActiveSize(sketch, 'm').success, true);
		assert.equal(sketch.sizeSettings.active, 'm');
		assert.equal(sketch.parameters.get('waist')!.expression, '30 mm');
		assert.ok(Math.abs(length() - 30) < 1e-6);
	});

	it('renames parameters inside per-size expressions', () => {
		const sketch = new SketchDocument();
		applySketchParameters(sketch, [
			{ name: 'w', expression: '10' },
			{ name: 'h', expression: 'w', sizeExpressions: { s: 'w', m: 'w * 2' } },
		]);
		assert.equal(updateSketchParameter(sketch, 'w', 'waist', '10').success, true);
		assert.deepEqual(sketch.parameters.get('h')!.sizeExpressions, { s: 'waist', m: 'waist * 2' });
	});
});

describe('size line styles', () => {
	it('uses a size’s own dash, else the style for its place; reads only valid dashes', () => {
		const settings = readSizeSettings({
			sizes: [
				{ id: 'a', name: 'S', color: '#000000' },
				{ id: 'b', name: 'M', color: '#000000', dash: [4.23, 1.69] },
				{ id: 'c', name: 'L', color: '#000000', dash: ['x'] },
			],
		});
		const [s, m, l] = settings.sizes;
		assert.deepEqual(sizeDash(settings.sizes, s), []);
		assert.deepEqual(sizeDash(settings.sizes, m), [4.23, 1.69]);
		assert.deepEqual(sizeDash(settings.sizes, l), [0.8, 0.8]);
		assert.equal(lineStyleName(sizeDash(settings.sizes, l)), 'dotted');
		assert.equal(lineStyleName([4.23, 1.69]), 'dashes 4.23/1.69 mm');
	});
});
