import type { PrintArtwork } from '../model/print/pdf';
import { outlineOf, snapOffset, type Outline, type Snap } from '../model/print/sizeSnap';
const SVG_NS = 'http://www.w3.org/2000/svg';
import { escapeHtml } from './panels/inspector/inlineValueControl';

/** One size of a group being arranged: its artwork nested (no offset) and its current offset. */
export interface GroupSize {
	id: string;
	name: string;
	color: string;
	artwork: PrintArtwork;
	offset: { x: number; y: number };
}

export function sizeGroupDialogMarkup(): string {
	return `
		<dialog class="layout-editor" id="size-group-dialog" aria-labelledby="size-group-title">
			<form method="dialog" class="layout-editor-form">
				<header class="layout-editor-header">
					<h2 id="size-group-title">Arrange sizes</h2>
					<span class="print-help" id="size-group-sizes"></span>
					<button type="button" class="btn-header" id="btn-size-group-reset">Nest all</button>
					<button type="button" class="btn-header" id="btn-size-group-fit">Fit</button>
					<button type="submit" class="btn-header primary">Done</button>
				</header>
				<div class="layout-editor-main">
					<svg class="layout-map" id="size-group-map" tabindex="0" role="application" aria-label="Sizes of the group: drag one to move it"></svg>
					<p class="print-help">Drag a size to place it against the others; it snaps vertex to vertex, and its straight edges snap in line with the others'. Scroll to zoom, middle-drag to pan.</p>
				</div>
			</form>
		</dialog>`;
}

/** Pixels within which a dragged size snaps. */
const SNAP_PX = 8;

