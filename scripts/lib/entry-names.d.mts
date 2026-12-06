// Declarations for the tests, which TypeScript checks without JavaScript (entry-names.mjs).

export interface PackageEntry {
  readonly entry: string;
  readonly source: string;
}

/**
 * An exported name: whether it is only a type, the types of its entry its declaration shows, and
 * whether it is a ProseMirror plugin key.
 */
export interface ExportedName {
  readonly type: boolean;
  readonly shows: readonly string[];
  readonly pluginKey?: boolean;
}

export function packageEntries(root: string): PackageEntry[];

export function readEntryNames(
  root: string,
  entries?: readonly PackageEntry[],
): Record<string, string[]>;

export function readEntrySurface(
  root: string,
  entries?: readonly PackageEntry[],
): Record<string, Record<string, ExportedName>>;

export function namesWithTwoHomes(
  namesByEntry: Readonly<Record<string, readonly string[]>>,
): { name: string; entries: string[] }[];

export function unnamedExports(
  surface: Readonly<Record<string, ExportedName>>,
  specWords: ReadonlySet<string>,
): string[];

export function readSpecWords(root: string): Set<string>;

export function pluginKeyExports(surface: Readonly<Record<string, ExportedName>>): string[];

export function wholeModuleExports(root: string): string[];
