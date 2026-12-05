// Stored documents and templates read from JSON in tests: each is checked as the format reads it,
// so a fixture that is not one fails where it is read rather than in the test that uses it. It
// runs in Node and in the labs.

import {
  type DocumentFile,
  readDocumentFile,
  type TemplateFile,
  validateTemplateFile,
} from '../src/model/index.js';
import { documentSchema } from './document-markup.js';

/** Whether a value is a stored document, as the reader reads it, keeping content it does not know. */
export function isDocumentFile<V>(value: V): value is V & DocumentFile {
  try {
    readDocumentFile(value, documentSchema, { unknown: 'keep' });
    return true;
  } catch {
    return false;
  }
}

/** Whether a value is a stored template: one without errors. */
export const isTemplateFile = <V>(value: V): value is V & TemplateFile =>
  validateTemplateFile(value).length === 0;

/** A stored document from its JSON text; throws when the text holds no stored document. */
export function parseDocumentFile(json: string, name = 'document'): DocumentFile {
  const value: unknown = JSON.parse(json);
  if (!isDocumentFile(value)) throw new TypeError(`${name} is not a stored document.`);
  return value;
}

/** A stored template from its JSON text; throws, naming its errors, when it holds none. */
export function parseTemplateFile(json: string, name = 'template'): TemplateFile {
  const value: unknown = JSON.parse(json);
  if (!isTemplateFile(value)) {
    throw new TypeError(
      `${name} is not a stored template: ${validateTemplateFile(value).join('; ')}`,
    );
  }
  return value;
}
