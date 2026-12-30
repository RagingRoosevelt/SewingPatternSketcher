/**
 * The small Markdown subset the Help pages and the printed pattern info use (PRJ-7): # headings,
 * "- " bullets with one indented level of sub-bullets, and paragraphs. Inline marks stay in the
 * text: Help renders them as HTML, the print as runs (markdownRuns).
 * shortcut: a hand-rolled subset, not CommonMark; switch to a library if either needs more.
 */
export type MarkdownItem = { text: string; subs: string[] };
export type MarkdownBlock =
	| { kind: 'h'; level: number; text: string }
	| { kind: 'p'; text: string }
	| { kind: 'ul'; items: MarkdownItem[] };

/** keepNewlines: a line that carries on a paragraph or item keeps its line break ("\n"), as notes do (PCE-14). */
export function parseMarkdownBlocks(md: string, { keepNewlines = false } = {}): MarkdownBlock[] {
	const blocks: MarkdownBlock[] = [];
	const join = keepNewlines ? '\n' : ' ';
	// What a wrapped (indented) line continues.
	let open: { append: (s: string) => void } | null = null;
	for (const line of md.split('\n')) {
		const heading = /^(#{1,4}) (.+)/.exec(line);
		const bullet = /^( *)- (.+)/.exec(line);
		const last = blocks.at(-1);
		if (heading) {
			blocks.push({ kind: 'h', level: heading[1].length, text: heading[2] });
			open = null;
		} else if (bullet) {
			const list = last?.kind === 'ul' ? last : null;
			if (bullet[1].length >= 2 && list?.items.length) {
				const parent = list.items.at(-1)!;
				parent.subs.push(bullet[2]);
				const i = parent.subs.length - 1;
				open = { append: s => (parent.subs[i] += `${join}${s}`) };
			} else {
				const item: MarkdownItem = { text: bullet[2], subs: [] };
				if (list) list.items.push(item);
				else blocks.push({ kind: 'ul', items: [item] });
				open = { append: s => (item.text += `${join}${s}`) };
			}
		} else if (!line.trim()) {
			open = null;
		} else if (open && /^\s/.test(line)) {
			open.append(line.trim());
		} else if (last?.kind === 'p' && open) {
			open.append(line.trim());
		} else {
			const p: MarkdownBlock = { kind: 'p', text: line.trim() };
			blocks.push(p);
			open = { append: s => (p.text += `${join}${s}`) };
		}
	}
	return blocks;
}

export interface MarkdownRun {
	text: string;
	bold: boolean;
	italic: boolean;
}

/** A line's inline runs for print: **bold**, *italic* or _italic_; `code` and [links](…) as their text. */
export function markdownRuns(text: string): MarkdownRun[] {
	const plain = text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').replace(/`([^`]+)`/g, '$1');
	const runs: MarkdownRun[] = [];
	for (const part of plain.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/)) {
		if (!part) continue;
		if (/^\*\*[^*]+\*\*$/.test(part)) runs.push({ text: part.slice(2, -2), bold: true, italic: false });
		else if (/^(\*[^*]+\*|_[^_]+_)$/.test(part)) runs.push({ text: part.slice(1, -1), bold: false, italic: true });
		else runs.push({ text: part, bold: false, italic: false });
	}
	return runs;
}
