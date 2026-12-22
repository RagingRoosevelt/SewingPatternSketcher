import type { PickableType } from '../canvas/hitTesting';
import type { SketchDocument } from '../model/sketch';
import { SYMBOL_LABELS, symbolOf } from '../model/symbols';

const TYPE_NAMES: Record<PickableType, string> = {
	point: 'Point',
	line: 'Line',
	circle: 'Circle',
	arc: 'Arc',
	ellipse: 'Ellipse',
	elliptical_arc: 'Elliptical arc',
	spline: 'Spline',
	text: 'Text',
	constraint: 'Constraint',
};

const DART_ROLES: Record<string, string> = {
	e1: 'dart leg end',
	e2: 'dart leg end',
	mid: 'dart center',
	apex: 'dart tip',
	apex2: 'dart tip',
	point: 'dart point',
	point2: 'dart point',
};

/** A name for an element in the "Select" menu, with its part in a symbol when it has one. */
export function elementLabel(sketch: SketchDocument, id: string, type: PickableType): string {
	if (type === 'constraint') return `${sketch.constraints.get(id)?.name ?? TYPE_NAMES.constraint} ${id}`;
	let role = '';
	for (const symbol of sketch.symbols.values()) {
		if (symbol.type !== 'dart') continue;
		const key = Object.entries(symbol.points).find(([, pointId]) => pointId === id)?.[0];
		if (key) role = DART_ROLES[key];
	}
	if (!role) {
		const symbol = symbolOf(sketch, id);
		if (symbol) role = SYMBOL_LABELS[symbol.type].toLowerCase();
	}
	const line = type === 'line' ? sketch.lines.get(id) : undefined;
	const kind = line && line.lineType !== 'solid' ? `, ${line.lineType}` : '';
	return `${TYPE_NAMES[type]} ${id}${role ? ` (${role}${kind})` : kind ? ` (${kind.slice(2)})` : ''}`;
}

let open: HTMLElement | null = null;

export function closeSelectMenu(): void {
	open?.remove();
	open = null;
}

/** Opens the "Select" menu at the pointer; picking an entry calls onPick. */
export function showSelectMenu(
	items: Array<{ id: string; type: PickableType; label: string }>,
	clientX: number,
	clientY: number,
	onPick: (item: { id: string; type: PickableType }) => void
): void {
	closeSelectMenu();
	const menu = document.createElement('div');
	menu.className = 'select-other-menu';
	menu.setAttribute('role', 'menu');
	menu.setAttribute('aria-label', 'Select');
	const title = document.createElement('div');
	title.className = 'select-other-title';
	title.textContent = 'Select';
	menu.append(title);
	for (const item of items) {
		const b = document.createElement('button');
		b.type = 'button';
		b.setAttribute('role', 'menuitem');
		b.textContent = item.label;
		b.addEventListener('click', () => {
			closeSelectMenu();
			onPick(item);
		});
		menu.append(b);
	}
	menu.addEventListener('keydown', e => {
		const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'));
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'Escape') closeSelectMenu();
		else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			buttons[(at + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
		} else return;
		e.preventDefault();
		e.stopPropagation();
	});
	document.body.append(menu);
	const { width, height } = menu.getBoundingClientRect();
	menu.style.left = `${Math.min(clientX, window.innerWidth - width - 4)}px`;
	menu.style.top = `${Math.min(clientY, window.innerHeight - height - 4)}px`;
	open = menu;
	menu.querySelector<HTMLButtonElement>('button')?.focus();
	const away = (e: Event) => {
		if (open !== menu) return document.removeEventListener('pointerdown', away, true);
		if (!menu.contains(e.target as Node)) {
			closeSelectMenu();
			document.removeEventListener('pointerdown', away, true);
		}
	};
	document.addEventListener('pointerdown', away, true);
}
