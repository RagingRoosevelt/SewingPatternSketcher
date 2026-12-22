// CHANGELOG.md as data: versions, their sections, and each change's text. A change whose line
// starts with "[major]" is major: Help lists those first. An indented "  - " line is a sub-line of
// the line above, shown nested under it. Adapted from RRQuilts' changelog.

export interface Change {
	text: string;
	major: boolean;
	/** A sub-line of the change before it. */
	sub?: boolean;
}
export interface ChangelogSection {
	title: string;
	changes: Change[];
}
export interface ChangelogVersion {
	/** "X.Y.Z", or "Unreleased" for work not yet in a release. */
	version: string;
	date: string;
	sections: ChangelogSection[];
}

const MAJOR = /^\[major\]\s*/;

/** Versions newest first, as written. Bullets may wrap onto indented lines. */
export function parseChangelog(raw: string): ChangelogVersion[] {
	const out: ChangelogVersion[] = [];
	let section: ChangelogSection | undefined;
	let change: Change | undefined;
	for (const line of raw.split('\n')) {
		const v = /^## (\S+)(?: \((.*)\))?/.exec(line);
		const s = /^### (.+)/.exec(line);
		if (v) {
			out.push({ version: v[1], date: v[2] ?? '', sections: [] });
			section = change = undefined;
		} else if (s && out.length) {
			section = { title: s[1].trim(), changes: [] };
			out.at(-1)!.sections.push(section);
			change = undefined;
		} else if (line.startsWith('- ') && section) {
			const text = line.slice(2).trim();
			change = { text: text.replace(MAJOR, ''), major: MAJOR.test(text) };
			section.changes.push(change);
		} else if (/^\s+- /.test(line) && change && section) {
			const text = line.trim().slice(2).trim();
			change = { text: text.replace(MAJOR, ''), major: MAJOR.test(text), sub: true };
			section.changes.push(change);
		} else if (change && /^\s+\S/.test(line)) change.text += ` ${line.trim()}`;
		else change = undefined;
	}
	return out;
}

/** A section's changes as lines: majors first at each level, sub-lines staying with their line. */
function ordered(changes: Change[]): string[] {
	const groups: { c: Change; subs: Change[] }[] = [];
	for (const c of changes) {
		if (c.sub && groups.length) groups.at(-1)!.subs.push(c);
		else groups.push({ c, subs: [] });
	}
	const majorsFirst = <T>(xs: T[], major: (x: T) => boolean) => [...xs.filter(major), ...xs.filter(x => !major(x))];
	return majorsFirst(groups, g => g.c.major).flatMap(g => [
		`- ${g.c.text}`,
		...majorsFirst(g.subs, c => c.major).map(c => `  - ${c.text}`),
	]);
}

/** The changelog for Help: the intro, then each version's title and its sections with major
 *  changes first, markers removed. */
export function changelogPages(raw: string): { intro: string; versions: Array<{ title: string; body: string }> } {
	const intro = raw.split(/^## /m)[0].trimEnd();
	const versions = parseChangelog(raw).map(v => ({
		title: `${v.version}${v.date ? ` (${v.date})` : ''}`,
		body: v.sections.map(s => [`### ${s.title}`, ordered(s.changes).join('\n')].join('\n\n')).join('\n\n'),
	}));
	return { intro, versions };
}

/** The newest released version ("X.Y.Z"), skipping "Unreleased", or null before the first release. */
export function latestRelease(raw: string): string | null {
	return parseChangelog(raw).find(v => /^\d+\.\d+\.\d+$/.test(v.version))?.version ?? null;
}
