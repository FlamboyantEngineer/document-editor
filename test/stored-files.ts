// Stored documents and templates a test reads as a host would: parsed values checked for their
// shape (`isDocumentFile`, `isTemplateFile`) before they are read.

import { readFileSync } from 'node:fs';
import { assert } from 'vitest';
import {
  type DocumentFile,
  isDocumentFile,
  isTemplateFile,
  type TemplateFile,
} from '../src/model/index.js';

/** Fails the test unless `value` is a stored document of the current format, and gives it back. */
export function expectDocumentFile<V>(value: V): V & DocumentFile {
  assert(isDocumentFile(value), 'not a stored document');
  return value;
}

/** Fails the test unless `value` is a valid stored template, and gives it back. */
export function expectTemplateFile<V>(value: V): V & TemplateFile {
  assert(isTemplateFile(value), 'not a valid stored template');
  return value;
}

/** The stored document a JSON file holds, read as a host reads one. */
export function readDocumentFixture(path: string | URL): DocumentFile {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return expectDocumentFile(parsed);
}

/** The stored template a JSON file holds, read as a host reads one. */
export function readTemplateFixture(path: string | URL): TemplateFile {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return expectTemplateFile(parsed);
}
