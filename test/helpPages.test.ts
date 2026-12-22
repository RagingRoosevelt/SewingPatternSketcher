import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { changelogPages, latestRelease, parseChangelog } from '../src/model/changelog';
import { changelogHtml, renderMarkdown } from '../src/ui/markdown';

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

describe('changelog and roadmap (Help)', () => {
	const sample = `# Changelog

Intro.

## Unreleased

### New features

- Small thing.
- [major] Big thing that
  wraps.
  - Sub one.

## 0.1.0 (2027-01-05)

### Fixes

- A fix.
`;

	it('reads versions, sections, majors and sub-lines', () => {
		const v = parseChangelog(sample);
		assert.deepEqual(
			v.map(x => [x.version, x.date]),
			[
				['Unreleased', ''],
				['0.1.0', '2027-01-05'],
			]
		);
		assert.deepEqual(v[0].sections[0].changes, [
			{ text: 'Small thing.', major: false },
			{ text: 'Big thing that wraps.', major: true },
			{ text: 'Sub one.', major: false, sub: true },
		]);
		assert.equal(latestRelease(sample), '0.1.0');
	});

	it('lists majors first, without the marker', () => {
		const { versions } = changelogPages(sample);
		assert.deepEqual(
			versions.map(v => v.title),
			['Unreleased', '0.1.0 (2027-01-05)']
		);
		assert.ok(versions[0].body.indexOf('Big thing') < versions[0].body.indexOf('Small thing'));
		assert.doesNotMatch(versions[0].body, /\[major\]/);
	});

	it('puts each version in a collapsible section, only the newest open', () => {
		const html = changelogHtml(sample);
		assert.equal(html.match(/<details/g)?.length, 2);
		assert.match(html, /<details class="help-version" open><summary>Unreleased<\/summary>/);
		assert.match(html, /<details class="help-version"><summary>0.1.0 \(2027-01-05\)<\/summary>/);
	});

	it('renders headings, nested bullets, links, and escapes markup', () => {
		const html = renderMarkdown('## Title\n\n- One <b>\n  - Two [x](https://a.b/c)\n- Three\n\nPara `x` **y**\nmore.');
		assert.equal(
			html,
			[
				'<h3>Title</h3>',
				'<ul><li>One &lt;b&gt;<ul><li>Two <a href="https://a.b/c" target="_blank" rel="noopener noreferrer">x</a></li></ul></li><li>Three</li></ul>',
				'<p>Para <code>x</code> <strong>y</strong> more.</p>',
			].join('\n')
		);
		assert.doesNotMatch(renderMarkdown('[x](javascript:alert(1))'), /<a /);
	});

	it('keeps package.json at the newest released changelog version', () => {
		const released = latestRelease(read('CHANGELOG.md'));
		const { version } = JSON.parse(read('package.json'));
		assert.equal(version, released ?? '0.0.0');
	});

	it('renders the real changelog and roadmap', () => {
		for (const name of ['CHANGELOG.md', 'ROADMAP.md']) assert.match(renderMarkdown(read(name)), /<ul>/);
	});
});
