// The names each entry of the package exports (DOCE-ENTRY-3), read from the sources the entries
// are built from, and the names more than one entry exports.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** The entries of `package.json` with their types, each with the source file it is built from. */
export function packageEntries(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  return Object.entries(manifest.exports)
    .filter(([, target]) => typeof target === 'object' && typeof target.types === 'string')
    .map(([entry, target]) => ({
      entry,
      source: target.types.replace(/^\.\/dist\//u, 'src/').replace(/\.d\.ts$/u, '.ts'),
    }));
}

/** Every name, value or type, that each entry exports, sorted. */
export function readEntryNames(root, entries = packageEntries(root)) {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(root, 'tsconfig.build.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) throw new Error('tsconfig.build.json could not be read');
  const program = ts.createProgram(
    entries.map(({ source }) => join(root, source)),
    config.options,
  );
  const checker = program.getTypeChecker();
  return Object.fromEntries(
    entries.map(({ entry, source }) => {
      const file = program.getSourceFile(join(root, source));
      const module = file && checker.getSymbolAtLocation(file);
      if (!module) throw new Error(`${entry}: ${source} is not a module`);
      const names = checker.getExportsOfModule(module).map((symbol) => symbol.name);
      return [entry, names.sort()];
    }),
  );
}

/** The names more than one entry exports, each with the entries that do, sorted by name. */
export function namesWithTwoHomes(namesByEntry) {
  const homes = new Map();
  for (const [entry, names] of Object.entries(namesByEntry)) {
    for (const name of names) homes.set(name, [...(homes.get(name) ?? []), entry]);
  }
  const shared = [];
  for (const [name, entries] of homes) if (entries.length > 1) shared.push({ name, entries });
  return shared.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
