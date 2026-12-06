// The adapter that runs and checks a document's scripts, and what it is asked and answers.

import type { DocumentFile, StoredContent } from '../model/format/document-format.js';
import type { ScriptProvenance, ScriptSignature } from '../model/schema/script-nodes.js';
import type { HostCallOptions, HostResult } from './adapters.js';

/** A name a script can use: an object, a function, a property, or a snippet it inserts. */
export interface ScriptVocabularyEntry {
  /** The name as written, such as `render.paragraph`; a member's name follows its object's. */
  readonly name: string;
  readonly kind?: 'object' | 'function' | 'property' | 'snippet' | 'keyword' | undefined;
  /** How it is called, such as `render.paragraph(text)`. */
  readonly signature?: string | undefined;
  /** One line on what it is. */
  readonly description?: string | undefined;
  /** More on it, shown beside the completions and in the reference. */
  readonly documentation?: string | undefined;
  /** The text a completion inserts in place of the name, such as a snippet's body. */
  readonly insertText?: string | undefined;
}

/** A problem a check found in a script, by its line and column from 1. */
export interface ScriptDiagnostic {
  readonly message: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly severity?: 'error' | 'warning' | undefined;
}

/**
 * Why a script runs: asked to (`run`), for the script editor's preview (`preview`), or on a stored
 * document with no editor (`stored`). No script runs as a document opens.
 */
export type ScriptRunPurpose = 'run' | 'preview' | 'stored';

/** A script to run against the document as it is, for a script block or the preview. */
export interface ScriptRunRequest {
  purpose: ScriptRunPurpose;
  blockId: string;
  source: string;
  document: DocumentFile;
}

/** What a script produced: its content, where it came from and the signatures it carries. */
export interface ScriptRunOutput {
  content: StoredContent;
  /** Recorded on the block; its `inputs`, the key of what the script read, marks stale output. */
  provenance?: ScriptProvenance | null | undefined;
  signatures?: ScriptSignature[] | null | undefined;
}

/** What a script is checked in: the block it is for, null for a new one, and the document. */
export interface ScriptCheckContext {
  readonly blockId: string | null;
  readonly document: DocumentFile;
}

/** How a script is checked: where it is, when the editor knows. */
export interface ScriptCheckOptions extends HostCallOptions {
  readonly context?: ScriptCheckContext | undefined;
}

/** Runs a document's scripts, producing the content each script block shows. */
export interface ScriptRunnerAdapter {
  /** What a script produces, run against the document as it is; the signal stops it. */
  run: (
    request: ScriptRunRequest,
    options?: HostCallOptions,
  ) => Promise<HostResult<ScriptRunOutput>>;
  /**
   * The key of what a script would read now. An output whose provenance records another key is
   * stale; without it, no output is.
   */
  inputsKey?: (
    request: Omit<ScriptRunRequest, 'purpose'>,
    options?: HostCallOptions,
  ) => Promise<HostResult<string>>;
  /** The names a script can use, which the script editor completes and documents. */
  readonly vocabulary?: readonly ScriptVocabularyEntry[] | undefined;
  /**
   * Whether the script editor offers the standard names and keywords after `vocabulary`. `false`
   * when `vocabulary` is every name a script can use. Defaults to `true`.
   */
  readonly standardVocabulary?: boolean | undefined;
  /** Checks a script without running it, where it is; an error keeps it from being applied. */
  check?: (
    source: string,
    options?: ScriptCheckOptions,
  ) => Promise<HostResult<readonly ScriptDiagnostic[]>>;
}
