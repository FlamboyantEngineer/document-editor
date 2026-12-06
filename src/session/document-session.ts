// A document session: one document, opened by id through the host, edited, and kept, with its
// status. It needs no framework; `useDocumentSession` gives it to React.

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import type { EditorState, Plugin } from 'prosemirror-state';
import type { AwarenessPresenceOptions } from '../collab/awareness.js';
import type { ConnectionGate, ConnectionPhase } from '../collab/connection.js';
import type { EditorHost, SavedState } from '../host/adapters.js';
import type { EditingMode, EditorCapabilities } from '../host/capabilities.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import type { SessionLabels } from './draft-report.js';
import type { DraftOffer } from './drafts.js';
import type { MergeConflict } from './merge.js';
import type { MergeChoice } from './merge-conflicts.js';
import { createRoomSession } from './room-session.js';
import type { SessionStatusStore } from './status.js';
import { createStoreSession } from './store-session.js';
import type { ValueStore } from './value-store.js';

/**
 * How a session keeps its document: through the host's document store, or in the document's
 * shared room (`host.collaboration`), where every writer edits the same document at once.
 */
export type SessionMode = 'store' | 'room';

/** A new editor state, or an update of the current one, as the editor commits them. */
export type SessionStateUpdate = EditorState | ((state: EditorState) => EditorState);

/** What a session's editor state is made with. */
export interface SessionStateContext {
  /** The document's resolved template as it is now. */
  template: () => TemplateFile;
  /** The reader, whom new elements are attributed to. */
  author: () => string | null;
  /**
   * In room mode, the plugins that keep the state and the room the same. The state runs them after
   * its own, with no undo history of its own: the room's binding keeps the reader's undo.
   */
  room?: { readonly plugins: readonly Plugin[] } | undefined;
}

export interface DocumentSessionOptions {
  host: EditorHost;
  documentId: string;
  mode: SessionMode;
  /** Independent field within the shared room; room mode only. */
  fieldKey?: string | undefined;
  /** The schema documents are read with. Defaults to `createDocumentSchema()`. */
  schema?: Schema | undefined;
  /**
   * Makes the editor state for a loaded document. Defaults to the document's editing plugins
   * (`createDocumentEditing`); in room mode it must run the context's `room` plugins.
   */
  createState?: ((doc: ProseMirrorNode, context: SessionStateContext) => EditorState) | undefined;
  /** How long after the last change store mode saves, in milliseconds. Defaults to 1000. */
  autosaveDelay?: number | undefined;
  /**
   * How long after the last change the unsaved content is kept as a draft through the host's
   * `drafts` adapter, in milliseconds. Defaults to 300.
   */
  draftDelay?: number | undefined;
  /** Closes the session, aborting what it is loading. */
  signal?: AbortSignal | undefined;
  /** The texts the session tells the reader through the host's feedback. */
  labels?: Partial<SessionLabels> | undefined;
  /**
   * Told each time the room refused one of the reader's changes for its merge with the others'
   * and the editor took the room's content again; room mode only (DOCE-SESSION-3.11).
   */
  onRoomReload?: ((reload: RoomReloadNotice) => void) | undefined;
  /**
   * How the room's presence tells the reader's own input (`isReader`), and whether their caret is
   * shared from the start (`placed`); room mode only (DOCE-SESSION-3.9).
   */
  presence?: Pick<AwarenessPresenceOptions, 'isReader' | 'placed'> | undefined;
}

/**
 * A room refused one of the reader's changes for its merge with another writer's, and the editor
 * took the room's content again (DOCE-SESSION-3.11).
 */
export interface RoomReloadNotice {
  /** Why the room refused it, such as `conflict`. */
  readonly reason: string;
  /** The reader's document as the editor showed it before, for a host to offer back. */
  readonly previous: ProseMirrorNode;
}

/** The document a session shows, once loaded. */
export interface SessionDocument {
  readonly state: EditorState;
  /** The document's template, resolved, at the revision the document pins. */
  readonly template: TemplateFile;
  /** The template the document pins, or null for the base template. */
  readonly pin: TemplatePin | null;
  /**
   * The latest saved state of the pinned template when it is newer than the pinned revision, so
   * the reader may move the document to it; null otherwise.
   */
  readonly templateUpdate: SavedState | null;
  readonly capabilities: EditorCapabilities;
  readonly editingMode: EditingMode;
}

