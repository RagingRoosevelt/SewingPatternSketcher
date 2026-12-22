import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import type { Viewport } from './viewport';

type Endpoints = { p1Id: string; p2Id: string };

function key(a: string, b: string): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`;
}

// One layout per frame. Use the drawn line's direction even if a constraint
// lists its endpoints in reverse order.
export class LineBadgeLayout {
	private readonly lines = new Map<string, Endpoints>();
	private readonly endpoints = new Map<string, Endpoints | null>();
	private readonly occupied = new Map<string, Vec2[]>();

	private readonly sketch: SketchDocument;
	private readonly viewport: Viewport;

	constructor(sketch: SketchDocument, viewport: Viewport) {
		this.sketch = sketch;
		this.viewport = viewport;
		for (const line of sketch.lines.values()) {
			this.lines.set(key(line.p1Id, line.p2Id), line);
			if (line.isSplineHandle) continue;
			for (const id of [line.p1Id, line.p2Id]) {
				this.endpoints.set(id, this.endpoints.has(id) ? null : line);
			}
		}
	}

	endpoint(pointId: string) {
		return this.endpoints.get(pointId);
	}

	place(a: string, b: string, anchor?: Vec2): Vec2 | null {
		const id = key(a, b);
		const line = this.lines.get(id);
		const p1 = this.sketch.points.get(line?.p1Id ?? a);
		const p2 = this.sketch.points.get(line?.p2Id ?? b);
		if (!p1 || !p2) return null;
		const start = this.viewport.worldToScreen(p1);
		const end = this.viewport.worldToScreen(p2);
		const u = new Vec2().subVectors(end, start).normalizeOrUnitX();
		// Screen Y grows downwards. The left normal is (dy, -dx).
		const base = (anchor?.clone() ?? new Vec2().midpoint(start, end)).addScaledVector(u.clone().perpendicular(), -14);
		const used = this.occupied.get(id) ?? [];
		this.occupied.set(id, used);
		// Keep square badges clear of each other even at 45 degrees.
		const step = 22 / Math.max(Math.abs(u.x), Math.abs(u.y));
		const pos = base.clone();
		for (let i = 1; used.some(p => Math.abs(p.x - pos.x) < 20 && Math.abs(p.y - pos.y) < 20); i++) {
			pos.copy(base).addScaledVector(u, Math.ceil(i / 2) * (i % 2 ? step : -step));
		}
		used.push(pos);
		return pos;
	}
}
