/**
 * The Project tool's source when the edited piece has ghosts (PCE-15): hovering highlights the
 * ghost's point, line or curve under the pointer, and a click projects it. Anything else is passed
 * to the embedding host's projection, when there is one (DRW-14).
 */
import { Vec2, type XY } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { withPieceSketch } from '../model/pieceOperations';
import type { PieceGhost } from '../model/pieces';
import { definingPoints, ghostToPiece, outlineOf, pieceToGhost, projectFromGhost } from '../model/projections';
import { findAllSelectableNear } from './hitTesting';
import type { ProjectionHost } from './tools/types';
import type { Viewport } from './viewport';

interface GhostHit {
	ghost: PieceGhost;
	source: SketchDocument;
	entityId: string;
}

export class GhostProjectionHost implements ProjectionHost {
	/** Each ghosted piece's sketch, solved once per version of it and of the parameters. */
	private sources = new Map<string, { snapshot: unknown; params: string; sketch: SketchDocument }>();

	private readonly sketch: SketchDocument;
	private readonly viewport: Viewport;
	private readonly svg: SVGSVGElement;
	private readonly showCandidate: (points: readonly XY[]) => void;
	private readonly host?: ProjectionHost;

	constructor(
		sketch: SketchDocument,
		viewport: Viewport,
		svg: SVGSVGElement,
		showCandidate: (points: readonly XY[]) => void,
		host?: ProjectionHost
	) {
		this.sketch = sketch;
		this.viewport = viewport;
		this.svg = svg;
		this.showCandidate = showCandidate;
		this.host = host;
	}

	/** The ghosts shown: a hidden one is not projected from (PCE-10). */
	private get ghosts(): PieceGhost[] {
		return (this.sketch.pieces.find(p => p.id === this.sketch.activePieceId)?.ghosts ?? []).filter(g => !g.hidden);
	}

	available(): boolean {
		return this.ghosts.length > 0 || !!this.host;
	}

	hover(client: Vec2 | null): void {
		const hit = client && this.hitAt(client);
		if (!hit) {
			this.showCandidate([]);
			this.host?.hover(client);
			return;
		}
		this.host?.hover(null);
		const place = ghostToPiece(hit.ghost.placement);
		this.showCandidate(outlineOf(hit.source, hit.entityId).map(place));
	}

	pick(client: Vec2, construction: boolean): void {
		const hit = this.hitAt(client);
		if (!hit) {
			this.host?.pick(client, construction);
			return;
		}
		projectFromGhost(this.sketch, hit.ghost.id, hit.entityId, construction, hit.source);
		this.showCandidate([]);
	}

	private sourceOf(pieceId: string): SketchDocument | undefined {
		const piece = this.sketch.pieces.find(p => p.id === pieceId);
		if (!piece || piece.id === this.sketch.activePieceId) return undefined;
		const params = JSON.stringify(this.sketch.getAllParameters().map(p => p.value));
		const cached = this.sources.get(pieceId);
		if (cached?.snapshot === piece.snapshot && cached.params === params) return cached.sketch;
		const sketch = withPieceSketch(this.sketch, pieceId, s => s);
		if (sketch) this.sources.set(pieceId, { snapshot: piece.snapshot, params, sketch });
		return sketch;
	}

	/** The first ghost element under the pointer that can be projected, points first. */
	private hitAt(client: XY): GhostHit | null {
		const rect = this.svg.getBoundingClientRect();
		const screen = new Vec2(client.x - rect.left, client.y - rect.top);
		for (const ghost of this.ghosts) {
			const source = this.sourceOf(ghost.pieceId);
			if (!source) continue;
			// The viewport as seen from the ghost's own frame: a rigid move, so distances keep.
			const [place, unplace] = [ghostToPiece(ghost.placement), pieceToGhost(ghost.placement)];
			const view = Object.create(this.viewport, {
				worldToScreen: { value: (p: XY) => this.viewport.worldToScreen(place(p)) },
				screenToWorld: { value: (s: XY) => unplace(this.viewport.screenToWorld(s)) },
			}) as Viewport;
			const hit = findAllSelectableNear(source, view, screen).find(
				h => h.type !== 'constraint' && definingPoints(source, h.id)
			);
			if (hit) return { ghost, source, entityId: hit.id };
		}
		return null;
	}
}
