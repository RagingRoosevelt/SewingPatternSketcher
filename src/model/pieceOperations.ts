import type { SketchArtwork } from './io/svgIO';
import type { SizeStyle } from './print/infoBox';
import { SketchDocument } from './sketch';
import {
	applySketchParameters,
	recomputeParametersAndConstraints,
	setActiveSize,
	type ParameterDefinition,
} from './parameterOperations';
import type { SketchSnapshot } from './history';
import { entitySizes, lineStyleName, sizeDash } from './sizes';
import {
	layoutElementId,
	layoutGroups,
	newPieceId,
	pieceSnapshot,
	placementMatrix,
	type PieceGhost,
	type PieceRecord,
	type SizeGroup,
	type PieceView,
	type Placement,
} from './pieces';

/**
 * Runs fn on a scratch sketch holding an inactive piece, solved with the shared parameters.
 * The active piece is the sketch itself.
 */
export function withPieceSketch<T>(
	sketch: SketchDocument,
	id: string,
	fn: (piece: SketchDocument) => T
): T | undefined {
	if (id === sketch.activePieceId) return fn(sketch);
	const snapshot = pieceSnapshot(sketch, id);
	if (!snapshot) return undefined;
	const scratch = new SketchDocument();
	// A new sketch resets the global display settings; keep the project's.
	scratch.setDisplaySettings(sketch.displaySettings);
	scratch.setSizeSettings(sketch.sizeSettings);
	scratch.setViewSettings(sketch.viewSettings);
	scratch.restoreSnapshot(snapshot);
	recomputeParametersAndConstraints(scratch);
	return fn(scratch);
}

const escapeAttr = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Space between pieces in the SVG export, mm. */
const PIECE_GAP = 20;

/**
 * The visible SVG of every piece, each in its own group (PCE-2), lined up left to right in list
 * order with their tops level (PCE-3), and the sheet's bounds. Placed afresh on every export, so
 * pieces never overlap however they grow. A file with one piece keeps the single-sketch layout.
 */
