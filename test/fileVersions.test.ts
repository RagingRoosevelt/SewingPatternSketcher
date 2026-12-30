import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { loadSketchFile, SKETCH_FILE_VERSION } from '../src/model/io/fileLoader';
import { ProjectionConstraint } from '../src/solver/constraints/projection';
import type { SketchSnapshot } from '../src/model/history';

// Fixtures of published file versions. They are frozen: never regenerate one, add a new fixture instead.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/file-versions/${name}`, import.meta.url), 'utf8');
const metadataOf = (svg: string) =>
	JSON.parse([...svg.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(section => section[1]).join(''));
const schema = JSON.parse(readFileSync(new URL('../file-schema.json', import.meta.url), 'utf8'));

function load(svg: string): SketchDocument {
	const sketch = new SketchDocument();
	const result = sketch.importSVG(svg);
	assert.equal(result.error, undefined);
	assert.equal(result.success, true);
	return sketch;
}

/** Deep equality with a tolerance for solver round-off. */
function assertClose(actual: unknown, expected: unknown, path = 'snapshot'): void {
	if (typeof expected === 'number' && typeof actual === 'number') {
		assert.ok(
			Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)),
			`${path}: ${actual} ≠ ${expected}`
		);
	} else if (expected && typeof expected === 'object') {
		assert.ok(actual && typeof actual === 'object', `${path}: expected an object`);
		const keys = new Set([...Object.keys(expected), ...Object.keys(actual as object)]);
		for (const key of keys) {
			const a = (actual as Record<string, unknown>)[key];
			const e = (expected as Record<string, unknown>)[key];
			if (a === undefined && e === undefined) continue;
			assertClose(a, e, `${path}.${key}`);
		}
	} else {
		assert.equal(actual, expected, path);
	}
}

const COLLECTIONS: Record<string, string> = {
	points: 'point',
	lines: 'line',
	circles: 'circle',
	arcs: 'arc',
	ellipses: 'ellipse',
	ellipticalArcs: 'ellipticalArc',
	splines: 'spline',
	texts: 'text',
	images: 'image',
	externalReferences: 'externalReference',
	parameters: 'parameter',
};
// The app recomputes these on load, so a stored value never takes effect.
const DERIVED = new Set(['constraint:offset.emptyDimension']);

/** Every field file-schema.json defines for the metadata's version that the metadata never uses. */
function missingSchemaFields(metadata: Record<string, unknown>): string[] {
	const version = metadata.version === 2 ? 1 : (metadata.version as number);
	const defs = schema.$defs;
	const snapshot = metadata.snapshot as Record<string, Array<Record<string, unknown>>>;
	const missing: string[] = [];
	const need = (label: string, present: boolean, def?: { 'x-since'?: number }) => {
		if ((def?.['x-since'] ?? 1) > version) return;
		if (!present && !DERIVED.has(label)) missing.push(label);
	};
	for (const [key, def] of Object.entries<{ 'x-since'?: number }>(schema.properties)) {
		if ((def['x-since'] ?? 1) <= version) need(key, key in metadata);
	}
	for (const [key, def] of Object.entries<{ 'x-since'?: number }>(defs.snapshot.properties)) {
		need(`snapshot.${key}`, key in snapshot, def);
	}
	for (const [collection, def] of Object.entries(COLLECTIONS)) {
		for (const [key, keyDef] of Object.entries<{ 'x-since'?: number }>(defs[def].properties)) {
			need(
				`${def}.${key}`,
				(snapshot[collection] ?? []).some(item => key in item),
				keyDef
			);
		}
	}
	const constraints = snapshot.constraints;
	// Common fields need to appear once; each variant's own fields need to appear on that type.
	for (const key of Object.keys(defs.constraint.properties)) {
		need(
			`constraint.${key}`,
			constraints.some(c => key in c)
		);
	}
	for (const variant of defs.constraint.oneOf) {
		for (const type of variant.properties.type.enum ?? [variant.properties.type.const]) {
			const ofType = constraints.filter(c => c.type === type);
			need(`constraint:${type}`, ofType.length > 0, variant);
			for (const key of Object.keys(variant.properties)) {
				need(
					`constraint:${type}.${key}`,
					ofType.some(c => key in c),
					variant
				);
			}
		}
	}
	return missing;
}

