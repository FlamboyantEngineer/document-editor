import type { DocumentFile, StoredContent } from '../model/format/document-format.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import type { GlossaryEntry } from '../model/glossary.js';
import type { ReferenceBaseline, ReferenceTargetBaseline } from '../model/reference-format.js';
import type { ScriptProvenance, ScriptSignature } from '../model/schema/script-nodes.js';
import type { AssetAdapter, DiagramAdapter } from './asset-adapters.js';
import type { EditorCapabilities } from './capabilities.js';
import type { CommentStoreAdapter, CommentThread } from './comment-adapters.js';
import type { CompletionAdapter } from './completion-adapters.js';
import type { ExportsAdapter } from './export-adapters.js';
import type { FontFiles, FontShaper } from './font-files.js';
import type { ProoferAdapter } from './proofing-adapters.js';
import type { CollaborationAdapter, DraftsAdapter, LifecycleAdapter } from './session-adapters.js';

export type * from './asset-adapters.js';
export type * from './completion-adapters.js';
export type * from './export-adapters.js';

/** A failure the host reports for a request it could not complete. */
export interface HostError {
  kind: 'not-found' | 'denied' | 'conflict' | 'unavailable';
  /** Text the editor may show the reader. */
  message?: string | undefined;
  /**
   * For a document save refused as `conflict`, the document as it is stored now, which the editor
   * merges its changes into. Without it, the editor loads the document again.
   */
  current?: StoredDocument | undefined;
}

/** The outcome of a host request: a value, or the reason there is none (TS12). */
export type HostResult<T> = { ok: true; value: T } | { ok: false; error: HostError };

/**
 * What every asynchronous adapter method takes last (DOCE-HOST-1.2): the signal the editor aborts
 * once it no longer wants the answer, and room for a method's own options.
 */
export interface HostCallOptions {
  readonly signal?: AbortSignal | undefined;
}

/** A person as the editor shows them: in comments, presence, provenance and mentions. */
export interface EditorPerson {
  id: string;
  name: string;
  /** Image URL for the person's avatar. */
  avatarUrl?: string | undefined;
}

export interface IdentityAdapter {
  /** The reader using this editor instance. */
  currentPerson(): EditorPerson;
  /** People whose names match `query`, for mentions and pickers. */
  findPeople(
    query: string,
    options?: HostCallOptions,
  ): Promise<HostResult<readonly EditorPerson[]>>;
  /** People by id, for names in history, comments and provenance. Unknown ids are left out. */
  resolvePeople(
    ids: readonly string[],
    options?: HostCallOptions,
  ): Promise<HostResult<readonly EditorPerson[]>>;
}

export interface PermissionsAdapter {
  /** What the reader may do with the document. */
  capabilities(
    documentId: string,
    options?: HostCallOptions,
  ): Promise<HostResult<EditorCapabilities>>;
  /**
   * Calls `onCapabilities` with what the reader may do whenever that changes, such as when their
   * role changes, until the returned function is called.
   */
  subscribe?(
    documentId: string,
    onCapabilities: (capabilities: EditorCapabilities) => void,
  ): () => void;
}

/**
 * A saved state of a stored item. The revision is the host's own identifier, such as a UUID, which
 * the editor only compares; the sequence orders saved states, and the editor sorts by it alone.
 */
export interface SavedState {
  revision: string;
  sequence: number;
}

/** A stored document: its content, in the stored format, and the saved state it was read at. */
export interface StoredDocument extends SavedState {
  id: string;
  content: DocumentFile;
}

export interface DocumentSave {
  content: DocumentFile;
  /** The revision this content was edited from. Any other stored revision fails as `conflict`. */
  baseRevision: string;
}

export interface DocumentStoreAdapter {
  load: (documentId: string, options?: HostCallOptions) => Promise<HostResult<StoredDocument>>;
  /** Saves new content and returns the new saved state. */
  save: (documentId: string, save: DocumentSave) => Promise<HostResult<SavedState>>;
  /**
   * Calls `onSaved` with a document's saved state whenever it is saved, by the reader or anyone
   * else, until the returned function is called. The editor loads the content it lacks.
   */
  subscribe?(documentId: string, onSaved: (state: SavedState) => void): () => void;
}

/** A saved version of a document. */
export interface DocumentVersion extends SavedState {
  /** When it was saved: an ISO 8601 date and time. */
  savedAt: string;
  /** The id of the person who saved it, when the host knows. */
  author: string | null;
  /** The version's name; null for a version saved automatically. */
  label: string | null;
  /**
   * The template the version pins (its content's `template`), when the host lists it; null for the
   * base template.
   */
  template?: TemplatePin | null | undefined;
  /** How many comment threads the document had when the version was saved, when the host keeps them. */
  threads?: number | undefined;
  /**
   * A line the host shows with the version, such as the document's workflow state and revision
   * when it was saved ("Draft - 3").
   */
  detail?: string | undefined;
}

