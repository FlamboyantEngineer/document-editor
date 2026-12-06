// A file a reader could not read at all, as opposed to content it left out with a warning.

/**
 * Why a file could not be read at all: not of its format, damaged, over a limit, or of a kind the
 * reader refuses, such as a document with macros or XML entity declarations.
 */
export type ImportErrorKind = 'unreadable' | 'damaged' | 'too-large' | 'refused';

/** Why a reader read nothing: its kind, and a message for the writer. */
export interface ImportError {
  readonly kind: ImportErrorKind;
  readonly message: string;
}

/** The error a reader throws inside, which the reader's caller gets as a failed result. */
interface ThrownImportError extends Error {
  name: 'ImportError';
  kind: ImportErrorKind;
}

/** An import error of a kind, with its message. */
export function importError(kind: ImportErrorKind, message: string): ThrownImportError {
  return Object.assign(new Error(message), { name: 'ImportError' as const, kind });
}

/** Whether an error is an import error. */
export function isImportError(error: unknown): error is ThrownImportError {
  return error instanceof Error && error.name === 'ImportError';
}
