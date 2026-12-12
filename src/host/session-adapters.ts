// The adapters a document session reaches beyond the document store: drafts kept through reloads,
// shared rooms for room mode, and the page's lifecycle.

import type { DocumentFile } from '../model/format/document-format.js';
import type { MergeConflict } from '../session/merge.js';
import type { HostCallOptions, HostResult } from './adapters.js';

/**
 * Unsaved work the editor keeps for a document so a reload or a crash does not lose it: in store
 * mode, the content not yet saved and the revision it was edited from; in room mode, the shared
 * document's state and the changes the room has not confirmed, for the room's generation.
 */
export type DocumentDraft =
  | {
      mode: 'store';
      content: DocumentFile;
      baseRevision: string;
      /** Unsettled block and section choices, including deletions hidden by the displayed merge. */
      conflicts?: readonly MergeConflict[];
      /** When it was kept: an ISO 8601 date and time. */
      savedAt: string;
    }
  | {
      mode: 'room';
      /** Unversioned drafts predate saved access and pending choices. */
      version?: 2;
      /** The last access granted by the room, carried across offline visits. */
      access?: 'read-only' | 'read-write';
      /** Unsettled choices and the locations of edited blocks removed from the room. */
      conflicts?: readonly MergeConflict[];
      placements?: DocumentFile | null;
      /** The room generation the state belongs to, or null when the room named none. */
      generation: string | null;
      /** The shared document's state, encoded as one update. */
      state: Uint8Array;
      /**
       * The local changes the room had not confirmed, one update for each, oldest first; empty for
       * none. Kept apart, so the room takes each that merges and refuses only one that does not.
       */
      unconfirmed: readonly Uint8Array[];
      /**
       * The last state the room had confirmed all of, encoded as one update, or null when none is
       * known: after a new generation, what `state` holds beyond it is merged into the new one.
       */
      confirmed: Uint8Array | null;
      savedAt: string;
    };

/**
 * Where the editor keeps drafts, such as the browser's indexed storage, which the editor never
 * touches itself. A document has at most one draft per mode.
 */
export interface DraftsAdapter {
  get: (
    documentId: string,
    mode: DocumentDraft['mode'],
  ) => Promise<HostResult<DocumentDraft | null>>;
  /** Keeps a draft, in place of the document's earlier draft in the same mode. */
  put: (documentId: string, draft: DocumentDraft) => Promise<HostResult<null>>;
  clear: (documentId: string, mode: DocumentDraft['mode']) => Promise<HostResult<null>>;
}

/**
 * A room connection's state, shaped like a collaboration-tools provider's, so a host can pass that
 * provider's state as it is.
 */
export interface RoomState {
  status: 'connecting' | 'connected' | 'disconnected';
  /** `pending` until the room grants access on the current connection. */
  access: 'pending' | 'read-write' | 'read-only';
  /** Whether the current connection has completed its first sync. */
  synced: boolean;
  /** Whether the room has not yet confirmed some local change. */
  hasUnconfirmedChanges: boolean;
  /** The room's reason for refusing the connection, or null. */
  refusal: string | null;
  /** The room's generation, when it refused the document for holding another one, or null. */
  roomGeneration: string | null;
  /** Whether the room has stored its changes, as it last said, or null before it said. */
  saveStatus: 'saved' | 'unsaved' | 'saving' | 'retrying' | null;
}

/**
 * Who made a change to a shared document, as Yjs records it on the change's transaction: the
 * editor's own origin, its undo manager, a room provider or a host's own. Origins are compared by
 * identity; an origin of another kind reads as null.
 */
export type RoomOrigin = WeakKey | string | number | null;

/**
 * A document's shared room, connected: shaped as collaboration-tools' room provider, which a
 * collaboration adapter may return as it is. `Doc` is a Y.Doc of `@y/y` and `Awareness` its
 * awareness; the library's `./collab` entry names them, so the host contract never loads the
 * realtime library. The editor waits for the first sync through `getState` and `subscribe`.
 */
export interface RoomConnection<Doc = unknown, Awareness = unknown> {
  /** The shared document; after a reload (`onReload`), the one that holds the room's content. */
  readonly doc: Doc;
  readonly awareness: Awareness;
  getState: () => RoomState;
  /** Calls `listener` whenever the state changes, until the returned function is called. */
  subscribe: (listener: (state: RoomState) => void) => () => void;
  /**
   * Resolves true once the room has stored every local change made so far, or false when the
   * connection is refused or destroyed first.
   */
  whenStored: () => Promise<boolean>;
  /** Whether a change with this origin came from the room rather than from this editor. */
  isRemoteOrigin: (origin: RoomOrigin) => boolean;
  /** The local changes the room has not confirmed, one update for each, oldest first. */
  getUnconfirmedUpdates: () => Uint8Array[];
  /**
   * Calls `onReload` each time the room refused a local change for its merge with the others' and
   * the connection, still open, replaced its document with one holding the room's content
   * (DOCE-COLLAB-7.4); until the returned function is called. Left out, a connection never reloads.
   */
  onReload?: (onReload: (reload: RoomReload<Doc>) => void) => () => void;
  /** Ends the connection and frees what it holds; again, it does nothing. */
  destroy: () => void;
}

/**
 * A room connection's reload, shaped like a collaboration-tools provider's: why the room refused
 * the change (`conflict`), the document now holding the room's content and the one it replaced.
 */
export interface RoomReload<Doc = unknown> {
  reason: string;
  doc: Doc;
  previous: Doc;
  /**
   * The insertions of `previous` the room refused, as collaboration-tools' provider names them (a
   * Yjs id set), when the connection knows them: the editor writes the text its writer typed in
   * their own pending insertion there again (DOCE-SESSION-3.11).
   */
  refused?: unknown;
}

/** What a room connection starts from: a draft's state and unconfirmed changes. */
export interface RoomConnectOptions extends HostCallOptions {
  /**
   * A room-mode draft (DraftsAdapter) to start from: the host applies its state to the new
   * document and hands its unconfirmed changes to the connection to send again.
   */
  draft?: Extract<DocumentDraft, { mode: 'room' }> | undefined;
}

/** Connects documents to their shared rooms, for room mode. */
export interface CollaborationAdapter<Doc = unknown, Awareness = unknown> {
  connect: (
    documentId: string,
    options?: RoomConnectOptions,
  ) => Promise<HostResult<RoomConnection<Doc, Awareness>>>;
}

/** A change in the page's lifecycle that the editor saves or pauses on. */
export type LifecycleEvent = 'hidden' | 'visible' | 'leaving';

/** The page's lifecycle, such as the document's visibility and its `pagehide` event. */
export interface LifecycleAdapter {
  /** Calls `listener` with each lifecycle change, until the returned function is called. */
  subscribe: (listener: (event: LifecycleEvent) => void) => () => void;
}
