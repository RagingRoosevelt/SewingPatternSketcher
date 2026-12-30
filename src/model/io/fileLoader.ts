import type { SketchSnapshot } from '../history';
import type { ArcSnapshot, CircleSnapshot, LineSnapshot } from '../types';
import { isDrawingLineType, isRoundCurveLineType, type LineType, type RoundCurveLineType } from '../lineTypes';
import type { SketchFileMetadata } from './svgIO';

/** Version this build writes. Its format is described by file-schema.json. */
export const SKETCH_FILE_VERSION = 6;

type FileData = Record<string, unknown> & { version: unknown };

/** One step per older version: each returns the data in the format of the version it sets. */
const UPGRADES: Record<number, (data: FileData) => FileData> = {
	// Version 3 adds display settings and typed units; a file without them is in millimeters.
	1: data => ({ ...data, version: 3 }),
	// Version 4 adds sizes; a file without them has no size range and every element on every size.
	3: data => ({ ...data, version: 4 }),
	// Version 5 adds views (VIEW-6); a file without them has no views and everything in every view.
	4: data => ({ ...data, version: 5 }),
	// Version 6 adds projected links (PCE-15); a file without them has none.
	5: data => ({ ...data, version: 6 }),
	// Some files in the version 1 format carry the number 2.
	2: data => ({ ...data, version: 1 }),
};

type ImportedLineType = { lineType?: LineType; isConstruction?: boolean };
type ImportedSketchSnapshot = Omit<SketchSnapshot, 'lines' | 'circles' | 'arcs'> & {
	lines?: Array<Omit<LineSnapshot, 'lineType'> & ImportedLineType & { isSplineHandle?: boolean }>;
	circles?: Array<Omit<CircleSnapshot, 'lineType'> & ImportedLineType>;
	arcs?: Array<Omit<ArcSnapshot, 'lineType'> & ImportedLineType>;
};

/** Version 1 files written before line types store isConstruction / isSplineHandle flags instead. */
function normalizeImportedLineTypes(snapshot: ImportedSketchSnapshot): SketchSnapshot {
	const getRoundLineType = (lineType?: LineType, isConstruction?: boolean): RoundCurveLineType =>
		isRoundCurveLineType(lineType) ? lineType : isConstruction === true ? 'construction' : 'solid';
	return {
		...snapshot,
		lines: (snapshot.lines ?? []).map(({ lineType, isConstruction, isSplineHandle, ...line }) => ({
			...line,
			lineType:
				isRoundCurveLineType(lineType) || isDrawingLineType(lineType) || lineType === 'spline_handle'
					? lineType
					: isSplineHandle === true
						? 'spline_handle'
						: getRoundLineType(undefined, isConstruction),
		})),
		circles: (snapshot.circles ?? []).map(({ lineType, isConstruction, ...circle }) => ({
			...circle,
			lineType: getRoundLineType(lineType, isConstruction),
		})),
		arcs: (snapshot.arcs ?? []).map(({ lineType, isConstruction, ...arc }) => ({
			...arc,
			lineType: getRoundLineType(lineType, isConstruction),
		})),
	};
}

/**
 * Brings parsed Sketcher metadata of any published version up to SKETCH_FILE_VERSION.
 * Returns null when the data is not Sketcher metadata at all.
 */
export function loadSketchFile(raw: unknown): { file: SketchFileMetadata } | { error: string } | null {
	if (!raw || typeof raw !== 'object') return null;
	let data = raw as FileData;
	if (data.format !== 'svg-sketcher' || !data.snapshot || typeof data.snapshot !== 'object') return null;

	const seen = new Set<unknown>();
	while (data.version !== SKETCH_FILE_VERSION) {
		const upgrade = typeof data.version === 'number' ? UPGRADES[data.version] : undefined;
		if (!upgrade || seen.has(data.version)) {
			return { error: `Unsupported Sketcher SVG version ${String(data.version)}` };
		}
		seen.add(data.version);
		data = upgrade(data);
	}

	const file = data as unknown as Omit<SketchFileMetadata, 'snapshot'> & { snapshot: ImportedSketchSnapshot };
	return { file: { ...file, snapshot: normalizeImportedLineTypes(file.snapshot) } };
}
