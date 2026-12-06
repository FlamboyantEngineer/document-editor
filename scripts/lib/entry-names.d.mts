// Declarations for the tests, which TypeScript checks without JavaScript (entry-names.mjs).

export interface PackageEntry {
  readonly entry: string;
  readonly source: string;
}

export function packageEntries(root: string): PackageEntry[];

export function readEntryNames(
  root: string,
  entries?: readonly PackageEntry[],
): Record<string, string[]>;

export function namesWithTwoHomes(
  namesByEntry: Readonly<Record<string, readonly string[]>>,
): { name: string; entries: string[] }[];
