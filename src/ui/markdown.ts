import { changelogPages } from '../model/changelog';

/**
 * Renders the small Markdown subset the Help pages use: # headings, "- " bullets with one indented
 * level of sub-bullets, paragraphs, **bold**, `code` and [links](https://…). Text is escaped, so a
 * file can never inject markup.
 * shortcut: a hand-rolled subset, not CommonMark; switch to a library if Help needs more.
 */
export function renderMarkdown(md: string): string {
	const esc = (s: string) =>
		s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	const inline = (s: string) =>
		esc(s)
			.replace(/`([^`]+)`/g, '<code>$1</code>')
			.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
			.replace(
				/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
				'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
			);

	type Item = { text: string; subs: string[] };
	type Block = { kind: 'h'; level: number; text: string } | { kind: 'p'; text: string } | { kind: 'ul'; items: Item[] };
	const blocks: Block[] = [];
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
				open = { append: s => (parent.subs[i] += ` ${s}`) };
			} else {
				const item: Item = { text: bullet[2], subs: [] };
				if (list) list.items.push(item);
				else blocks.push({ kind: 'ul', items: [item] });
				open = { append: s => (item.text += ` ${s}`) };
			}
		} else if (!line.trim()) {
			open = null;
		} else if (open && /^\s/.test(line)) {
			open.append(line.trim());
		} else if (last?.kind === 'p' && open) {
			open.append(line.trim());
		} else {
			const p: Block = { kind: 'p', text: line.trim() };
			blocks.push(p);
			open = { append: s => (p.text += ` ${s}`) };
		}
	}
	return blocks
		.map(b => {
			if (b.kind === 'h') {
				const level = Math.min(b.level + 1, 5);
				return `<h${level}>${inline(b.text)}</h${level}>`;
			}
			if (b.kind === 'p') return `<p>${inline(b.text)}</p>`;
			return `<ul>${b.items
				.map(
					i =>
						`<li>${inline(i.text)}${i.subs.length ? `<ul>${i.subs.map(s => `<li>${inline(s)}</li>`).join('')}</ul>` : ''}</li>`
				)
				.join('')}</ul>`;
		})
		.join('\n');
}

/** Each version in its own collapsible section: the newest open, older ones closed. */
export function changelogHtml(raw: string): string {
	const { intro, versions } = changelogPages(raw);
	return [
		renderMarkdown(intro),
		...versions.map(
			(v, i) =>
				`<details class="help-version"${i === 0 ? ' open' : ''}><summary>${renderMarkdown(v.title).replace(/^<p>|<\/p>$/g, '')}</summary>${renderMarkdown(v.body)}</details>`
		),
	].join('\n');
}
