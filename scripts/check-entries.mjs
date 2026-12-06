#!/usr/bin/env node
// Fails when a name is exported by more than one entry of the package (DOCE-ENTRY-3.1).

import { fileURLToPath } from 'node:url';
import { namesWithTwoHomes, readEntryNames } from './lib/entry-names.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const names = readEntryNames(root);
for (const [entry, list] of Object.entries(names)) console.log(`${entry}: ${list.length} names`);
const shared = namesWithTwoHomes(names);
if (shared.length > 0) {
  for (const { name, entries } of shared)
    console.error(`${name} is exported by ${entries.join(', ')}`);
  console.error(`\n${shared.length} names have more than one home; keep each in one entry.`);
  process.exitCode = 1;
}
