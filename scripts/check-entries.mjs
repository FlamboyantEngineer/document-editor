#!/usr/bin/env node
// Fails when a name is exported by more than one entry of the package (DOCE-ENTRY-3.1), when
// an entry exports a name no spec makes public, or when an `export *` takes all of a module that
// is not a barrel (DOCE-ENTRY-3.2), or when an entry exports a plugin key (DOCE-ENTRY-3.3).

import { fileURLToPath } from 'node:url';
import {
  namesWithTwoHomes,
  pluginKeyExports,
  readEntrySurface,
  readSpecWords,
  unnamedExports,
  wholeModuleExports,
} from './lib/entry-names.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const surface = readEntrySurface(root);
const words = readSpecWords(root);
const problems = [];
for (const { name, entries } of namesWithTwoHomes(
  Object.fromEntries(Object.entries(surface).map(([entry, names]) => [entry, Object.keys(names)])),
)) {
  problems.push(`${name} is exported by ${entries.join(', ')}: keep it in one entry`);
}
for (const [entry, names] of Object.entries(surface)) {
  const unnamed = unnamedExports(names, words);
  console.log(`${entry}: ${String(Object.keys(names).length)} names`);
  for (const name of pluginKeyExports(names)) {
    problems.push(`${entry} exports ${name}, a plugin key: export a reader of its state instead`);
  }
  for (const name of unnamed) {
    problems.push(
      `${entry} exports ${name}, which no spec names: name it in a spec or make it internal`,
    );
  }
}
for (const found of wholeModuleExports(root)) {
  problems.push(`${found}: export * of a module that is not a barrel; list its names`);
}
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error(`\n${String(problems.length)} problems with the entries' names.`);
  process.exitCode = 1;
}
