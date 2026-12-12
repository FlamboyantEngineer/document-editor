// What the Markdown writer carries while it writes a document: how it writes the suggestions, the
// values it shows, and the footnotes it has cited so far.

import { isString } from '../../../utils/value-guards.js';
import type { DocumentValues } from '../../document-values.js';
import type { SuggestionsMode } from '../left-out.js';
import type { WriterValues } from '../writer-values.js';
import type { CitedAbbreviation } from './abbreviations.js';

export interface Writing {
  readonly suggestions: SuggestionsMode;
  readonly values: WriterValues;
  /** Only present for a resolved reading, including when no value is stored. */
  readonly storedValues?: DocumentValues | undefined;
  /** The footnotes' definitions, in the order cited. */
  readonly footnotes: string[];
  /** Whether a table's cell is being written, where a pipe ends the cell even in code. */
  readonly inTable?: boolean;
  /** Whether a heading is being written, which is one line. */
  readonly inHeading?: boolean;
  /** The entries the document's abbreviations cite, for its lists of abbreviations. */
  readonly abbreviations: () => readonly CitedAbbreviation[];
}

/** A stored value as text: a string as it is, anything else as none. */
export const text = <V>(value: V): string => (isString(value) ? value : '');
