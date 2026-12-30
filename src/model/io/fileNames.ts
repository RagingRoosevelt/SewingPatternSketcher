/**
 * Project file names (FIL-5). A project is saved as an SVG whose name ends `.pdscad.svg`: the
 * operating system sees an SVG (its thumbnails and previews keep working), and the app and its
 * open dialog can tell project files from other SVGs by the inner extension.
 */
export const PROJECT_EXTENSION = '.pdscad.svg';

/** A file's name without its project or SVG extension. */
export const baseFileName = (name: string): string => name.trim().replace(/(\.pdscad)?\.svg$/i, '');

/** The name a project is saved under: its base name with the project extension. */
export const projectFileName = (name: string): string => `${baseFileName(name) || 'sketch'}${PROJECT_EXTENSION}`;
