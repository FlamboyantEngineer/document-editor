// The names each entry of the package exports (DOCE-ENTRY-3), read from the sources the entries
// are built from: the names more than one entry exports, and the names no spec makes public.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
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
  const { program, files } = entryProgram(root, entries);
  const checker = program.getTypeChecker();
  return Object.fromEntries(
    entries.map(({ entry }, index) => [
      entry,
      checker
        .getExportsOfModule(files[index])
        .map((symbol) => symbol.name)
        .sort(),
    ]),
  );
}

function entryProgram(root, entries) {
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
  const files = entries.map(({ entry, source }) => {
    const file = program.getSourceFile(join(root, source));
    const module = file && checker.getSymbolAtLocation(file);
    if (!module) throw new Error(`${entry}: ${source} is not a module`);
    return module;
  });
  return { program, files };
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

const TYPE_FLAGS =
  ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Enum | ts.SymbolFlags.Class;

// The identifiers of a declaration that a caller sees: a function's signature but not its body,
// a variable's type, or the signature of the function it holds, but not the rest of its value.
function visibleIdentifiers(declaration) {
  const found = [];
  const visit = (node) => {
    if (ts.isIdentifier(node)) found.push(node);
    if (ts.isFunctionLike(node)) {
      for (const part of [...(node.typeParameters ?? []), ...node.parameters, node.type]) {
        if (part) visit(part);
      }
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      if (node.type) visit(node.type);
      if (node.initializer) visitValue(node.initializer);
      return;
    }
    ts.forEachChild(node, visit);
  };
  // A value's own data is not its surface; the functions it is built from are.
  const visitValue = (node) => {
    if (ts.isFunctionLike(node)) visit(node);
    else if (
      ts.isCallExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node)
    ) {
      ts.forEachChild(node, visitValue);
    } else if (ts.isTypeNode(node)) visit(node);
  };
  visit(declaration);
  return found;
}

/**
 * Every name each entry exports, with whether it is a type, whether it is a ProseMirror plugin key,
 * and the types of the same entry that its declaration shows a caller.
 */
export function readEntrySurface(root, entries = packageEntries(root)) {
  const { program, files } = entryProgram(root, entries);
  const checker = program.getTypeChecker();
  const resolve = (symbol) =>
    symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  return Object.fromEntries(
    entries.map(({ entry }, index) => {
      const exported = checker.getExportsOfModule(files[index]);
      const names = new Map(exported.map((symbol) => [resolve(symbol), symbol.name]));
      const surface =
        /** @type {Record<string, { type: boolean; shows: string[]; pluginKey: boolean }>} */ ({});
      for (const symbol of exported) {
        const target = resolve(symbol);
        /** @type {Set<string>} */
        const shows = new Set();
        for (const declaration of target.declarations ?? []) {
          for (const identifier of visibleIdentifiers(declaration)) {
            const found = checker.getSymbolAtLocation(identifier);
            const name = found && names.get(resolve(found));
            if (name && name !== symbol.name) shows.add(name);
          }
        }
        const isValue = (target.flags & ts.SymbolFlags.Value) !== 0;
        surface[symbol.name] = {
          type: (target.flags & TYPE_FLAGS) !== 0 && !isValue,
          shows: [...shows].sort(),
          pluginKey: isValue && checker.getTypeOfSymbol(target).getSymbol()?.name === 'PluginKey',
        };
      }
      return [entry, surface];
    }),
  );
}

/**
 * The names of an entry that are not public: a name is public when a spec names it, and a type
 * also when a public name's declaration shows it to a caller.
 */
export function unnamedExports(surface, specWords) {
  const reached = new Set(Object.keys(surface).filter((name) => specWords.has(name)));
  const queue = [...reached];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    for (const shown of surface[name]?.shows ?? []) {
      if (!reached.has(shown) && surface[shown]?.type) {
        reached.add(shown);
        queue.push(shown);
      }
    }
  }
  return Object.keys(surface)
    .filter((name) => !reached.has(name))
    .sort();
}

/**
 * The plugin keys an entry exports, sorted. A key would let a caller read and write a plugin's state
 * and metas directly; an entry exports a reader of the state instead (DOCE-ENTRY-3.3).
 */
export function pluginKeyExports(surface) {
  return Object.keys(surface)
    .filter((name) => surface[name]?.pluginKey === true)
    .sort();
}

/** Every word of the specs' text. */
export function readSpecWords(root) {
  const words = new Set();
  for (const file of readdirSync(join(root, 'specs'))) {
    if (!file.endsWith('.md')) continue;
    for (const word of readFileSync(join(root, 'specs', file), 'utf8').match(
      /[A-Za-z_$][\w$]*/gu,
    ) ?? []) {
      words.add(word);
    }
  }
  return words;
}

/**
 * The `export *` of the package's sources that re-export a module other than a barrel, a module
 * made only of re-exports that name what they take, or that take all of another barrel. Such an
 * `export *` would make public every name the module exports (DOCE-ENTRY-3.2). Each is
 * `file: target`, using the written specifier when it is external or cannot be resolved.
 */
export function wholeModuleExports(root) {
  const files = new Map();
  const read = (path) => {
    if (!files.has(path)) {
      const text = readFileSync(path, 'utf8');
      files.set(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false));
    }
    return files.get(path);
  };
  const starSpecifiers = (path) =>
    read(path).statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      !statement.exportClause &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
        ? [statement.moduleSpecifier.text]
        : [],
    );
  const starTargets = (path) =>
    starSpecifiers(path).map((specifier) => ({
      specifier,
      target: resolveLocalExport(specifier, path),
    }));
  const barrels = new Map();
  const isBarrel = (path) => {
    if (!barrels.has(path)) {
      barrels.set(path, false);
      const reexports = read(path).statements.every(
        (statement) => ts.isExportDeclaration(statement) && statement.moduleSpecifier,
      );
      barrels.set(
        path,
        reexports && starTargets(path).every(({ target }) => Boolean(target && isBarrel(target))),
      );
    }
    return barrels.get(path);
  };
  /** @type {string[]} */
  const found = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (/(?<!\.test)\.tsx?$/u.test(entry.name)) {
        for (const { specifier, target } of starTargets(path)) {
          if (!target || !isBarrel(target)) {
            found.push(`${relative(root, path)}: ${target ? relative(root, target) : specifier}`);
          }
        }
      }
    }
  };
  visit(join(root, 'src'));
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// Read emitted .js paths the same way as the NodeNext build, including .tsx sources.
function resolveLocalExport(specifier, path) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
  return ts.resolveModuleName(
    specifier,
    path,
    { moduleResolution: ts.ModuleResolutionKind.NodeNext, jsx: ts.JsxEmit.ReactJSX },
    ts.sys,
    undefined,
    undefined,
    ts.ModuleKind.ESNext,
  ).resolvedModule?.resolvedFileName;
}