export function composePieceArtwork(
	sketch: SketchDocument,
	active: SketchArtwork,
	build: (piece: PieceRecord, pieceSketch: SketchDocument) => SketchArtwork,
	scale: number
): { bounds: [number, number, number, number]; body: string } {
	if (sketch.pieces.length <= 1) {
		return { bounds: active.bounds, body: [...active.images, ...active.groups].join('\n  ') };
	}
	const n = (v: number) => Number(v.toFixed(6));
	let x = 0;
	let height = 0;
	const parts: string[] = [];
	for (const piece of sketch.pieces) {
		const art = piece.id === sketch.activePieceId ? active : withPieceSketch(sketch, piece.id, s => build(piece, s));
		if (!art) continue;
		const [bx, by, bw, bh] = art.bounds;
		// Group ids repeat in every piece, so they take the piece id as a prefix.
		const inner = [...art.images, ...art.groups].map(g => g.replace(/<g id="/g, `<g id="${piece.id}-`)).join('\n    ');
		parts.push(
			`<g id="${piece.id}" data-piece-name="${escapeAttr(piece.name)}" transform="translate(${n((x - bx) * scale)} ${n(-by * scale)})">\n    ${inner}\n  </g>`
		);
		x += bw + PIECE_GAP;
		height = Math.max(height, bh);
	}
	return { bounds: [0, 0, Math.max(0, x - PIECE_GAP), height], body: parts.join('\n  ') };
}

/**
 * The visible SVG of every layout element (PCE-11) placed as a print layout places it (FIL-4): each
 * piece's size groups in their own group, moved and turned by their matrix (mm, from the piece's
 * frame to the sheet). Elements the layout has no place for are left out.
 */
export function composeArrangedArtwork(
	sketch: SketchDocument,
	/** The sizes drawn; a group with none of them is left out. */
	sizeIds: readonly string[],
	build: (
		pieceSketch: SketchDocument,
		sizeIds: readonly string[],
		offsets: SizeGroup['offsets'],
		withDimensions: boolean
	) => SketchArtwork,
	matrices: Readonly<Record<string, readonly number[]>>,
	scale: number
): string {
	const n = (v: number) => Number(v.toFixed(6));
	const all = sketch.sizeSettings.sizes;
	const parts: string[] = [];
	for (const piece of sketch.pieces) {
		const groups = layoutGroups(
			piece,
			all.map(size => size.id)
		);
		// The active piece's dimensions are its active size's: they go with the group drawing it.
		const dimensioned =
			piece.id === sketch.activePieceId
				? (groups.find(g => g.sizeIds.includes(sketch.sizeSettings.active)) ?? groups[0])
				: undefined;
		for (const group of groups) {
			const id = layoutElementId(piece, groups, group);
			const m = matrices[id];
			const drawn = all.length ? group.sizeIds.filter(size => sizeIds.includes(size)) : [];
			if (!m || (all.length && !drawn.length)) continue;
			const art = withPieceSketch(sketch, piece.id, s => build(s, drawn, group.offsets, group === dimensioned));
			if (!art) continue;
			// `~` joins a piece and its group in layout ids; it is no XML name character.
			const domId = id.replace(/~/g, '-');
			const inner = [...art.images, ...art.groups].map(g => g.replace(/<g id="/g, `<g id="${domId}-`)).join('\n    ');
			const name =
				groups.length > 1
					? `${piece.name} (${group.sizeIds.map(size => all.find(s => s.id === size)?.name).join(', ')})`
					: piece.name;
			const matrix = [m[0], m[1], m[2], m[3], m[4] * scale, m[5] * scale].map(n).join(' ');
			parts.push(
				`<g id="${domId}" data-piece-name="${escapeAttr(name)}" transform="matrix(${matrix})">\n    ${inner}\n  </g>`
			);
		}
	}
	return parts.join('\n  ');
}

/**
 * A piece's artwork graded across sizes (SIZ-6, SIZ-9): the sketch is solved once per size with that
 * size's parameter values, and each size's elements go in their own group. With no sizes, or none
 * chosen, it is the plain artwork.
 */
export function gradedArtwork(
	pieceSketch: SketchDocument,
	sizeIds: readonly string[],
	/** primary: the active size, or the first when the active one is not drawn; it carries the dimensions. */
	build: (sizeSketch: SketchDocument, hiddenIds: ReadonlySet<string>, primary: boolean) => SketchArtwork,
	/** Each size's shift from its nested place, mm (PCE-11). */
	offsets: SizeGroup['offsets'] = {},
	/** The artwork's units per mm, as build draws it; bounds stay in mm. */
	scale = 1
): SketchArtwork {
	const settings = pieceSketch.sizeSettings;
	const sizes = settings.sizes.filter(size => sizeIds.includes(size.id));
	if (!sizes.length) return build(pieceSketch, new Set(), true);
	const snapshot = pieceSketch.takeSnapshot();
	const primaryId = sizes.some(size => size.id === settings.active) ? settings.active : sizes[0].id;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	// The sizes' layout bounds (PRJ-5), when any size draws more than it is placed by.
	const layout = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, extra: false };
	let images: string[] = [];
	const groups: string[] = [];
	sizes.forEach(size => {
		const scratch = new SketchDocument();
		scratch.setDisplaySettings(pieceSketch.displaySettings);
		scratch.setSizeSettings(settings);
		scratch.restoreSnapshot(snapshot);
		setActiveSize(scratch, size.id);
		const hidden = new Set<string>();
		for (const map of [
			scratch.points,
			scratch.lines,
			scratch.circles,
			scratch.arcs,
			scratch.ellipses,
			scratch.ellipticalArcs,
			scratch.splines,
			scratch.texts,
			scratch.images,
		] as Array<Map<string, { id: string; sizes?: string[] }>>) {
			for (const entity of map.values()) {
				const on = entitySizes(entity, settings);
				if (on && !on.includes(size.id)) hidden.add(entity.id);
			}
		}
		const art = build(scratch, hidden, size.id === primaryId);
		// shortcut: reference images come from the primary size only; draw each size's if images get sizes in print.
		if (size.id === primaryId) images = art.images;
		const [x, y, w, h] = art.bounds;
		const shift = offsets[size.id] ?? { x: 0, y: 0 };
		minX = Math.min(minX, x + shift.x);
		minY = Math.min(minY, y + shift.y);
		maxX = Math.max(maxX, x + w + shift.x);
		maxY = Math.max(maxY, y + h + shift.y);
		const [lx, ly, lw, lh] = art.layoutBounds ?? art.bounds;
		layout.extra ||= !!art.layoutBounds;
		layout.minX = Math.min(layout.minX, lx + shift.x);
		layout.minY = Math.min(layout.minY, ly + shift.y);
		layout.maxX = Math.max(layout.maxX, lx + lw + shift.x);
		layout.maxY = Math.max(layout.maxY, ly + lh + shift.y);
		const dash = sizeDash(settings.sizes, size);
		const inner = art.groups.map(g => g.replace(/<g id="/g, `<g id="${size.id}-`)).join('\n    ');
		const moved = shift.x || shift.y ? ` transform="translate(${shift.x * scale} ${shift.y * scale})"` : '';
		groups.push(
			`<g id="size-${size.id}"${moved} data-size-name="${escapeAttr(size.name)}" data-print-color="${size.color}"${dash.length ? ` data-print-dash="${dash.join(' ')}"` : ''}>\n    ${inner}\n  </g>`
		);
	});
	return {
		bounds: [minX, minY, maxX - minX, maxY - minY],
		...(layout.extra
			? {
					layoutBounds: [layout.minX, layout.minY, layout.maxX - layout.minX, layout.maxY - layout.minY] as [
						number,
						number,
						number,
						number,
					],
				}
			: {}),
		images,
		groups,
	};
}

/** Each printed size's name, color and line style (SIZ-5), for the pattern info box (PRJ-7). */
export function sizeStyles(pieceSketch: SketchDocument, sizeIds: readonly string[]): SizeStyle[] {
	const all = pieceSketch.sizeSettings.sizes;
	return all
		.filter(size => sizeIds.includes(size.id))
		.map(size => ({ name: size.name, color: size.color, dash: [...sizeDash(all, size)] }));
}

/** The legend naming each printed size and its line style (SIZ-5). */
export function sizeLegend(pieceSketch: SketchDocument, sizeIds: readonly string[]): string {
	const all = pieceSketch.sizeSettings.sizes;
	const sizes = all.filter(size => sizeIds.includes(size.id));
	return sizes.length > 1
		? `Sizes: ${sizes.map(size => `${size.name} ${lineStyleName(sizeDash(all, size))}`).join(', ')}`
		: '';
}

/** The active piece's ghosts (PCE-10), in its frame: millimeters, y down. Display only. */
export function pieceGhostMarkup(
	sketch: SketchDocument,
	build: (pieceSketch: SketchDocument) => SketchArtwork
): string {
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	const parts: string[] = [];
	for (const ghost of active?.ghosts ?? []) {
		if (ghost.pieceId === sketch.activePieceId || ghost.hidden) continue;
		const art = withPieceSketch(sketch, ghost.pieceId, build);
		if (!art) continue;
		parts.push(
			`<g data-ghost-id="${escapeAttr(ghost.id)}" transform="${placementMatrix(ghost.placement)}">${[...art.images, ...art.groups].join('')}</g>`
		);
	}
	return parts.join('');
}

/** Adds a ghost of another piece to the active one, beside the active piece's geometry. */
export function addGhost(sketch: SketchDocument, pieceId: string): PieceGhost | undefined {
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	if (!active || pieceId === active.id || !sketch.pieces.some(p => p.id === pieceId)) return undefined;
	const here = sketch.getBoundingBox();
	const ghosts = (active.ghosts ??= []);
	let n = ghosts.length + 1;
	while (ghosts.some(g => g.id === `ghost_${n}`)) n++;
	const ghost: PieceGhost = {
		id: `ghost_${n}`,
		pieceId,
		placement: { x: here ? here.max.x + 50 : 0, y: 0, rotation: 0 },
	};
	ghosts.push(ghost);
	sketch.notify();
	return ghost;
}

export function setGhostPlacement(sketch: SketchDocument, ghostId: string, placement: Placement): void {
	const ghost = sketch.pieces.find(p => p.id === sketch.activePieceId)?.ghosts?.find(g => g.id === ghostId);
	if (!ghost) return;
	ghost.placement = { ...placement };
	sketch.notify();
}

/** Hides a ghost without removing it, or shows it again (PCE-10). */
export function setGhostHidden(sketch: SketchDocument, ghostId: string, hidden: boolean): void {
	const ghost = sketch.pieces.find(p => p.id === sketch.activePieceId)?.ghosts?.find(g => g.id === ghostId);
	if (!ghost || !!ghost.hidden === hidden) return;
	if (hidden) ghost.hidden = true;
	else delete ghost.hidden;
	sketch.notify();
}

export function removeGhost(sketch: SketchDocument, ghostId: string): void {
	const active = sketch.pieces.find(p => p.id === sketch.activePieceId);
	if (!active?.ghosts) return;
	active.ghosts = active.ghosts.filter(g => g.id !== ghostId);
	if (!active.ghosts.length) delete active.ghosts;
	sketch.notify();
}

/** Stores the active piece and makes another one active, keeping parameters shared (PCE-5, PCE-6). */
export function switchPiece(sketch: SketchDocument, id: string, currentView: PieceView): PieceView | undefined {
	const target = sketch.pieces.find(p => p.id === id);
	const current = sketch.pieces.find(p => p.id === sketch.activePieceId);
	if (!target || !current || id === sketch.activePieceId) return undefined;
	const snapshot = pieceSnapshot(sketch, id)!;
	current.snapshot = { ...sketch.takeSnapshot(), parameters: undefined };
	current.view = currentView;
	delete target.snapshot;
	sketch.activePieceId = id;
	sketch.restoreSnapshot(snapshot);
	sketch.clearSelection();
	recomputeParametersAndConstraints(sketch);
	sketch.clearHistory();
	sketch.notify();
	return target.view;
}

function emptySnapshot(sketch: SketchDocument) {
	const scratch = new SketchDocument();
	scratch.setDisplaySettings(sketch.displaySettings);
	return { ...scratch.takeSnapshot(), parameters: undefined };
}

/** Adds an empty piece, or a copy of one (PCE-5): its drawing and its notes (PCE-14). */
export function addPiece(sketch: SketchDocument, name: string, copyOf?: string): PieceRecord {
	const source = copyOf ? pieceSnapshot(sketch, copyOf) : undefined;
	const notes = copyOf ? sketch.pieces.find(p => p.id === copyOf)?.notes : undefined;
	const id = newPieceId(sketch.pieces);
	const piece: PieceRecord = {
		id,
		name,
		placement: { x: 0, y: 0, rotation: 0 },
		snapshot: source ? { ...structuredClone(source), parameters: undefined } : emptySnapshot(sketch),
		...(notes && { notes }),
	};
	sketch.pieces.push(piece);
	sketch.notify();
	return piece;
}

/** What an import kept or changed, for telling the user (PCE-9). */
export interface PieceImportResult {
	added: PieceRecord[];
	/** Parameters both files define differently: the project's definition is kept. */
	keptParameters: string[];
	/** Sizes the other file has and this project does not: their elements are put on all sizes. */
	droppedSizes: string[];
}

/**
 * Adds pieces of another project (PCE-9). Its parameters not in this project are added; one both
 * define keeps this project's definition. Sizes are matched by name.
 * shortcut: differing parameters and size ranges are resolved by these fixed rules; offer choices
 * when PCE-9's open question is decided.
 */
export function importPieces(
	sketch: SketchDocument,
	source: SketchDocument,
	pieceIds: readonly string[]
): PieceImportResult {
	const sizeIdByName = new Map(sketch.sizeSettings.sizes.map(size => [size.name, size.id]));
	const sizeMap = new Map<string, string>();
	const droppedSizes: string[] = [];
	for (const size of source.sizeSettings.sizes) {
		const id = sizeIdByName.get(size.name);
		if (id) sizeMap.set(size.id, id);
		else droppedSizes.push(size.name);
	}
	const remapSizes = (ids: readonly string[]) => ids.flatMap(id => (sizeMap.has(id) ? [sizeMap.get(id)!] : []));

	const existing = sketch.getAllParameters();
	const names = new Set(existing.map(p => p.name));
	const keptParameters: string[] = [];
	const added: ParameterDefinition[] = [];
	for (const p of source.getAllParameters()) {
		if (names.has(p.name)) {
			const mine = existing.find(x => x.name === p.name)!;
			if (mine.expression !== p.expression) keptParameters.push(p.name);
			continue;
		}
		const sizeExpressions = p.sizeExpressions
			? Object.fromEntries(
					Object.entries(p.sizeExpressions).flatMap(([id, e]) => (sizeMap.has(id) ? [[sizeMap.get(id)!, e]] : []))
				)
			: undefined;
		added.push({
			name: p.name,
			expression: p.expression,
			...(p.comment && { comment: p.comment }),
			...(sizeExpressions && Object.keys(sizeExpressions).length && { sizeExpressions }),
		});
	}
	if (added.length) {
		const result = applySketchParameters(sketch, [...existing.map(({ value: _value, ...d }) => d), ...added]);
		if (!result.success) throw new Error(result.error ?? 'Could not add the parameters of the imported pieces');
	}

	const pieces: PieceRecord[] = [];
	for (const id of pieceIds) {
		const from = source.pieces.find(p => p.id === id);
		const snapshot = from && pieceSnapshot(source, id);
		if (!from || !snapshot) continue;
		const copy = structuredClone({ ...snapshot, parameters: undefined }) as SketchSnapshot;
		// Size memberships follow the sizes matched by name; none left means all sizes (SIZ-2).
		for (const list of Object.values(copy)) {
			if (!Array.isArray(list)) continue;
			for (const item of list as Array<{ sizes?: string[] }>) {
				if (!item || typeof item !== 'object' || !Array.isArray(item.sizes)) continue;
				const sizes = remapSizes(item.sizes);
				if (sizes.length) item.sizes = sizes;
				else delete item.sizes;
			}
		}
		const taken = new Set(sketch.pieces.map(p => p.name));
		let name = from.name;
		for (let n = 2; taken.has(name); n++) name = `${from.name} (${n})`;
		const piece = addPiece(sketch, name);
		piece.snapshot = copy;
		if (from.view) piece.view = { ...from.view };
		if (from.notes) piece.notes = from.notes;
		pieces.push(piece);
	}
	for (const [type, graphic] of Object.entries(source.customSymbols)) {
		const key = type as keyof SketchDocument['customSymbols'];
		if (graphic && !sketch.customSymbols[key]) sketch.customSymbols = { ...sketch.customSymbols, [key]: graphic };
	}
	sketch.notify();
	return { added: pieces, keptParameters, droppedSizes };
}

export function deletePiece(sketch: SketchDocument, id: string, currentView: PieceView): PieceView | undefined {
	if (sketch.pieces.length <= 1) return undefined;
	let view: PieceView | undefined;
	if (id === sketch.activePieceId) {
		const next = sketch.pieces.find(p => p.id !== id)!;
		view = switchPiece(sketch, next.id, currentView);
	}
	sketch.pieces = sketch.pieces.filter(p => p.id !== id);
	// Ghosts of the deleted piece go with it.
	for (const piece of sketch.pieces) {
		if (!piece.ghosts) continue;
		piece.ghosts = piece.ghosts.filter(g => g.pieceId !== id);
		if (!piece.ghosts.length) delete piece.ghosts;
	}
	sketch.notify();
	return view;
}

export function renamePiece(sketch: SketchDocument, id: string, name: string): void {
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece || !name.trim()) return;
	piece.name = name.trim();
	sketch.notify();
}

/**
 * Sets a piece's notes (PCE-14), kept as typed; blank removes them. Like the name, they are outside
 * undo history (the text box has its own undo) and saved with the file and its recovery copy.
 */
export function setPieceNotes(sketch: SketchDocument, id: string, notes: string): void {
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece || (piece.notes ?? '') === (notes.trim() ? notes : '')) return;
	if (notes.trim()) piece.notes = notes;
	else delete piece.notes;
	sketch.notify();
}

/** Puts a piece in the given views, or in every view when empty (VIEW-2). */
export function setPieceViews(sketch: SketchDocument, id: string, views: readonly string[]): void {
	const piece = sketch.pieces.find(p => p.id === id);
	if (!piece) return;
	if (views.length && views.length < sketch.viewSettings.views.length) piece.views = [...views];
	else delete piece.views;
	sketch.notify();
}

export function movePieceInList(sketch: SketchDocument, id: string, by: number): void {
	const i = sketch.pieces.findIndex(p => p.id === id);
	const j = i + by;
	if (i < 0 || j < 0 || j >= sketch.pieces.length) return;
	[sketch.pieces[i], sketch.pieces[j]] = [sketch.pieces[j], sketch.pieces[i]];
	sketch.notify();
}

/** The project's size ids, in order. */
const allSizeIds = (sketch: SketchDocument) => sketch.sizeSettings.sizes.map(size => size.id);

/**
 * Prints all of a piece's sizes as one element, nested; each size as its own; or in groups the user
 * makes, starting from one group of all sizes (PCE-11).
 */
export function setSizeGrouping(
	sketch: SketchDocument,
	pieceId: string,
	mode: 'together' | 'separate' | 'custom'
): void {
	const piece = sketch.pieces.find(p => p.id === pieceId);
	if (!piece) return;
	if (mode === 'together') delete piece.sizeGroups;
	else if (mode === 'separate') piece.sizeGroups = allSizeIds(sketch).map(id => ({ id: `group_${id}`, sizeIds: [id] }));
	else piece.sizeGroups = [{ id: 'all', sizeIds: allSizeIds(sketch) }];
	sketch.notify();
}

/** Moves a size to the piece's group at `index`; an index past the last starts a new group. */
export function moveSizeToGroup(sketch: SketchDocument, pieceId: string, sizeId: string, index: number): void {
	const piece = sketch.pieces.find(p => p.id === pieceId);
	if (!piece) return;
	const groups: SizeGroup[] = layoutGroups(piece, allSizeIds(sketch)).map(g => ({
		...g,
		sizeIds: g.sizeIds.filter(id => id !== sizeId),
		...(g.offsets && { offsets: Object.fromEntries(Object.entries(g.offsets).filter(([id]) => id !== sizeId)) }),
	}));
	if (index >= groups.length) {
		let n = groups.length + 1;
		while (groups.some(g => g.id === `group_${n}`)) n++;
		groups.push({ id: `group_${n}`, sizeIds: [] });
	}
	groups[Math.max(0, index)].sizeIds.push(sizeId);
	piece.sizeGroups = groups.filter(g => g.sizeIds.length);
	sketch.notify();
}

/** Sets a size's shift within its group, mm in the piece's frame. */
export function setSizeOffset(
	sketch: SketchDocument,
	pieceId: string,
	groupId: string,
	sizeId: string,
	offset: { x: number; y: number }
): void {
	const piece = sketch.pieces.find(p => p.id === pieceId);
	if (!piece) return;
	// The implicit all-sizes group becomes a real one once a size in it moves.
	const groups = layoutGroups(piece, allSizeIds(sketch));
	const group = groups.find(g => g.id === groupId);
	if (!group?.sizeIds.includes(sizeId)) return;
	group.offsets = { ...group.offsets, [sizeId]: offset };
	piece.sizeGroups = groups;
	sketch.notify();
}