/** A room connection's phase, and what the reader may do in it (`connectionGate`). */
export interface SessionConnection {
  readonly phase: ConnectionPhase;
  readonly gate: ConnectionGate;
}

/** One open document. */
export interface DocumentSession {
  readonly documentId: string;
  readonly mode: SessionMode;
  /**
   * The reader, whom the editor attributes their changes and suggestions to: the host's current
   * person (DOCE-SESSION-1.6).
   */
  readonly author: string | null;
  readonly status: SessionStatusStore;
  /** The document, its template and the reader's capabilities; null until loaded. */
  readonly document: ValueStore<SessionDocument | null>;
  /** Resolves true once the document is loaded, or false when loading failed or was aborted. */
  readonly ready: Promise<boolean>;
  /**
   * A draft kept from an earlier visit with content the store does not hold, offered once the
   * document loads until it is restored or discarded; null for none (DOCE-SESSION-6).
   */
  readonly draft: ValueStore<DraftOffer | null>;
  /**
   * Shows the offered draft in place of the stored content, as a change to save against the
   * revision it was edited from; resolves false when there is none or it cannot be read.
   */
  restoreDraft(): Promise<boolean>;
  /** Removes the offered draft, keeping the stored content. */
  discardDraft(): void;
  /**
   * The blocks both the reader and another writer changed, which wait for the reader to settle
   * them before the document saves again; empty when there are none.
   */
  readonly conflicts: ValueStore<readonly MergeConflict[]>;
  /**
   * In room mode, where the room connection is and what it lets the reader do, for a connection
   * status; always null in store mode (DOCE-SESSION-3.8).
   */
  readonly connection: ValueStore<SessionConnection | null>;
  /**
   * The last time the room refused one of the reader's changes for its merge and the editor took
   * the room's content again; null until then, and always in store mode (DOCE-SESSION-3.11).
   */
  readonly reloads: ValueStore<RoomReloadNotice | null>;
  /** Commits an editor state: the editor's `onStateChange`. */
  update: (update: SessionStateUpdate) => void;
  /** Pins another template, or another revision of it, which is then a change to save. */
  setTemplate(pin: TemplatePin | null): Promise<boolean>;
  /** Settles one of `conflicts` by the reader's choice, by its block's element id. */
  resolveConflict(id: string, choice: MergeChoice): Promise<void>;
  /** Keeps the document's changes now, and resolves once they are kept or failed. */
  save(): Promise<void>;
  /**
   * Steps away from the live document, as a historical view does: keeps what is unsaved, then in
   * room mode leaves the shared room, so no binding, presence or pending write is left there. The
   * document stays as it was until `resume`. A room that cannot keep pending changes stays joined
   * and rejects the suspension so the reader can retry.
   */
  suspend(): Promise<void>;
  /**
   * Comes back after `suspend`: in room mode reloads the document from its shared room and joins
   * it again; resolves false when that fails. Does nothing when the session is not suspended.
   */
  resume(): Promise<boolean>;
  /**
   * Keeps what is unsaved as an automatic save does, before the page goes away; resolves true
   * once nothing is left unsaved.
   */
  flush(): Promise<boolean>;
  /** Whether the document has changes that are not kept yet, for an unsaved-changes guard. */
  hasUnsavedChanges(): boolean;
  /**
   * Adds a commit of edits the editor holds outside the document, such as a caption being typed
   * in place, which the session runs before it saves, flushes, takes a version or merges another
   * writer's save; returns its release (DOCE-SESSION-2.6). The editor holds one for itself.
   */
  holdPendingEdits(commit: () => void): () => void;
  /** Stops following the host and stops saving. */
  close(): void;
}

/** Opens a document by id in the mode given (DOCE-SESSION-3). */
export function createDocumentSession(options: DocumentSessionOptions): DocumentSession {
  return options.mode === 'room' ? createRoomSession(options) : createStoreSession(options);
}
