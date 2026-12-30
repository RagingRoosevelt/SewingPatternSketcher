/**
 * The open dialog (FIL-1). Where the browser has one (showOpenFilePicker), each file type is its
 * own choice in the dialog, the first chosen to start with; elsewhere the page's file input opens
 * one dialog that shows every type at once, and its change handler takes the files.
 */
export interface FilePickerType {
	description: string;
	accept: Record<string, string[]>;
}

interface OpenFilePickerOptions {
	types: FilePickerType[];
	multiple?: boolean;
	id?: string;
}

type ShowOpenFilePicker = (options: OpenFilePickerOptions) => Promise<{ getFile(): Promise<File> }[]>;

/** A project file, and any SVG. */
export function projectFileTypes(isMac: boolean): FilePickerType[] {
	const types: FilePickerType[] = [
		{ description: 'PD S.CAD pattern', accept: { 'image/svg+xml': ['.pdscad.svg'] } },
		{ description: 'SVG image', accept: { 'image/svg+xml': ['.svg'] } },
	];
	// A Mac's open dialog matches a file's last extension only, so a `.pdscad.svg` choice may show
	// no file as selectable: start there with every SVG.
	return isMac ? types.reverse() : types;
}

export const PDF_FILE_TYPE: FilePickerType = { description: 'Pattern PDF', accept: { 'application/pdf': ['.pdf'] } };

/**
 * Asks for files: through the browser's open dialog where it has one, handing them to `onFiles`;
 * otherwise by clicking `input`, whose own change handler takes them. Cancelling does nothing.
 */
export async function openFiles(
	input: HTMLInputElement,
	types: FilePickerType[],
	onFiles: (files: File[]) => void,
	{ multiple = false, id }: { multiple?: boolean; id?: string } = {}
): Promise<void> {
	const picker = (window as Window & { showOpenFilePicker?: ShowOpenFilePicker }).showOpenFilePicker;
	// A cross-origin frame (an embedding host) may not show the dialog: use the input there.
	if (picker && window.self === window.top) {
		let handles: { getFile(): Promise<File> }[] | undefined;
		try {
			handles = await picker({ types, multiple, ...(id && { id }) });
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return;
			// Refused (types it does not take, say): the file input still opens a dialog.
		}
		if (handles) {
			onFiles(await Promise.all(handles.map(handle => handle.getFile())));
			return;
		}
	}
	input.value = '';
	input.click();
}