/** Content, resolved template and discussion captured together at one revision. */
export interface DocumentVersionSnapshot {
  /** Fully resolved at record time, including inherited settings; historical reads never reload it. */
  template: TemplateFile;
  content: DocumentFile;
  threads: readonly CommentThread[];
}

/** A document's saved versions, to show its history and compare one with another. */
export interface VersionStoreAdapter {
  /** The document's versions, newest first. */
  list: (documentId: string, options?: HostCallOptions) => Promise<HostResult<DocumentVersion[]>>;
  /** A version's content, by its revision. */
  load: (
    documentId: string,
    revision: string,
    options?: HostCallOptions,
  ) => Promise<HostResult<DocumentFile>>;
  /** Reads an immutable revision bundle; never substitutes the current discussion. */
  loadSnapshot?: (
    documentId: string,
    revision: string,
    options?: HostCallOptions,
  ) => Promise<HostResult<DocumentVersionSnapshot>>;
  /**
   * Saves content and its pinned template, capturing discussion atomically when loadSnapshot is
   * supported: one host transaction commits content, captures discussion and resolves the entire
   * template inheritance chain into the snapshot,
   * with the returned revision identifying the entire bundle. Refuse conflict if that consistent
   * commit is impossible. Never append current threads to an earlier content revision. A changed
   * discussion requires a new revision even when content is unchanged. Supplied baseContent must
   * match the current authoritative body and template before any label or history change. Omitting
   * baseContent explicitly makes creation unconditional; it offers no concurrent-save protection.
   */
  create?: (
    documentId: string,
    version: {
      content: DocumentFile;
      label: string | null;
      /** Compare body and template atomically before any side effect; mismatch returns conflict. */
      baseContent?: DocumentFile | undefined;
    },
  ) => Promise<HostResult<DocumentVersion>>;
  /** Names a version, or takes its name away with null, and returns it. */
  rename?(
    documentId: string,
    revision: string,
    label: string | null,
  ): Promise<HostResult<DocumentVersion>>;
  /**
   * Makes a version's content the document's current content, as a new saved state, which it
   * returns. Discussion stays current: historical threads are never written back. Without it,
   * the editor restores a version by editing the document to its content. In room mode this
   * service authorizes the restore and publishes it through the room; a service failure never
   * falls back to a client replacement.
   */
  restore?(documentId: string, revision: string): Promise<HostResult<SavedState>>;
  /** Calls `onChange` whenever the document's versions change, until the returned function is called. */
  subscribe?(documentId: string, onChange: () => void): () => void;
}

/** A stored template, in the stored format, before the chain it inherits is resolved. */
export interface StoredTemplate extends SavedState {
  template: TemplateFile;
}

/** Which revision of a stored template to load. */
export interface TemplateLoadOptions extends HostCallOptions {
  /** The revision a document pins (`DocumentFile.template.revision`); without one, the latest. */
  readonly revision?: string | undefined;
}

export interface TemplateSourceAdapter {
  load: (templateId: string, options?: TemplateLoadOptions) => Promise<HostResult<StoredTemplate>>;
  /**
   * Calls `onSaved` with a template's latest saved state whenever it is saved, until the returned
   * function is called.
   */
  subscribe?(templateId: string, onSaved: (state: SavedState) => void): () => void;
}

/** A stored template as a list of templates shows it. */
export interface TemplateSummary extends SavedState {
  id: string;
  name: string | null;
  /** The id of the template it inherits from; null for one inheriting the base template. */
  parent: string | null;
}

export interface TemplateSave {
  template: TemplateFile;
  /** The revision this template was edited from. Any other stored revision fails as `conflict`. */
  baseRevision: string;
}

/** A saved revision of a template. */
export interface TemplateVersion extends SavedState {
  /** When it was saved: an ISO 8601 date and time. */
  savedAt: string;
  /** The id of the person who saved it, when the host knows. */
  author: string | null;
}

/**
 * The templates a host keeps, which a template workspace lists, opens, saves, creates and removes.
 * A copy is a new template made from another's settings; a restore saves an old revision's settings
 * as the newest, read with `load(id, { revision })`.
 */
export interface TemplateStoreAdapter extends TemplateSourceAdapter {
  /** The stored templates, at their latest revisions. */
  list(options?: HostCallOptions): Promise<HostResult<TemplateSummary[]>>;
  /** Saves new settings and returns the new saved state. */
  save(templateId: string, save: TemplateSave): Promise<HostResult<SavedState>>;
  /** Stores a new template under its own id; fails as `conflict` when the id is taken. */
  create(template: TemplateFile): Promise<HostResult<SavedState>>;
  /** Removes a template and its revisions; fails as `denied` when another template inherits it. */
  remove(templateId: string): Promise<HostResult<null>>;
  /** A template's saved revisions, newest first; without it the workspace shows no history. */
  versions?(templateId: string, options?: HostCallOptions): Promise<HostResult<TemplateVersion[]>>;
}

