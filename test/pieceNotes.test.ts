import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { SketchDocument } from '../src/model/sketch';
import { readPieces } from '../src/model/pieces';
import { addPiece, importPieces, setPieceNotes, switchPiece } from '../src/model/pieceOperations';
import { parseMarkdownBlocks } from '../src/model/markdown';
import { renderNoteMarkdown } from '../src/ui/markdown';

// The panel's icons are imported as raw SVG.
register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { bindPiecesPanel, renderPiecesPanel } = await import('../src/ui/panels/piecesPanel');

const view = { panX: 0, panY: 0, zoom: 1 };
const notesOf = (sketch: SketchDocument, id = sketch.activePieceId) => sketch.pieces.find(p => p.id === id)?.notes;

describe('piece notes (PCE-14)', () => {
	it('reads notes from a file as typed, and drops blank or non-text ones', () => {
		const { pieces } = readPieces(
			[
				{ id: 'a', name: 'Front', notes: '# Front\nCut 2 on the fold\n' },
				{ id: 'b', name: 'Back', notes: '  \n ' },
				{ id: 'c', name: 'Sleeve', notes: 42 },
				{ id: 'd', name: 'Facing' },
			],
			'a'
		);
		assert.deepEqual(
			pieces.map(p => p.notes),
			['# Front\nCut 2 on the fold\n', undefined, undefined, undefined]
		);
		assert.ok(pieces.slice(1).every(p => !('notes' in p)));
	});

	it('sets and clears notes outside undo history, telling the app so they reach the recovery copy', () => {
		const sketch = new SketchDocument();
		let changes = 0;
		sketch.onChange(() => changes++);

		setPieceNotes(sketch, sketch.activePieceId, 'Cut 2\n');
		assert.equal(notesOf(sketch), 'Cut 2\n', 'kept as typed');
		assert.equal(changes, 1);
		assert.equal(sketch.canUndo(), false, 'like a rename, not an undo step');

		setPieceNotes(sketch, sketch.activePieceId, 'Cut 2\n');
		assert.equal(changes, 1, 'no change, no notice');

		setPieceNotes(sketch, sketch.activePieceId, ' \n');
		assert.equal(notesOf(sketch), undefined);
		assert.ok(!('notes' in sketch.pieces[0]));
		assert.equal(changes, 2);

		setPieceNotes(sketch, 'missing', 'Nothing');
		assert.equal(changes, 2);
	});

	it('saves each piece’s notes in the file and reopens them', () => {
		const sketch = new SketchDocument();
		setPieceNotes(sketch, 'piece_1', '**Front**: cut 1 on the fold');
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		setPieceNotes(sketch, back.id, 'Cut 2\n- interfacing');

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.equal(notesOf(reopened, 'piece_1'), '**Front**: cut 1 on the fold');
		assert.equal(notesOf(reopened, back.id), 'Cut 2\n- interfacing');
		// The notes are file data only, never drawn.
		assert.doesNotMatch(sketch.exportSVG().split('</metadata>')[1], /interfacing/);
	});

	it('keeps the notes of a duplicated or imported piece', () => {
		const sketch = new SketchDocument();
		setPieceNotes(sketch, 'piece_1', 'Cut 2');
		assert.equal(addPiece(sketch, 'Piece 1 copy', 'piece_1').notes, 'Cut 2');
		assert.equal(addPiece(sketch, 'Empty').notes, undefined);

		const other = new SketchDocument();
		const { added } = importPieces(other, sketch, ['piece_1']);
		assert.equal(added[0].notes, 'Cut 2');
	});
});

describe('note Markdown (PCE-14)', () => {
	it('keeps newlines only when asked', () => {
		assert.deepEqual(parseMarkdownBlocks('Cut 2\non the fold'), [{ kind: 'p', text: 'Cut 2 on the fold' }]);
		assert.deepEqual(parseMarkdownBlocks('Cut 2\non the fold\n- lining\n  in silk', { keepNewlines: true }), [
			{ kind: 'p', text: 'Cut 2\non the fold' },
			{ kind: 'ul', items: [{ text: 'lining\nin silk', subs: [] }] },
		]);
	});

	it('previews headings, lists, bold, italic and line breaks as print draws them, escaped', () => {
		assert.equal(
			renderNoteMarkdown('# Front\nCut **2**\non the *fold*\n- _lining_\n  - `code` and [a link](https://x.y)'),
			'<h2>Front</h2>\n<p>Cut <strong>2</strong><br>on the <em>fold</em></p>\n<ul><li><em>lining</em><ul><li>code and a link</li></ul></li></ul>'
		);
		assert.equal(
			renderNoteMarkdown('<img src=x onerror="alert(1)">'),
			'<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>'
		);
		assert.equal(renderNoteMarkdown(''), '');
	});
});

