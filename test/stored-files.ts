// Stored documents and templates read from JSON in tests: each is checked as a host checks it
// (`isDocumentFile`, `isTemplateFile`), so a fixture that is not one fails where it is read rather
// than in the test that uses it. It runs in Node and in the labs.

import {
  type DocumentFile,
  isDocumentFile,
  isStoredFile,
  isTemplateFile,
  type TemplateFile,
  validateTemplateFile,
} from '../src/model/index.js';

export { isDocumentFile, isTemplateFile } from '../src/model/index.js';

/** Throws unless `value` is a stored document of the current format, and gives it back. */
export function expectDocumentFile<V>(value: V, name = 'document'): V & DocumentFile {
  if (!isDocumentFile(value)) throw new TypeError(`${name} is not a stored document.`);
  return value;
}

/** Throws, naming its errors, unless `value` is a valid stored template, and gives it back. */
export function expectTemplateFile<V>(value: V, name = 'template'): V & TemplateFile {
  if (!isTemplateFile(value)) {
    const errors = isStoredFile(value) ? validateTemplateFile(value).join('; ') : 'not a record';
    throw new TypeError(`${name} is not a stored template: ${errors}`);
  }
  return value;
}

/** A stored document from its JSON text; throws when the text holds no stored document. */
export function parseDocumentFile(json: string, name = 'document'): DocumentFile {
  const value: unknown = JSON.parse(json);
  return expectDocumentFile(value, name);
}

/** A stored template from its JSON text; throws, naming its errors, when it holds none. */
export function parseTemplateFile(json: string, name = 'template'): TemplateFile {
  const value: unknown = JSON.parse(json);
  return expectTemplateFile(value, name);
}