/** Font faces the host serves itself, which a template's text styles name by family. */
export interface FontsAdapter {
  /**
   * Loads the faces of the font families a document's template names. Resolves once they loaded or
   * failed, or `timeout` milliseconds passed, with the families that loaded.
   */
  load(
    families: readonly string[],
    options: HostCallOptions & { readonly timeout: number },
  ): Promise<HostResult<readonly string[]>>;
  /**
   * Under Pretext layout: the faces of these families, as files, for the widths and the drawn
   * pages alike. Asked again for each family a document names later.
   */
  files?: (
    families: readonly string[],
    options?: HostCallOptions,
  ) => Promise<HostResult<FontFiles>>;
  /** Under Pretext layout: the shaper the widths come from, asked once per editor. */
  shaper?: (options?: HostCallOptions) => Promise<HostResult<FontShaper>>;
  /**
   * Under Pretext layout: told the characters no served face draws, each once, with the scripts
   * they are written in, so the host can serve a face for them (`files` is asked again for a
   * family a later change names). Until then each takes a fixed box, and a script whose letters
   * join, such as Arabic, shows them apart.
   */
  unserved?(report: UnservedCharacters): void;
}

/** Characters no served face draws, as the editor tells them to its fonts adapter. */
export interface UnservedCharacters {
  /** The characters, each told once, in the order they were found. */
  readonly characters: string;
  /** The Unicode scripts they are written in, such as `Arabic` or `Common`, in order of first use. */
  readonly scripts: readonly string[];
}

/** Code a URL names, such as a file of a repository with the lines its fragment names. */
export interface ResolvedCode {
  code: string;
  /** Its language, such as `typescript`, when the host knows it. */
  language?: string | undefined;
  /** The number of the source's first line the code holds. Defaults to 1. */
  startLine?: number | undefined;
}

/** Where linked code comes from. */
export interface CodeSourceAdapter {
  /** The code a URL names, such as `https://example.com/repo/main.ts#L10-L20`. */
  resolve(url: string, options?: HostCallOptions): Promise<HostResult<ResolvedCode>>;
}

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
  run(request: ScriptRunRequest, options?: HostCallOptions): Promise<HostResult<ScriptRunOutput>>;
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

/** A citation of another document, or of a target in it, that a host found. */
export interface ExternalReference {
  /** The reference type, such as `external-document`. */
  refType: string;
  /** What the citation records of the document cited. */
  baseline: ReferenceBaseline;
  /** How a picker names it. */
  label: string;
  /** More on it, on a second line of the picker's row. */
  description?: string | undefined;
  /** The address of an image that stands for it on the picker's row, such as its kind's icon. */
  icon?: string | undefined;
}

/** Where references to other documents come from. */
export interface ReferenceSourceAdapter {
  /** The citations whose document or target matches the query. */
  search(query: string, options?: HostCallOptions): Promise<HostResult<ExternalReference[]>>;
  /**
   * Each citation, by the document and target it names, as the host has it now, in the order
   * given; null for one whose document or target cannot be found, `broken` for one whose document
   * the reader can read but no longer holds the target, and `no-access` for one the reader may not
   * read.
   */
  resolve?(
    citations: readonly { documentId: string; targetId: string | null }[],
    options?: HostCallOptions,
  ): Promise<HostResult<(ReferenceBaseline | null | 'broken' | 'no-access')[]>>;
  /**
   * The targets a reference may cite in a document, by the document's id: its headings, figures,
   * tables, code blocks and equations, in reading order, each as a citation records it.
   */
  targets?(
    documentId: string,
    options?: HostCallOptions,
  ): Promise<HostResult<ReferenceTargetBaseline[]>>;
  /**
   * The address a printed citation links to, such as the cited document in the host; null leaves
   * it unlinked. Called while a snapshot is made, so it answers at once.
   */
  href?(citation: { refType: string; baseline: ReferenceBaseline }): string | null;
}

/** What an embed shows: content the host keeps elsewhere, by its kind and the host's id for it. */
export interface EmbedSource {
  /** The host's kind of content, such as `data-set`. */
  kind: string;
  /** The host's id of the content within its kind. */
  source: string;
}

/** An embedded content's state as the host has it now: the state's id and the content's name. */
export interface EmbedSnapshot {
  /** The host's id of this state of the content, such as a revision. */
  snapshot: string;
  /** How the editor names the content. */
  label: string;
}

