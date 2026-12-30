/**
 * Regression check for Import Pattern PDF (PCE-13): reads each PDF the way the wizard does and
 * prints every piece it finds, with its outlines (size and area in cm²), markings and texts, so
 * two runs can be compared with diff before and after a change to the importer.
 *
 * The PDFs are the user's own patterns: they are read here and nothing is sent anywhere. Keep
 * the list of files outside the repository.
 *
 * Usage:
 *   node --import tsx --import ./test/helpers/wasmKernel.ts scripts/pdf-corpus.mts list.txt > before.txt
 * where list.txt has one PDF per line, optionally followed by " | " and an assembly map whose
 * rows are separated by ";" (for print-at-home files whose pages don't fit by themselves):
 *   /path/to/Pattern A0.pdf
 *   /path/to/Print at Home.pdf | 1 2 3 4 5;6 7 8 9 10
 */
import { readFileSync } from 'node:fs';
import { arrangeFile, findPatternPieces, patternOf, sizeLegendFiles } from '../src/model/io/pdfImport';
import { guessSizeLayers, pieceSizeIssue } from '../src/model/io/pdfPattern';
import { parseLayouts } from '../src/model/io/pdfTiles';
import { readVectorPages } from '../src/model/io/pdfVectors';

const listFile = process.argv[2];
if (!listFile) {
	console.error('Usage: scripts/pdf-corpus.mts <list of PDFs>');
	process.exit(1);
}
const entries = readFileSync(listFile, 'utf8')
	.split('\n')
	.map(line => line.trim())
	.filter(line => line && !line.startsWith('#'));

for (const entry of entries) {
	const [file, map] = entry.split(' | ').map(s => s.trim());
	const name = file.split('/').pop()!;
	try {
		const pages = await readVectorPages(new Uint8Array(readFileSync(file)));
		const layouts = map ? parseLayouts(map.replace(/;/g, '\n')) : undefined;
		const [sized] = sizeLegendFiles([{ name, pages }]);
		const arranged = { ...arrangeFile(sized.name, sized.pages, layouts), legend: sized.legend };
		const pattern = patternOf([arranged]);
		const sizeLayers = guessSizeLayers(pattern.layers);
		const sheets = arranged.sheets
			.map(s => (s.pages.length === 1 ? `${s.pages[0] + 1}` : `[${s.pages.map(p => p + 1).join(',')}]`))
			.join(' ');
		console.log(`# ${name}${map ? ' (with map)' : ''} pages=${pages.length} sheets=${sheets}`);
		console.log(`sizes=${JSON.stringify(sizeLayers)}`);
		for (const piece of findPatternPieces(pattern, sizeLayers)) {
			const outlines = piece.outlines.map(o => `${o.layer}:${Math.round(o.area / 100)}`).join(',');
			const issue = pieceSizeIssue(piece, sizeLayers);
			console.log(
				`- ${JSON.stringify(piece.name)} outlines=${outlines} markings=${piece.markings.length} texts=${piece.texts.length}${issue ? ` ISSUE ${issue}` : ''}`
			);
		}
	} catch (e) {
		console.log(`# ${name} FAILED ${(e as Error).message}`);
	}
}
