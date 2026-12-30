import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { addGhost, addPiece, removeGhost, setGhostPlacement, switchPiece } from '../src/model/pieceOperations';
import { projectFromGhost, projectionsCutBy, refreshProjections } from '../src/model/projections';
import { ProjectionConstraint } from '../src/solver/constraints';

const view = { panX: 0, panY: 0, zoom: 1 };
const near = (a: { x: number; y: number }, x: number, y: number) =>
	assert.ok(Math.abs(a.x - x) < 1e-6 && Math.abs(a.y - y) < 1e-6, `(${a.x}, ${a.y}) is not (${x}, ${y})`);

/** Piece 1 is edited with a ghost of "Bodice", whose seam is a 30 mm horizontal line from the origin. */
function bodiceAndFront() {
	const sketch = new SketchDocument();
	const bodice = addPiece(sketch, 'Bodice');
	switchPiece(sketch, bodice.id, view);
	const a = sketch.addPoint({ x: 0, y: 0 }, true);
	const b = sketch.addPoint({ x: 30, y: 0 });
	const seam = sketch.addLine(a.id, b.id);
	sketch.addHorizontalConstraint(a.id, b.id);
	const length = sketch.addDistanceConstraint(a.id, b.id, 30)!;
	const c = sketch.addPoint({ x: 0, y: 20 }, true);
	const round = sketch.addCircle(c.id, 5);
	const radius = sketch.addRadiusConstraint(round.id, 5)!;
	switchPiece(sketch, 'piece_1', view);
	const ghost = addGhost(sketch, bodice.id)!;
	setGhostPlacement(sketch, ghost.id, { x: 100, y: 10, rotation: 90 });
	sketch.clearHistory();
	const editBodice = (fn: () => void) => {
		switchPiece(sketch, bodice.id, view);
		fn();
		switchPiece(sketch, 'piece_1', view);
		refreshProjections(sketch);
	};
	return { sketch, bodice, ghost, seam, round, length, radius, editBodice };
}

const pointsOf = (sketch: SketchDocument, link: ProjectionConstraint) =>
	link.pointIds.map(id => sketch.points.get(id)!);

describe('projecting from a ghost (PCE-15)', () => {
	it('copies the element where the ghost shows it, held fixed by a projected link', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		const [p1, p2] = pointsOf(sketch, link);
		near(p1, 100, 10);
		near(p2, 100, 40);
		assert.ok(p1.fixed && p2.fixed);
		assert.equal(sketch.lines.get(link.targetId)?.lineType, 'solid');
		assert.equal(link.name, 'Projected from Bodice');
		assert.equal(sketch.undo(), true, 'one undo step');
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.constraints.size, 0);
	});

	it('projects as construction geometry in construction mode', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id, true)!;
		assert.equal(sketch.lines.get(link.targetId)?.lineType, 'construction');
	});

	it('is not negotiable: a dimension that would move it comes in as a reference', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		const [p1, p2] = link.pointIds;
		const d = sketch.addDistanceConstraint(p1, p2, 50)!;
		assert.equal(d.isReference, true);
		near(sketch.points.get(p2)!, 100, 40);
	});

	it('follows later changes to its source, and its ghost while that exists', () => {
		const { sketch, ghost, seam, length, editBodice } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		editBodice(() => sketch.updateDimensionalConstraint(length.id, 40));
		near(pointsOf(sketch, link)[1], 100, 50);
		setGhostPlacement(sketch, ghost.id, { x: 100, y: 10, rotation: 0 });
		refreshProjections(sketch);
		near(pointsOf(sketch, link)[1], 140, 10);
		removeGhost(sketch, ghost.id);
		refreshProjections(sketch);
		near(pointsOf(sketch, link)[1], 140, 10);
		editBodice(() => sketch.updateDimensionalConstraint(length.id, 20));
		near(pointsOf(sketch, link)[1], 120, 10);
		assert.equal(link.unlinked, undefined);
	});

	it("holds a circle's radius and follows it", () => {
		const { sketch, ghost, round, radius, editBodice } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, round.id)!;
		const circle = sketch.circles.get(link.targetId)!;
		near(sketch.points.get(circle.centerId)!, 80, 10);
		assert.equal(circle.radius, 5);
		// A circle's dimension is its diameter.
		editBodice(() => sketch.updateDimensionalConstraint(radius.id, 8));
		const again = sketch.constraints.get(link.id) as ProjectionConstraint;
		assert.ok(Math.abs(sketch.circles.get(again.targetId)!.radius - 4) < 1e-6);
	});

	it('keeps its last shape, unlinked, when its source is removed, and links again when it is back', () => {
		const { sketch, ghost, seam, editBodice } = bodiceAndFront();
		const first = projectFromGhost(sketch, ghost.id, seam.id)!;
		const linkOf = () => sketch.constraints.get(first.id) as ProjectionConstraint;
		let withSeam: ReturnType<SketchDocument['takeSnapshot']> | undefined;
		editBodice(() => {
			withSeam = sketch.takeSnapshot();
			assert.deepEqual(projectionsCutBy(sketch, [seam.id]), [{ pieceName: 'Piece 1', count: 1 }]);
			assert.deepEqual(projectionsCutBy(sketch, [seam.p2Id]), [{ pieceName: 'Piece 1', count: 1 }]);
			assert.deepEqual(projectionsCutBy(sketch, ['nothing']), []);
			// A point projected on its own goes when the line it ends is removed.
			assert.deepEqual(projectionsCutBy(sketch, [seam.id]).length, 1);
			sketch.removeEntity(seam.id);
		});
		assert.equal(linkOf().unlinked, true);
		assert.match(linkOf().name, /Unlinked/);
		near(pointsOf(sketch, linkOf())[1], 100, 40);
		// Switching pieces starts a new undo history: bring the seam back as undo would.
		editBodice(() => sketch.restoreSnapshot(withSeam!));
		assert.equal(linkOf().unlinked, undefined);
	});

	it('frees its geometry where it is when the link is deleted, and goes with its geometry', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		const [p1, p2] = pointsOf(sketch, link);
		sketch.removeConstraint(link.id);
		assert.ok(!p1.fixed && !p2.fixed);
		near(p2, 100, 40);
		const again = projectFromGhost(sketch, ghost.id, seam.id)!;
		sketch.removeEntity(again.targetId);
		sketch.cleanOrphanConstraints();
		assert.equal(sketch.constraints.has(again.id), false);
	});

	it('is saved with the piece and comes back as a link', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG(view)).success, true);
		const back = reopened.constraints.get(link.id);
		assert.ok(back instanceof ProjectionConstraint);
		assert.deepEqual(back.source, link.source);
		assert.equal(refreshProjections(reopened), false, 'nothing to move');
	});
});