/** Wires the dialog that arranges a size group's sizes relative to each other (PCE-11). */
export function bindSizeGroupDialog(dialog: HTMLDialogElement): {
	open: (title: string, sizes: GroupSize[], onMove: (sizeId: string, offset: { x: number; y: number }) => void) => void;
} {
	const map = dialog.querySelector<SVGSVGElement>('#size-group-map')!;
	const caption = dialog.querySelector<HTMLElement>('#size-group-sizes')!;
	let sizes: GroupSize[] = [];
	let outlines = new Map<string, Outline>();
	let commit: (sizeId: string, offset: { x: number; y: number }) => void = () => {};
	let view: { x: number; y: number; w: number; h: number } | null = null;
	let drag: { id: string; x: number; y: number; start: { x: number; y: number } } | null = null;
	let pan: { x: number; y: number; start: { x: number; y: number; w: number; h: number }; scale: number } | null = null;
	let guide: Snap['to'];

	const el = (name: string, attrs: Record<string, string | number>, parent: Element) => {
		const node = document.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
		parent.append(node);
		return node;
	};
	const toMap = (e: { clientX: number; clientY: number }) => {
		const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM()!.inverse());
		return { x: p.x, y: p.y };
	};
	const fitBox = () => {
		let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
		for (const s of sizes) {
			const [x, y, w, h] = s.artwork.viewBox;
			x0 = Math.min(x0, x + s.offset.x);
			y0 = Math.min(y0, y + s.offset.y);
			x1 = Math.max(x1, x + w + s.offset.x);
			y1 = Math.max(y1, y + h + s.offset.y);
		}
		const pad = Math.max(x1 - x0, y1 - y0) * 0.05 + 5;
		return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
	};

	const render = () => {
		map.replaceChildren();
		const box = view ?? fitBox();
		map.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
		for (const s of sizes) {
			const g = el(
				'g',
				{
					class: `size-group-size${drag?.id === s.id ? ' is-dragged' : ''}`,
					'data-size': s.id,
					transform: `translate(${s.offset.x} ${s.offset.y})`,
					style: `--size-color: ${s.color}`,
				},
				map
			);
			el('title', {}, g).textContent = s.name;
			for (const d of s.artwork.drawables) {
				if (d.kind !== 'stroke') continue;
				const attrs = d.matrix ? { transform: `matrix(${d.matrix.join(' ')})` } : {};
				// A wide invisible copy makes thin lines easy to grab.
				el('path', { d: d.d, class: 'size-group-hit', ...attrs }, g);
				el('path', { d: d.d, class: 'size-group-line', ...attrs }, g);
			}
		}
		if (guide && 'point' in guide) {
			el('circle', { cx: guide.point[0], cy: guide.point[1], r: 6, class: 'size-group-guide' }, map);
		} else if (guide && 'line' in guide) {
			// The shared line, drawn long so the co-linear edges read as one.
			const { a, b } = guide.line;
			const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
			const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
			const far = Math.max(box.w, box.h) * 2;
			el(
				'line',
				{
					x1: a[0] - ux * far,
					y1: a[1] - uy * far,
					x2: a[0] + ux * far,
					y2: a[1] + uy * far,
					class: 'size-group-guide',
				},
				map
			);
		}
	};

	map.addEventListener('pointerdown', e => {
		if (e.button === 1) {
			e.preventDefault();
			const vb = map.viewBox.baseVal;
			pan = {
				x: e.clientX,
				y: e.clientY,
				start: { x: vb.x, y: vb.y, w: vb.width, h: vb.height },
				scale: map.getScreenCTM()!.a,
			};
			map.setPointerCapture(e.pointerId);
			return;
		}
		const id = (e.target as Element).closest('[data-size]')?.getAttribute('data-size');
		const size = sizes.find(s => s.id === id);
		if (e.button !== 0 || !size) return;
		// The view holds still while dragging, so the snap distance stays the same on screen.
		const vb = map.viewBox.baseVal;
		view = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
		drag = { id: size.id, ...toMap(e), start: { ...size.offset } };
		map.setPointerCapture(e.pointerId);
		render();
	});
	map.addEventListener('pointermove', e => {
		if (pan) {
			view = {
				...pan.start,
				x: pan.start.x - (e.clientX - pan.x) / pan.scale,
				y: pan.start.y - (e.clientY - pan.y) / pan.scale,
			};
			map.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
			return;
		}
		if (!drag) return;
		const size = sizes.find(s => s.id === drag!.id)!;
		const p = toMap(e);
		const free = { x: drag.start.x + p.x - drag.x, y: drag.start.y + p.y - drag.y };
		const others = sizes.filter(s => s.id !== size.id);
		// Other sizes' outlines where they sit now.
		const placed = others.map(s => {
			const o = outlines.get(s.id)!;
			const at = (q: [number, number]): [number, number] => [q[0] + s.offset.x, q[1] + s.offset.y];
			return { points: o.points.map(at), segments: o.segments.map(seg => ({ a: at(seg.a), b: at(seg.b) })) };
		});
		const snap = snapOffset(outlines.get(size.id)!, placed, free, SNAP_PX / map.getScreenCTM()!.a);
		guide = snap.to;
		size.offset = { x: snap.x, y: snap.y };
		render();
	});
	map.addEventListener('pointerup', () => {
		if (pan) {
			pan = null;
			return;
		}
		if (!drag) return;
		const size = sizes.find(s => s.id === drag!.id)!;
		drag = null;
		guide = undefined;
		commit(size.id, size.offset);
		render();
	});
	map.addEventListener(
		'wheel',
		e => {
			e.preventDefault();
			const vb = map.viewBox.baseVal;
			const p = toMap(e);
			const f = Math.exp(Math.sign(e.deltaY) * 0.15);
			view = { x: p.x - (p.x - vb.x) * f, y: p.y - (p.y - vb.y) * f, w: vb.width * f, h: vb.height * f };
			map.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
		},
		{ passive: false }
	);
	dialog.querySelector('#btn-size-group-fit')!.addEventListener('click', () => {
		view = null;
		render();
	});
	dialog.querySelector('#btn-size-group-reset')!.addEventListener('click', () => {
		for (const s of sizes) {
			if (!s.offset.x && !s.offset.y) continue;
			s.offset = { x: 0, y: 0 };
			commit(s.id, s.offset);
		}
		view = null;
		render();
	});
	dialog.addEventListener('keydown', e => e.stopPropagation());

	return {
		open: (title, groupSizes, onMove) => {
			sizes = groupSizes.map(s => ({ ...s, offset: { ...s.offset } }));
			outlines = new Map(sizes.map(s => [s.id, outlineOf(s.artwork)]));
			commit = onMove;
			view = null;
			guide = undefined;
			caption.innerHTML = `${escapeHtml(title)}: ${sizes
				.map(s => `<span class="size-group-key" style="--size-color: ${s.color}">${escapeHtml(s.name)}</span>`)
				.join(' ')}`;
			render();
			dialog.showModal();
		},
	};
}