describe('file versions', () => {
	const current = load(fixture('v1.svg')).takeSnapshot();

	for (const name of ['v1.svg', 'v2.svg', 'v3.svg', 'v4.svg', 'v5.svg', 'v6.svg']) {
		it(`${name} uses every field in file-schema.json`, () => {
			assert.deepEqual(missingSchemaFields(metadataOf(fixture(name))), []);
		});
	}

	it('loads version 6 with its projected link (PCE-15)', () => {
		const sketch = load(fixture('v6.svg'));
		const link = sketch.constraints.get('c_proj-1');
		assert.ok(link instanceof ProjectionConstraint);
		assert.equal(link.unlinked, true);
		assert.equal(link.source.pieceName, 'Back');
		assert.equal(sketch.points.get('Point-113')!.fixed, true);
	});

	it('loads version 1 unchanged', () => {
		assertClose(current, metadataOf(fixture('v1.svg')).snapshot);
	});

	it('loads version 3 with its display and print settings', () => {
		const data = metadataOf(fixture('v3.svg'));
		const sketch = load(fixture('v3.svg'));
		assertClose(sketch.takeSnapshot(), data.snapshot);
		assert.deepEqual(sketch.displaySettings, data.displaySettings);
		// Settings added later take their defaults.
		assert.deepEqual(sketch.printSettings, {
			...data.printSettings,
			regions: false,
			dimensions: false,
			construction: false,
			lineTypes: ['fold', 'stitch'],
		});
	});

	it('loads version 3 as one piece with no sizes', () => {
		const sketch = load(fixture('v3.svg'));
		assert.deepEqual(
			sketch.pieces.map(p => [p.id, p.name, p.snapshot]),
			[['piece_1', 'Piece 1', undefined]]
		);
		assert.deepEqual(sketch.sizeSettings, { sizes: [], active: null, hidden: [] });
	});

	it('loads version 4 with its pieces, sizes and per-size parameters', () => {
		const data = metadataOf(fixture('v4.svg'));
		const sketch = load(fixture('v4.svg'));
		assertClose(sketch.takeSnapshot(), data.snapshot);
		assert.deepEqual(sketch.sizeSettings, data.sizeSettings);
		assert.equal(sketch.activePieceId, data.activePiece);
		assertClose(sketch.pieces, data.pieces, 'pieces');
		assert.ok(sketch.getAllParameters().some(p => p.sizeExpressions));
		assert.deepEqual(sketch.printLayouts, data.printLayouts);
		assert.deepEqual(sketch.symbolSettings, data.symbolSettings);
		assert.equal(sketch.symbols.size, 9);
		assert.deepEqual(sketch.customSymbols, data.customSymbols);
		assert.equal(sketch.pieces.find(p => p.id === sketch.activePieceId)?.ghosts?.length, 1);
	});

	it('loads version 2 as version 1', () => {
		assertClose(load(fixture('v2.svg')).takeSnapshot(), current);
	});

	it('maps legacy line flags to line types', () => {
		const expected = structuredClone(current) as SketchSnapshot;
		// Flags only distinguish solid, construction and spline handles.
		for (const key of ['lines', 'circles', 'arcs'] as const) {
			for (const item of expected[key]) {
				if (item.lineType !== 'solid' && item.lineType !== 'spline_handle') item.lineType = 'construction';
			}
		}
		assertClose(load(fixture('v1-legacy-flags.svg')).takeSnapshot(), expected);
	});

	it('keeps the sketch through a save and reopen', () => {
		const sketch = load(fixture('v1.svg'));
		const saved = sketch.exportSVG({ panX: 0, panY: 0, zoom: 1 });
		assert.equal(metadataOf(saved).version, SKETCH_FILE_VERSION);
		assertClose(load(saved).takeSnapshot(), current);
	});

	it('rejects versions it cannot upgrade and ignores non-Sketcher metadata', () => {
		const data = metadataOf(fixture('v1.svg'));
		assert.deepEqual(loadSketchFile({ ...data, version: 99 }), { error: 'Unsupported Sketcher SVG version 99' });
		assert.deepEqual(loadSketchFile({ ...data, version: '1' }), { error: 'Unsupported Sketcher SVG version 1' });
		assert.equal(loadSketchFile({ ...data, format: 'other' }), null);
		assert.equal(loadSketchFile({ format: 'svg-sketcher', version: 1 }), null);
		assert.equal(loadSketchFile('text'), null);
	});
});