describe('warning before removing a projected source (PCE-15)', () => {
	it('counts a projected point that goes with the element it belongs to, not a line sharing it', () => {
		const { sketch, ghost, seam, editBodice } = bodiceAndFront();
		projectFromGhost(sketch, ghost.id, seam.id);
		projectFromGhost(sketch, ghost.id, seam.p2Id);
		editBodice(() => {
			assert.deepEqual(projectionsCutBy(sketch, [seam.id]), [{ pieceName: 'Piece 1', count: 2 }]);
			// Removing the far point removes the seam too.
			assert.deepEqual(projectionsCutBy(sketch, [seam.p2Id]), [{ pieceName: 'Piece 1', count: 2 }]);
		});
	});
});

describe('line types of projections (PCE-15)', () => {
	// Switching pieces makes the link again from the saved piece: look it up afresh.
	const linkIn = (sketch: SketchDocument, link: ProjectionConstraint) =>
		sketch.constraints.get(link.id) as ProjectionConstraint;
	const lineTypeIn = (sketch: SketchDocument, link: ProjectionConstraint) =>
		sketch.lines.get(linkIn(sketch, link).targetId)?.lineType;

	it("takes its source's line type and follows later changes to it", () => {
		const { sketch, ghost, seam, editBodice } = bodiceAndFront();
		editBodice(() => sketch.setLineType(seam.id, 'fold'));
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		assert.equal(lineTypeIn(sketch, link), 'fold');
		editBodice(() => sketch.setLineType(seam.id, 'stitch'));
		assert.equal(lineTypeIn(sketch, link), 'stitch');
		assert.equal(linkIn(sketch, link).ownLineType, undefined);
	});

	it("follows a circle's line type too", () => {
		const { sketch, ghost, round, editBodice } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, round.id)!;
		editBodice(() => sketch.setLineType(round.id, 'centerline'));
		assert.equal(sketch.circles.get(linkIn(sketch, link).targetId)?.lineType, 'centerline');
	});

	it('projected in construction mode, it is construction and does not follow', () => {
		const { sketch, ghost, seam, editBodice } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id, true)!;
		assert.equal(link.ownLineType, true);
		editBodice(() => sketch.setLineType(seam.id, 'fold'));
		assert.equal(lineTypeIn(sketch, link), 'construction');
	});

	it('changed in the piece, it keeps its own line type until set to follow the source again', () => {
		const { sketch, ghost, seam, editBodice } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.id)!;
		sketch.setLineType(link.targetId, 'hidden');
		editBodice(() => sketch.setLineType(seam.id, 'fold'));
		assert.equal(lineTypeIn(sketch, link), 'hidden');
		assert.equal(linkIn(sketch, link).ownLineType, true);
		// The inspector's "Line type follows the source" checkbox.
		const panel = linkIn(sketch, link).sidebarPanel as unknown as {
			options: { checkboxes: { isChecked(): boolean; onChange(checked: boolean, context: unknown): void }[] };
		};
		const follows = panel.options.checkboxes[0];
		assert.equal(follows.isChecked(), false);
		follows.onChange(true, { sketch });
		refreshProjections(sketch);
		assert.equal(lineTypeIn(sketch, link), 'fold');
		assert.equal(follows.isChecked(), true);
		assert.equal(sketch.undo(), true, 'the checkbox is an undo step');
		assert.equal(linkIn(sketch, link).ownLineType, true);
	});

	it('has no line type to follow for a point', () => {
		const { sketch, ghost, seam } = bodiceAndFront();
		const link = projectFromGhost(sketch, ghost.id, seam.p2Id)!;
		assert.equal(link.lineType, undefined);
		const panel = link.sidebarPanel as unknown as { options: { checkboxes: { isVisible(): boolean }[] } };
		assert.equal(panel.options.checkboxes[0].isVisible(), false);
	});
});
