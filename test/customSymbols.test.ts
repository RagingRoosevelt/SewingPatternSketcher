import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	importSymbolSvg,
	lineGraphicMap,
	newCustomGraphic,
	normalizePath,
	pointGraphicMap,
	readCustomGraphic,
} from '../src/model/customSymbols';
import { SketchDocument } from '../src/model/sketch';
import { addLineSymbol, addPointSymbol, symbolGraphic } from '../src/model/symbols';

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

describe('custom symbol graphics', () => {
	it('keeps only geometry from a hostile SVG', () => {
		const svg = `<?xml version="1.0"?>
			<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 10 10">
				<script>fetch('https://example.com')</script>
				<style>@import url(https://example.com/x.css); path { fill: red }</style>
				<image href="https://example.com/a.png" x="0" y="0" width="5" height="5"/>
				<a href="javascript:alert(1)"><rect x="0" y="0" width="10" height="2" onclick="alert(2)" style="fill:none;stroke:#000"/></a>
				<foreignObject><div>hi</div></foreignObject>
				<use href="#x"/>
				<g transform="translate(5 5)"><circle r="2" fill="url(https://example.com/#g)"/></g>
			</svg>`;
		const result = importSymbolSvg(svg);
		assert.ok(!('error' in result));
		assert.equal(result.paths.length, 2);
		const text = JSON.stringify(result);
		for (const bad of ['script', 'alert', 'http', 'href', 'onload', 'onclick', 'url', 'style']) {
			assert.equal(text.includes(bad), false, bad);
		}
		for (const p of result.paths) assert.match(p.d, /^[MLCZ\d\s.-]*$/);
		assert.deepEqual(
			result.paths.map(p => [p.fill, p.stroke]),
			[
				[false, true],
				[true, false],
			]
		);
		assert.deepEqual(
			result.box.map(v => Math.round(v * 1000) / 1000),
			[0, 0, 10, 7]
		);
	});

	it('normalizes relative, smooth, quadratic and arc commands', () => {
		const segs = normalizePath('m1 1 h2 v2 l-1 0 q1 1 2 0 t2 0 s1 1 2 0 a1 1 0 0 1 2 0 z');
		assert.ok(segs.every(s => 'MLCZ'.includes(s[0])));
		assert.deepEqual(segs[0], ['M', 1, 1]);
		assert.deepEqual(segs[1], ['L', 3, 1]);
		assert.deepEqual(segs[2], ['L', 3, 3]);
		const last = segs.at(-2)!;
		close(last.at(-2) as number, 10);
		close(last.at(-1) as number, 3);
		assert.deepEqual(normalizePath('M0 0 Z 5 5'), [['M', 0, 0], ['Z']]);
		// Broken numbers drop the whole path.
		assert.deepEqual(normalizePath('M0 0 L1 x'), []);
	});

	it('keeps a line symbol’s ends at their size and stretches the middle', () => {
		const g = newCustomGraphic('g', 'Arrow', 'grainline', {
			paths: [{ d: 'M0 0 L100 0', fill: false, stroke: true }],
			box: [0, -5, 100, 10],
		});
		g.mmPerUnit = 0.1;
		const map = lineGraphicMap(g, [0, 0], [200, 0]);
		// The first 25 units are 2.5 mm and the last 25 end 2.5 mm before p2.
		close(map([25, 0])[0], 2.5);
		close(map([75, 0])[0], 197.5);
		close(map([50, 0])[0], 100);
		close(map([0, 5])[1], 0.5);
		close(lineGraphicMap(g, [0, 0], [200, 0], true)([0, 5])[1], -0.5);
	});

	it('points a point symbol along its direction', () => {
		const g = newCustomGraphic('g', 'Notch', 'notch', {
			paths: [{ d: 'M0 0 L0 -10', fill: false, stroke: true }],
			box: [-1, -10, 2, 10],
		});
		g.anchor = [0, 0];
		g.mmPerUnit = 0.5;
		// The graphic points up (-90°); on a notch facing +x the tip lands 5 mm to the right.
		const [x, y] = pointGraphicMap(g, [10, 10], [1, 0])([0, -10]);
		close(x, 15);
		close(y, 10);
	});

	it('draws a project’s graphic in place of the built-in one', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x: 100, y: 0 });
		const grain = addLineSymbol(sketch, 'grainline', a.id, b.id);
		const button = addPointSymbol(sketch, 'button', sketch.addPoint({ x: 0, y: 50 }).id);
		sketch.customSymbols.grainline = newCustomGraphic('g', 'Mine', 'grainline', {
			paths: [{ d: 'M0 0 L10 0', fill: true, stroke: true }],
			box: [0, 0, 10, 1],
		});
		const g = symbolGraphic(sketch, grain, 'dots')!;
		assert.equal(g.paths.length, 2);
		// The path sits half a unit (1 mm) above the graphic's axis.
		assert.match(g.paths[0].d, /^M0 -1 L100 -1$/);
		// Other types keep the built-in graphic.
		assert.equal(symbolGraphic(sketch, button, 'dots')!.paths.filter(p => p.fill).length, 2);
		const svg = sketch.exportSVG();
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(svg).success, true);
		assert.deepEqual(reopened.customSymbols, sketch.customSymbols);
	});

	it('refuses stored graphics with anything but normalized path data', () => {
		const good = {
			id: 'g',
			name: 'x',
			type: 'button',
			paths: [{ d: 'M0 0 L1 1 Z', fill: true, stroke: false }],
			box: [0, 0, 1, 1],
			mmPerUnit: 1,
		};
		assert.ok(readCustomGraphic(good));
		assert.equal(readCustomGraphic({ ...good, paths: [{ d: 'M0 0" onload="x', fill: true, stroke: false }] }), null);
		assert.equal(readCustomGraphic({ ...good, type: 'dart' }), null);
	});
});
