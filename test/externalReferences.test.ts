import assert from 'node:assert/strict';
import { it } from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import type { SVGRenderer } from '../src/canvas/renderer';
import type { ProjectionHost } from '../src/canvas/tools/types';
import { Viewport } from '../src/canvas/viewport';
import { FIXED_REFERENCE_PREFIX, SketchDocument } from '../src/model/sketch';
import { SketchLine, SketchPoint } from '../src/model/types';

function fixedLine(name: string, x1: number, y1: number, x2: number, y2: number) {
	const id = `${FIXED_REFERENCE_PREFIX}${name}:0`;
	const p1 = Object.freeze(new SketchPoint(`${id}:a`, x1, y1, true));
	const p2 = Object.freeze(new SketchPoint(`${id}:b`, x2, y2, true));
	return [Object.freeze(new SketchLine({ id, p1Id: p1.id, p2Id: p2.id })), p1, p2] as const;
}

/** A sketch whose host projects every external reference to the line stored as its source. */
function hostedSketch() {
	const sketch = new SketchDocument();
	const face = fixedLine('face', 0, 90, 100, 90);
	sketch.onExternalReferencesChange = () =>
		sketch.setFixedReferences([
			...face,
			...[...sketch.externalReferences.values()].flatMap(({ id, source }) =>
				fixedLine(id, ...(source as [number, number, number, number]))
			),
		]);
	sketch.onExternalReferencesChange();
	return { sketch, face };
}

function canvasFor(sketch: SketchDocument, host?: ProjectionHost) {
	const viewport = new Viewport(800, 600);
	viewport.zoom = 4;
	const listeners = new Map<string, () => void>();
	const svg = {
		style: {},
		classList: { toggle() {}, remove() {} },
		getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 600 }),
		addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
	} as unknown as SVGSVGElement;
	const renderer = { clearPreviews() {}, render() {}, updateRegionHover() {} } as unknown as SVGRenderer;
	const previousWindow = globalThis.window;
	globalThis.window = new EventTarget() as Window & typeof globalThis;
	try {
		const interaction = new CanvasInteraction(svg, sketch, viewport, renderer);
		if (host) interaction.setProjectionHost(host);
		const mouse = (x: number, y: number) => {
			const screen = viewport.worldToScreen({ x, y });
			return { button: 0, clientX: screen.x + 10, clientY: screen.y + 20, target: svg } as unknown as MouseEvent;
		};
		return { interaction, mouse, leave: () => listeners.get('mouseleave')!() };
	} finally {
		globalThis.window = previousWindow;
	}
}

it('stores only the links of external references and omits them from sketches without any', () => {
	const { sketch } = hostedSketch();
	assert.equal('externalReferences' in sketch.takeSnapshot(), false);
	const reference = sketch.addExternalReference([0, 0, 40, 0], true);
	const snapshot = sketch.takeSnapshot();
	assert.deepEqual(snapshot.externalReferences, [{ id: 'Ref-1', source: [0, 0, 40, 0], construction: true }]);
	assert.equal(snapshot.lines.length, 0);
	assert.equal(sketch.getExternalReference('projection:Ref-1:0')?.id, reference.id);
	assert.equal(sketch.getExternalReference('projection:face:0'), undefined);

	const restored = hostedSketch().sketch;
	restored.restoreSnapshot(snapshot);
	assert.ok(restored.isFixedReference('projection:Ref-1:0'));
	assert.equal(restored.addExternalReference([0, 1, 40, 1]).id, 'Ref-2');
});

it('undoes and redoes a projection together with its geometry', () => {
	const { sketch } = hostedSketch();
	sketch.addExternalReference([0, 0, 40, 0]);
	assert.ok(sketch.getLine('projection:Ref-1:0'));
	assert.equal(sketch.undo(), true);
	assert.equal(sketch.externalReferences.size, 0);
	assert.equal(sketch.getLine('projection:Ref-1:0'), undefined);
	assert.equal(sketch.redo(), true);
	assert.ok(sketch.getLine('projection:Ref-1:0'));
});

it('removes the constraints of projected geometry with it, and undo restores both', () => {
	const { sketch } = hostedSketch();
	sketch.addExternalReference([0, 10, 40, 10]);
	const free = sketch.addPoint({ x: 12, y: 30 });
	const kept = sketch.addPoint({ x: 12, y: 80 });
	sketch.addPointOnLineConstraint(free.id, 'projection:Ref-1:0');
	sketch.addPointOnLineConstraint(kept.id, 'projection:face:0');
	assert.ok(Math.abs(sketch.points.get(free.id)!.y - 10) < 1e-6);

	sketch.removeEntity('projection:Ref-1:0');
	assert.equal(sketch.externalReferences.size, 0);
	assert.equal(sketch.constraints.size, 1);
	sketch.undo();
	assert.equal(sketch.constraints.size, 2);
	assert.ok(![...sketch.constraints.values()].some(constraint => sketch.hasMissingFixedReference(constraint)));
});

it('forwards Project tool pointers to the host in client coordinates', () => {
	const calls: unknown[] = [];
	const host: ProjectionHost = {
		hover: client => calls.push(client && [client.x, client.y]),
		pick: (client, construction) => calls.push(['pick', client.x, client.y, construction]),
	};
	const { sketch } = hostedSketch();
	const { interaction, mouse, leave } = canvasFor(sketch, host);
	interaction.setTool('project');
	assert.equal(interaction.activeTool, 'project');
	calls.length = 0;
	const event = mouse(5, 5);
	const previousNode = globalThis.Node;
	globalThis.Node = class {} as typeof Node;
	try {
		interaction['handleMouseMove'](event);
	} finally {
		globalThis.Node = previousNode;
	}
	interaction['handleMouseDown'](event);
	interaction.toggleConstructionMode();
	interaction['handleMouseDown'](event);
	leave();
	const at = [event.clientX, event.clientY];
	assert.deepEqual(calls, [at, ['pick', ...at, false], ['pick', ...at, true], null]);
});

it('keeps the Project tool unavailable without a host', () => {
	const { interaction } = canvasFor(hostedSketch().sketch);
	interaction.setTool('project');
	assert.equal(interaction.activeTool, 'select');
});

it('deletes projected geometry with the Delete tool but not the support face', () => {
	const { sketch } = hostedSketch();
	sketch.addExternalReference([0, 10, 40, 10]);
	const { interaction, mouse } = canvasFor(sketch);
	interaction.setTool('delete');
	interaction['handleMouseDown'](mouse(20, 90));
	assert.equal(sketch.externalReferences.size, 1);
	interaction['handleMouseDown'](mouse(20, 10));
	assert.equal(sketch.externalReferences.size, 0);
});