/** A stand-in for the panel's DOM: its listeners, the notes preview and a target to fire events at. */
function mockPanel() {
	const listeners = new Map<string, Array<(e: unknown) => void>>();
	const preview = { innerHTML: '', hidden: true };
	const panel = {
		addEventListener: (type: string, fn: (e: unknown) => void) =>
			listeners.set(type, [...(listeners.get(type) ?? []), fn]),
		querySelector: (selector: string) => (selector === '[data-piece-notes-preview]' ? preview : null),
		querySelectorAll: () => [],
	};
	const container = { querySelector: (selector: string) => (selector === '#pieces-panel' ? panel : null) };
	const fire = (type: string, target: object) => {
		let stopped = false;
		for (const fn of listeners.get(type) ?? []) fn({ target, stopPropagation: () => (stopped = true) });
		return stopped;
	};
	return { container: container as unknown as HTMLElement, preview, fire };
}

/** The notes text box, matching what the markup gives it. */
const notesBox = (value: string) => ({
	value,
	dataset: {},
	classList: { contains: () => false },
	getAttribute: () => null,
	blur() {},
	matches: (selector: string) => selector.split(',').some(s => ['textarea', '[data-piece-notes]'].includes(s.trim())),
});

const actions = { switchTo() {}, add() {}, remove() {}, arrange() {} };

describe('piece notes in the sidebar (PCE-14)', () => {
	it('shows the edited piece’s notes in a text box, escaped, with a preview once there are any', () => {
		const sketch = new SketchDocument();
		const empty = renderPiecesPanel(sketch);
		assert.match(empty, /<section class="piece-settings"[^>]*>.*<textarea[^>]* data-piece-notes /s);
		assert.match(empty, /data-piece-notes-preview aria-label="Notes preview" hidden><\/div>/);

		setPieceNotes(sketch, 'piece_1', '# Cut 2 </textarea><b>');
		const html = renderPiecesPanel(sketch);
		assert.match(html, />\n# Cut 2 &lt;\/textarea&gt;&lt;b&gt;<\/textarea>/);
		assert.match(html, /aria-label="Notes preview"><h2>Cut 2 &lt;\/textarea&gt;&lt;b&gt;<\/h2><\/div>/);
		assert.doesNotMatch(html, /<b>/);
	});

	it('only the edited piece has a notes box', () => {
		const sketch = new SketchDocument();
		setPieceNotes(sketch, 'piece_1', 'Front notes');
		const back = addPiece(sketch, 'Back');
		switchPiece(sketch, back.id, view);
		const html = renderPiecesPanel(sketch);
		assert.equal(html.match(/data-piece-notes /g)?.length, 1);
		assert.doesNotMatch(html, /Front notes/);
	});

	it('saves the notes as they are typed and updates the preview', () => {
		const sketch = new SketchDocument();
		const { container, preview, fire } = mockPanel();
		bindPiecesPanel(container, sketch, actions);

		fire('input', notesBox('Cut **2**'));
		assert.equal(notesOf(sketch), 'Cut **2**');
		assert.equal(preview.innerHTML, '<p>Cut <strong>2</strong></p>');
		assert.equal(preview.hidden, false);

		fire('input', notesBox(''));
		assert.equal(notesOf(sketch), undefined);
		assert.equal(preview.hidden, true);

		// Leaving the box keeps what it holds too.
		fire('change', notesBox('On the fold'));
		assert.equal(notesOf(sketch), 'On the fold');
	});

	it('keeps typing in the notes box from reaching the canvas shortcuts', () => {
		const sketch = new SketchDocument();
		const { container, fire } = mockPanel();
		bindPiecesPanel(container, sketch, actions);
		assert.equal(fire('keydown', notesBox('')), true);
		assert.equal(fire('keydown', { matches: () => false }), false);
	});
});
