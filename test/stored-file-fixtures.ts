// Stored documents and templates a Node test reads from a JSON file, checked as a host checks them.

import { readFileSync } from 'node:fs';
import type { DocumentFile, TemplateFile } from '../src/model/index.js';
import { parseDocumentFile, parseTemplateFile } from './stored-files.js';

/** The stored document a JSON file holds. */
export const readDocumentFixture = (path: string | URL): DocumentFile =>
  parseDocumentFile(readFileSync(path, 'utf8'), String(path));

/** The stored template a JSON file holds. */
export const readTemplateFixture = (path: string | URL): TemplateFile =>
  parseTemplateFile(readFileSync(path, 'utf8'), String(path));
