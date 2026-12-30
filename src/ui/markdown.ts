import { changelogPages } from '../model/changelog';
import { markdownRuns, parseMarkdownBlocks, type MarkdownBlock } from '../model/markdown';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Renders the small Markdown subset the Help pages use (parseMarkdownBlocks): # headings, "- "
 * bullets with one indented level of sub-bullets, paragraphs, **bold**, `code` and
 * [links](https://…). Text is escaped, so a file can never inject markup.
 */
export function renderMarkdown(md: string): string {
	const inline = (s: string) =>
		esc(s)
			.replace(/`([^`]+)`/g, '<code>$1</code>')
			.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
			.replace(
				/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
				'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
			);
	return renderBlocks(parseMarkdownBlocks(md), inline);
}

/**
 * A note's preview (PCE-14): the same blocks, with newlines kept and the inline marks print draws
 * (markdownRuns: **bold** and *italic*; `code` and links as their text). Text is escaped.
 */
export function renderNoteMarkdown(md: string): string {
	const inline = (s: string) =>
		markdownRuns(s)
			.map(run => {
				const text = esc(run.text).replace(/\n/g, '<br>');
				return run.bold ? `<strong>${text}</strong>` : run.italic ? `<em>${text}</em>` : text;
			})
			.join('');
	return renderBlocks(parseMarkdownBlocks(md, { keepNewlines: true }), inline);
}

function renderBlocks(blocks: MarkdownBlock[], inline: (text: string) => string): string {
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
