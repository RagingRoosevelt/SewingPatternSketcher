/**
 * Unsaved work kept in localStorage (PWA-7), as the same SVG a save writes, so a crash, a closed
 * tab or an update reload does not lose it.
 */
export interface RecoveredWork {
	svg: string;
	fileName?: string;
	savedAt: number;
}

const KEY = 'sketcher.recovery';

/** False when storage is full or unavailable: recovery is then off. */
export function storeRecovery(svg: string, fileName?: string): boolean {
	try {
		localStorage.setItem(KEY, JSON.stringify({ svg, fileName, savedAt: Date.now() } satisfies RecoveredWork));
		return true;
	} catch {
		return false;
	}
}

export function loadRecovery(): RecoveredWork | null {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<RecoveredWork> | null;
		if (!raw || typeof raw.svg !== 'string' || !raw.svg.includes('sketcher-metadata')) return null;
		return {
			svg: raw.svg,
			fileName: typeof raw.fileName === 'string' ? raw.fileName : undefined,
			savedAt: Number.isFinite(raw.savedAt) ? (raw.savedAt as number) : 0,
		};
	} catch {
		return null;
	}
}

export function clearRecovery(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		// Nothing stored, or storage is off.
	}
}
