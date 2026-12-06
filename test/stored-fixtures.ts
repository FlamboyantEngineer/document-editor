// The regression set's stored documents and templates (`test/fixtures/documents`), read from disk
// for tests that run in Node.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type DocumentFile, resolveTemplateFile, type TemplateFile } from '../src/model/index.js';
import { parseDocumentFile, parseTemplateFile } from './stored-files.js';

const documents = join(import.meta.dirname, 'fixtures/documents');

/** The stored document in a JSON file. */
export const readDocumentFileAt = (path: string | URL): DocumentFile =>
  parseDocumentFile(readFileSync(path, 'utf8'), String(path));

/** The stored template in a JSON file. */
export const readTemplateFileAt = (path: string | URL): TemplateFile =>
  parseTemplateFile(readFileSync(path, 'utf8'), String(path));

/** A stored document of the regression set, by its name. */
export function readRegressionDocument(name: string): DocumentFile {
  return readDocumentFileAt(join(documents, `${name}.json`));
}
const load = (each: string): TemplateFile =>
  readTemplateFileAt(join(documents, 'templates', `${each}.json`));

/** A template of the regression set, by its id, resolved with the parents it inherits. */
export function readRegressionTemplate(id: string): TemplateFile {
  return resolveTemplateFile(load(id), { loadTemplate: load });
}
