import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { setPieceViews } from '../src/model/pieceOperations';
import { entityViews, hiddenViews, isHiddenByView, outsideViews, readViewSettings } from '../src/model/views';

const settings = () =>
	readViewSettings({
		views: [
			{ id: 'a', name: 'A', color: '#000000' },
			{ id: 'b', name: 'B', color: 'nope' },
		],
		active: 'a',
		hidden: ['a', 'b', 'gone'],
		word: '  Version ',
	});

describe('views', () => {
	it('reads settings, dropping unknown ids and bad colors', () => {
		const s = settings();
		assert.deepEqual(s.hidden, ['a', 'b']);
		assert.equal(s.word, 'Version');
		assert.match(s.views[1].color, /^#[0-9a-f]{6}$/i);
		assert.equal(readViewSettings(undefined).word, 'View');
	});

	it('always shows the active view and entities in every view', () => {
		const s = settings();
		assert.deepEqual(hiddenViews(s), ['b']);
		assert.equal(isHiddenByView({ views: ['b'] }, s), true);
		assert.equal(isHiddenByView({ views: ['a', 'b'] }, s), false);
		assert.equal(isHiddenByView({}, s), false);
		// Ids of deleted views are ignored: the entity is then in every view.
		assert.equal(entityViews({ views: ['gone'] }, s), undefined);
	});

	it('hides elements only in hidden views, and keeps views through save and open', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint(new Vec2(0, 0)).id;
		const p2 = sketch.addPoint(new Vec2(10, 0)).id;
		const line = sketch.addLine(p1, p2).id;
		sketch.setViewSettings(settings());
		sketch.setEntityViews([line], ['b']);
		sketch.pieces[0].views = ['a'];
		assert.ok(sketch.getHiddenBySizeIds().has(line));
		assert.ok(sketch.getHiddenBySizeIds().has(p1), 'a point only the hidden line uses is hidden');

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.lines.get(line)?.views, ['b']);
		assert.deepEqual(reopened.pieces[0].views, ['a']);
		assert.equal(reopened.viewSettings.word, 'Version');
		assert.deepEqual(
			reopened.viewSettings.views.map(v => v.name),
			['A', 'B']
		);
	});

	it('puts pieces in views and leaves out what no chosen view has when printing', () => {
		const sketch = new SketchDocument();
		sketch.setViewSettings(settings());
		const id = sketch.pieces[0].id;
		setPieceViews(sketch, id, ['b']);
		assert.deepEqual(sketch.pieces[0].views, ['b']);
		assert.equal(outsideViews(sketch.pieces[0], sketch.viewSettings, ['a']), true);
		setPieceViews(sketch, id, ['a', 'b']);
		assert.equal(sketch.pieces[0].views, undefined, 'every view is the default');

		const p1 = sketch.addPoint(new Vec2(0, 0)).id;
		const p2 = sketch.addPoint(new Vec2(10, 0)).id;
		const line = sketch.addLine(p1, p2).id;
		sketch.setEntityViews([line], ['a']);
		const hidden = sketch.hiddenIdsWhere(e => outsideViews(e, sketch.viewSettings, ['b']));
		assert.deepEqual([...hidden].sort(), [line, p1, p2].sort());
		assert.equal(sketch.hiddenIdsWhere(e => outsideViews(e, sketch.viewSettings, ['a'])).size, 0);
	});
});
