// Shared state and diagnostics for reading stored documents, from sections down to marks.

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import type { DocumentReadPolicy, DocumentReadProblem } from './document-format.js';
import type { FootnoteIds } from './stored-footnote-ids.js';

/** A stored document that cannot be read, with the path of the first problem. */
export interface DocumentFormatError extends Error {
  name: 'DocumentFormatError';
  path: string;
}

/** The error of a stored document that cannot be read, naming where. */
export function formatError(path: string, message: string): DocumentFormatError {
  return Object.assign(new Error(`${path}: ${message}`), {
    name: 'DocumentFormatError' as const,
    path,
  });
}

/** Whether an error is a stored document that cannot be read. */
export const isDocumentFormatError = (error: unknown): error is DocumentFormatError =>
  error instanceof Error && error.name === 'DocumentFormatError';

/** Where a read is in the stored document, with what it carries. */
export interface Located {
  path: string;
  context: ReadContext;
  /** The schema types of the nodes holding the read, outermost first; none in a section's flow. */
  within?: readonly string[] | undefined;
}

/** What a read carries: the schema, the policy and the problems and footnotes found so far. */
export interface ReadContext {
  schema: Schema;
  policy: DocumentReadPolicy;
  problems: DocumentReadProblem[];
  footnotes: ProseMirrorNode[];
  footnoteIds: FootnoteIds;
}

// Records a problem, or throws it under the strict policy; the caller then drops or keeps.
export function report({ context, path }: Located, message: string, kept = false): void {
  if (context.policy === 'throw') throw formatError(path, message);
  context.problems.push({ path, message, kept });
}
