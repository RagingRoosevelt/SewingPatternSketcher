import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
	drawCustomGraphic,
	editableGraphic,
	importSymbolSvg,
	lineGraphicMap,
	newCustomGraphic,
	normalizePath,
	pointGraphicMap,
	readCustomGraphic,
	stretchZones,
} from '../src/model/customSymbols';
import { readExportedSvg } from '../src/model/print/pdf';
import { SketchDocument } from '../src/model/sketch';
import { addLineSymbol, addPointSymbol, symbolGraphic, updateSymbol } from '../src/model/symbols';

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

	it('keeps the ends of a graphic from before dimensioned parts at their size and stretches its middle', () => {
		const g = newCustomGraphic('g', 'Arrow', 'grainline', {
			paths: [{ d: 'M0 0 L100 0', fill: false, stroke: true }],
			box: [0, -5, 100, 10],
		});
		g.mmPerUnit = 0.1;
		g.stretch = [0.25, 0.75];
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

	it('turns a custom notch the way its direction points, out of the piece or into it', () => {
		const sketch = new SketchDocument();
		const edge = sketch.addLine(sketch.addPoint({ x: -20, y: 0 }).id, sketch.addPoint({ x: 20, y: 0 }).id);
		const p = sketch.addPoint({ x: 0, y: 0 });
		sketch.customSymbols.notch = newCustomGraphic('g', 'Mine', 'notch', {
			paths: [{ d: 'M0 0 L0 -10', fill: false, stroke: true }],
			box: [-1, -10, 2, 10],
		});
		sketch.customSymbols.notch.anchor = [0, 0];
		sketch.customSymbols.notch.mmPerUnit = 0.5;
		// Out of the piece is up (left of the edge, y up): in SVG, negative y.
		const notch = addPointSymbol(sketch, 'notch', p.id, { curveId: edge.id, side: 1 });
		const tipY = () =>
			Number(symbolGraphic(sketch, sketch.symbols.get(notch.id)!, 'dots')!.paths[0].d.split(/[ L]/).pop());
		close(tipY(), 5, 1e-6);
		updateSymbol(sketch, notch.id, { notchDirection: 'out' });
		close(tipY(), -5, 1e-6);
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

describe('dimensioned parts of custom symbol graphics (SYM-14)', () => {
	type Graphic = ReturnType<typeof newCustomGraphic>;
	const xs = (d: string) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => Number(m[1]));
	const span = (d: string) => Math.max(...xs(d)) - Math.min(...xs(d));
	// An arrow 40 mm long drawn in mm: a shaft from end to end and a 4 mm head at each end.
	const arrow = (): Graphic => ({
		id: 'g',
		name: 'Arrow',
		type: 'grainline',
		paths: [
			{ d: 'M0 0 L40 0', fill: false, stroke: true },
			{ d: 'M0 0 L4 -1.5 L4 1.5 Z', fill: true, stroke: false, dimensioned: true },
			{ d: 'M40 0 L36 -1.5 L36 1.5 Z', fill: true, stroke: false, dimensioned: true },
		],
		box: [0, -1.5, 40, 3],
		mmPerUnit: 1,
		start: [0, 0],
		end: [40, 0],
	});

	it('keeps dimensioned parts at their printed size at the ends and stretches the rest', () => {
		const g = arrow();
		assert.deepEqual(stretchZones(g), [[4, 36]]);
		const drawn = drawCustomGraphic(g, { p1: [0, 0], p2: [100, 0] });
		const [shaft, , head1, , head2] = [drawn.paths[0], ...drawn.paths.slice(1).flatMap(p => [p, p])];
		assert.equal(shaft.d, 'M0 0 L100 0');
		assert.equal(head1.d, 'M0 0 L4 -1.5 L4 1.5 Z');
		assert.equal(head2.d, 'M100 0 L96 -1.5 L96 1.5 Z');
		// Shorter than the heads: the stretch closes up and the heads keep their size.
		const short = drawCustomGraphic(g, { p1: [0, 0], p2: [5, 0] });
		assert.equal(span(short.paths[2].d), 4);
	});

	it('shares the stretch between the zones either side of a dimensioned part in the middle', () => {
		const g = arrow();
		g.paths.push({ d: 'M18 -2 L22 -2', fill: false, stroke: true, dimensioned: true });
		assert.deepEqual(stretchZones(g), [
			[4, 18],
			[22, 36],
		]);
		const bar = drawCustomGraphic(g, { p1: [0, 0], p2: [100, 0] }).paths.at(-1)!;
		// 4 mm wide, centered on the 100 mm line.
		assert.equal(bar.d, 'M48 -2 L52 -2');
	});

	it('stretches the whole graphic with nothing dimensioned, and centers it at its size with everything', () => {
		const g = arrow();
		for (const p of g.paths) delete p.dimensioned;
		assert.deepEqual(stretchZones(g), [[0, 40]]);
		assert.equal(drawCustomGraphic(g, { p1: [0, 0], p2: [80, 0] }).paths[1].d, 'M0 0 L8 -1.5 L8 1.5 Z');
		for (const p of g.paths) p.dimensioned = true;
		assert.deepEqual(stretchZones(g), []);
		assert.equal(drawCustomGraphic(g, { p1: [0, 0], p2: [100, 0] }).paths[0].d, 'M30 0 L70 0');
	});

	it('holds a dimensioned guide’s part at size without printing the guide', () => {
		const g = arrow();
		for (const p of g.paths) delete p.dimensioned;
		g.paths.push({ d: 'M0 0 L4 0', fill: false, stroke: true, dimensioned: true, construction: true });
		const drawn = drawCustomGraphic(g, { p1: [0, 0], p2: [100, 0] });
		assert.equal(drawn.paths.length, 3);
		assert.equal(drawn.paths[1].d, 'M0 0 L4 -1.5 L4 1.5 Z');
		// The other head, not held, stretches with the line.
		assert.ok(span(drawn.paths[2].d) > 4);
	});

	it('flips the graphic across the line for the other side, and follows the line’s direction', () => {
		const g = arrow();
		g.paths.push({ d: 'M10 2 L30 2', fill: false, stroke: true });
		const flipped = drawCustomGraphic(g, { p1: [0, 0], p2: [0, 100], mirror: true }).paths.at(-1)!;
		// Along +y (y down), across is −x; mirrored it is +x.
		assert.match(flipped.d, /^M2 /);
	});

	it('draws texts at their printed size, upright on a line drawn right to left', () => {
		const g = arrow();
		g.mmPerUnit = 0.5;
		g.texts = [{ text: 'CF', at: [20, -4], size: 6, angle: 0, dimensioned: true }];
		const drawn = drawCustomGraphic(g, { p1: [100, 0], p2: [0, 0] });
		const [t] = drawn.texts;
		assert.equal(t.text, 'CF');
		assert.equal(t.size, 3);
		close(t.x, 50);
		// Across −4 units is 2 mm on the left of p1→p2, which runs to −x: below, y down.
		close(t.y, 2);
		assert.equal(t.angle, 0);
		// The text holds its stretch of the axis.
		const zones = stretchZones(g);
		assert.equal(zones.length, 2);
		close(zones[0][1], 20 - 0.55 * 6);
	});

	it('scales a button’s parts with its diameter; dimensioned parts keep their size where the scaling puts them', () => {
		const g: Graphic = {
			id: 'b',
			name: 'Button',
			type: 'button',
			paths: [
				{ d: 'M-10 0 L10 0', fill: false, stroke: true },
				{ d: 'M4 -1 L6 -1 L6 1 L4 1 Z', fill: true, stroke: false, dimensioned: true },
			],
			box: [-10, -1, 20, 2],
			mmPerUnit: 0.5,
			anchor: [0, 0],
			direction: 0,
			radius: 10,
		};
		// Drawn for a 10 mm button; on a 20 mm one the rim doubles and the dot stays 1 mm, its middle at 5 mm.
		const drawn = drawCustomGraphic(g, { at: [0, 0], dir: [1, 0], diameter: 20 });
		assert.equal(drawn.paths[0].d, 'M-10 0 L10 0');
		assert.equal(drawn.paths[1].d, 'M4.5 -0.5 L5.5 -0.5 L5.5 0.5 L4.5 0.5 Z');
		// Before the reference circle, a button keeps the size it is drawn at.
		delete g.radius;
		assert.equal(drawCustomGraphic(g, { at: [0, 0], dir: [1, 0], diameter: 20 }).paths[0].d, 'M-5 0 L5 0');
	});

	it('draws a legacy graphic (stretch range) exactly as before, and edits it as two dimensioned guides', () => {
		// The v4 to v6 fixtures' grainline.
		const legacy = readCustomGraphic({
			id: 'graphic_1',
			name: 'Double arrow',
			type: 'grainline',
			paths: [
				{ d: 'M0 5 L100 5', fill: false, stroke: true },
				{ d: 'M0 5 L8 0 L8 10 Z', fill: true, stroke: true },
			],
			box: [0, 0, 100, 10],
			mmPerUnit: 0.2,
			start: [0, 5],
			end: [100, 5],
			stretch: [0.1, 0.9],
			label: { at: [50, 12], angle: 0 },
		})!;
		assert.deepEqual(legacy.stretch, [0.1, 0.9]);
		// The old map: the first and last 10 units are 2 mm each; between them stretches.
		const old = (along: number, length: number) =>
			along <= 10
				? along * 0.2
				: along >= 90
					? 2 + (length - 4) + (along - 90) * 0.2
					: 2 + ((along - 10) / 80) * (length - 4);
		const map = lineGraphicMap(legacy, [0, 0], [150, 0]);
		for (const along of [-5, 0, 4, 10, 37, 50, 90, 95, 100, 104]) close(map([along, 5])[0], old(along, 150));
		const edited = editableGraphic(legacy);
		assert.equal(edited.stretch, undefined);
		assert.deepEqual(
			edited.paths.filter(p => p.construction).map(p => [p.d, p.dimensioned]),
			[
				['M0 5 L10 5', true],
				['M90 5 L100 5', true],
			]
		);
		const editedMap = lineGraphicMap(edited, [0, 0], [150, 0]);
		for (const along of [-5, 0, 4, 10, 37, 50, 90, 95, 100, 104]) close(editedMap([along, 3])[0], map([along, 3])[0]);
		// A range of no length opened the gap there, and still does (not at the very end, which kept the graphic at start).
		for (const at of [0, 0.4, 0.75]) {
			const pinched = { ...legacy, stretch: [at, at] as [number, number] };
			const [before, after] = [
				lineGraphicMap(pinched, [0, 0], [150, 0]),
				lineGraphicMap(editableGraphic(pinched), [0, 0], [150, 0]),
			];
			for (const along of [0, 20, 39, 41, 60, 100]) close(after([along, 5])[0], before([along, 5])[0], 1e-3);
		}
		// The label still reads along the line, where it was.
		const sketch = new SketchDocument();
		const grain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 150, y: 0 }).id,
			{
				label: 'Grain',
			}
		);
		sketch.customSymbols.grainline = legacy;
		const [text] = symbolGraphic(sketch, grain, 'dots')!.texts;
		assert.deepEqual([text.x, text.y, text.angle, text.size], [75, 1.4, 0, 4]);
	});

	it('gives an old button graphic a reference circle at the size it printed on a 15 mm button', () => {
		const g = editableGraphic(
			readCustomGraphic({
				id: 'b',
				name: 'x',
				type: 'button',
				paths: [{ d: 'M0 0 L10 0 L10 10 L0 10 Z', fill: false, stroke: true }],
				box: [0, 0, 10, 10],
				mmPerUnit: 1.5,
			})!
		);
		assert.equal(g.radius, 5);
		assert.deepEqual(g.anchor, [5, 5]);
		const at15 = drawCustomGraphic(g, { at: [0, 0], dir: [1, 0], diameter: 15 }).paths[0].d;
		assert.equal(at15, 'M-7.5 -7.5 L7.5 -7.5 L7.5 7.5 L-7.5 7.5 Z');
	});

	it('imports each subpath as its own shape, keeps holes with their shape, and reads text as plain text', () => {
		const result = importSymbolSvg(`<svg xmlns="http://www.w3.org/2000/svg">
			<path d="M0 5 L100 5 M0 5 L8 0 L8 10 Z" fill="none" stroke="#000"/>
			<path d="M0 0 L10 0 L10 10 L0 10 Z M3 3 L7 3 L7 7 L3 7 Z" fill="#000"/>
			<g transform="translate(50 20) rotate(90)"><text x="0" y="0" style="font-size:4px;text-anchor:middle">A &lt;b&gt; &amp;&#x41;<tspan>!</tspan></text></g>
			<text x="1" y="1" onclick="alert(1)"><![CDATA[<script>]]></text>
		</svg>`);
		assert.ok(!('error' in result));
		assert.deepEqual(
			result.paths.map(p => p.d),
			['M0 5 L100 5', 'M0 5 L8 0 L8 10 Z', 'M0 0 L10 0 L10 10 L0 10 Z M3 3 L7 3 L7 7 L3 7 Z']
		);
		assert.equal(result.texts?.length, 1);
		const [t] = result.texts!;
		assert.equal(t.text, 'A <b> &A !');
		assert.equal(t.size, 4);
		assert.equal(t.angle, 90);
		// The baseline is 0.35 of the height below the center; turned 90°, that is along +x.
		close(t.at[0], 50 + 4 * 0.35);
		close(t.at[1], 20);
		const sketch = new SketchDocument();
		const grain = addLineSymbol(
			sketch,
			'grainline',
			sketch.addPoint({ x: 0, y: 0 }).id,
			sketch.addPoint({ x: 100, y: 0 }).id
		);
		sketch.customSymbols.grainline = newCustomGraphic('g', 'x', 'grainline', result);
		// The drawing escapes it; the file's metadata keeps it in CDATA.
		const svg = sketch.exportSVG().replace(/<metadata[\s\S]*?<\/metadata>/, '');
		assert.ok(svg.includes('A &lt;b&gt; &amp;A !'));
		assert.equal(svg.includes('<b>'), false);
		assert.equal(symbolGraphic(sketch, grain, 'dots')!.texts[0].text, 'A <b> &A !');
	});

	it('starts an imported line graphic with its short parts and texts dimensioned', () => {
		const result = importSymbolSvg(
			'<svg><path d="M0 5 L100 5" stroke="#000"/><path d="M0 5 L8 0 L8 10 Z M100 5 L92 0 L92 10 Z"/><text x="50" y="0">G</text></svg>'
		);
		assert.ok(!('error' in result));
		const g = newCustomGraphic('g', 'x', 'grainline', result);
		assert.equal(g.stretch, undefined);
		assert.deepEqual(
			g.paths.map(p => !!p.dimensioned),
			[false, true, true]
		);
		assert.equal(g.texts?.[0].dimensioned, true);
		const button = newCustomGraphic('b', 'x', 'button', result);
		assert.equal(button.radius, 50);
	});

	it('stores dimensioned parts, guides, texts and the reference circle, and refuses unsafe texts', () => {
		const raw = {
			id: 'g',
			name: 'x',
			type: 'button',
			paths: [
				{ d: 'M0 0 L1 1 Z', fill: true, stroke: false, dimensioned: true },
				{ d: 'M0 0 L1 0', fill: false, stroke: true, construction: true, dimensioned: 'yes' },
			],
			texts: [
				{ text: 'ok\u0007\nnow', at: [0, 0], size: 2, angle: 0, dimensioned: true },
				{ text: 'no size', at: [0, 0], size: -1, angle: 0 },
				{ text: '   ', at: [0, 0], size: 1, angle: 0 },
				{ text: 3, at: [0, 0], size: 1, angle: 0 },
				{ text: 'x'.repeat(300), at: [1, 2], size: 1, angle: Number.NaN },
			],
			box: [0, 0, 1, 1],
			mmPerUnit: 1,
			radius: 4,
		};
		const g = readCustomGraphic(raw)!;
		assert.deepEqual(g.paths, [
			{ d: 'M0 0 L1 1 Z', fill: true, stroke: false, dimensioned: true },
			{ d: 'M0 0 L1 0', fill: false, stroke: true, construction: true },
		]);
		assert.deepEqual(g.texts, [{ text: 'ok now', at: [0, 0], size: 2, angle: 0, dimensioned: true }]);
		assert.equal(g.radius, 4);
		assert.equal(readCustomGraphic({ ...raw, radius: -1 })!.radius, undefined);
		// Through a file and back.
		const sketch = new SketchDocument();
		sketch.customSymbols = { button: g };
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.customSymbols, sketch.customSymbols);
	});

	it('prints a custom graphic’s texts and shapes like the built-in symbols', () => {
		const sketch = new SketchDocument();
		addLineSymbol(sketch, 'grainline', sketch.addPoint({ x: 0, y: 0 }).id, sketch.addPoint({ x: 100, y: 0 }).id);
		const g = arrow();
		g.texts = [{ text: 'Bias', at: [20, -3], size: 3, angle: 0, dimensioned: true }];
		sketch.customSymbols.grainline = g;
		const artwork = readExportedSvg(sketch.exportSVG(undefined, 1));
		const text = artwork.drawables.find(d => d.kind === 'text');
		assert.ok(text && text.kind === 'text');
		assert.equal(text.text, 'Bias');
		assert.equal(text.size, 3);
		assert.equal(artwork.drawables.filter(d => d.kind === 'fill').length, 2);
	});
});

describe('custom symbol graphics in files (SYM-13, FMT-3)', () => {
	it('loads the version 6 fixture’s graphics with their dimensioned parts, guides, texts and reference circle', () => {
		const svg = readFileSync(new URL('./fixtures/file-versions/v6.svg', import.meta.url), 'utf8');
		const stored = JSON.parse([...svg.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(s => s[1]).join('')).customSymbols;
		const sketch = new SketchDocument();
		assert.equal(sketch.importSVG(svg).success, true);
		assert.deepEqual(sketch.customSymbols, stored);
		const button = sketch.customSymbols.button!;
		assert.equal(button.radius, 5);
		assert.deepEqual(
			button.paths.map(p => [!!p.dimensioned, !!p.construction]),
			[
				[false, false],
				[true, false],
				[false, true],
			]
		);
		assert.equal(button.texts?.[0].text, '4');
		// Its grainline is from before dimensioned parts and keeps its stretch range.
		assert.deepEqual(sketch.customSymbols.grainline!.stretch, [0.1, 0.9]);
	});
});