/** An embedded content's state, with what it holds as stored content. */
export interface EmbedContent extends EmbedSnapshot {
  content: StoredContent;
}

/** Where embedded content comes from: content the host keeps, shown in the document locked. */
export interface EmbedSourceAdapter {
  /** The kinds of content the host embeds; an embed of another kind is pasted as its content. */
  readonly kinds: readonly string[];
  /**
   * Each embed's content state as the host has it now, in the order given; null for content that
   * is gone, and `no-access` for content the reader may not read.
   */
  resolve(
    embeds: readonly EmbedSource[],
    options?: HostCallOptions,
  ): Promise<HostResult<(EmbedSnapshot | null | 'no-access')[]>>;
  /** An embed's content as it is now. */
  load(embed: EmbedSource, options?: HostCallOptions): Promise<HostResult<EmbedContent>>;
}

/** The glossary abbreviations cite. */
export interface GlossaryAdapter {
  /** The entries whose abbreviation or expansion matches the query. */
  search(query: string, options?: HostCallOptions): Promise<HostResult<GlossaryEntry[]>>;
  /** Adds an entry, returning it with the id the host gave it. */
  create(entry: { abbreviation: string; expansion: string }): Promise<HostResult<GlossaryEntry>>;
  /** The entries with these ids as they are now, to refresh a document's abbreviations. */
  resolve(ids: readonly string[], options?: HostCallOptions): Promise<HostResult<GlossaryEntry[]>>;
}

/**
 * Opens the addresses the document's links lead to. The editor never lets the browser follow a link
 * in place of the host's page: it hands each address it opens here instead.
 */
export interface LinkAdapter {
  /**
   * Opens a web, mail or telephone address (`http`, `https`, `mailto` or `tel`), as the host
   * chooses, such as in a new tab or in its own view of an address it serves. `event` is the click
   * that asked for it, with its keys, or null when the reader chose Open link from a menu.
   */
  open(address: string, event: MouseEvent | null): void;
}

export type FeedbackTone = 'info' | 'success' | 'warning' | 'error';

export interface FeedbackAdapter {
  /** Shows the reader a transient message, such as a failed save. */
  notify(message: { tone: FeedbackTone; text: string }): void;
}

export interface TelemetryAdapter {
  /** Records a named duration, such as the time from mount to first paint. */
  measure(name: string, durationMs: number, attributes?: Readonly<Record<string, string>>): void;
  /** Records a named count, such as the blocks a layout measured. */
  count?:
    | ((name: string, value: number, attributes?: Readonly<Record<string, string>>) => void)
    | undefined;
}

/** A variable a writer may insert, by its key, with the name the insert menu shows. */
export interface VariableEntry {
  readonly key: string;
  readonly label: string;
}

/**
 * The values of the variables the host knows, such as `document.name`, for the editor to show in
 * page headers and footers and in the text. The editor gives `page.current`, `page.total` and
 * `date.current` itself.
 */
export interface VariablesAdapter {
  /** A variable's text; null or undefined shows none. */
  value(key: string): string | null | undefined;
  /** Calls `onChange` whenever a value may have changed, until the returned function is called. */
  subscribe?(onChange: () => void): () => void;
  /** The host's variables a writer may insert, which the variable menu lists after the editor's own. */
  catalog?: () => readonly VariableEntry[];
}

/**
 * Everything the editor needs from its host. Identity, permissions and the document store are
 * required; the rest are optional and leave their features off when absent.
 */
export interface EditorHost {
  identity: IdentityAdapter;
  permissions: PermissionsAdapter;
  documents: DocumentStoreAdapter;
  templates?: TemplateSourceAdapter | undefined;
  assets?: AssetAdapter | undefined;
  diagrams?: DiagramAdapter | undefined;
  fonts?: FontsAdapter | undefined;
  codeSource?: CodeSourceAdapter | undefined;
  references?: ReferenceSourceAdapter | undefined;
  embeds?: EmbedSourceAdapter | undefined;
  glossary?: GlossaryAdapter | undefined;
  scripts?: ScriptRunnerAdapter | undefined;
  comments?: CommentStoreAdapter | undefined;
  versions?: VersionStoreAdapter | undefined;
  feedback?: FeedbackAdapter | undefined;
  links?: LinkAdapter | undefined;
  exports?: ExportsAdapter | undefined;
  telemetry?: TelemetryAdapter | undefined;
  proofer?: ProoferAdapter | undefined;
  completion?: CompletionAdapter | undefined;
  variables?: VariablesAdapter | undefined;
  drafts?: DraftsAdapter | undefined;
  collaboration?: CollaborationAdapter | undefined;
  lifecycle?: LifecycleAdapter | undefined;
}
