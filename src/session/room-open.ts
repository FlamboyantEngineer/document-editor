// Opening a document in its shared room: the reader's room draft, the connection through the host's
// collaboration adapter, its first sync, and the room's shared document bound for the session. The
// room entry loads the binding before a connection can be made (DOCE-SESSION-3.1).

import type { Doc } from '@y/y';
import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import type { AwarenessPresenceOptions } from '../collab/awareness.js';
import type { RefusedReading } from '../collab/refused-content.js';
import type { EditorHost, HostError, HostResult } from '../host/adapters.js';
import type { EditorCapabilities } from '../host/capabilities.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentDraft, RoomConnection, RoomState } from '../host/session-adapters.js';
import { accessDrafts } from './draft-access.js';
import { failure, loadCapabilities } from './open-document.js';
import {
  bindRoom,
  isSharedConnection,
  type RoomBinding,
  type SharedConnection,
} from './room-binding.js';
import { firstSync } from './room-status.js';
import { createValueStore, type WritableStore } from './value-store.js';

/** A room-mode draft as the drafts adapter keeps it. */
export type RoomDraft = Extract<DocumentDraft, { mode: 'room' }>;

// The reader as the others in the room see them.
function presenceUser(host: EditorHost) {
  const { id, name, avatarUrl } = host.identity.currentPerson();
  return avatarUrl === undefined ? { id, name } : { id, name, avatar: avatarUrl };
}

/** A document's room, connected and bound, and what the reader may do there. */
export interface OpenedRoom {
  connection: SharedConnection;
  /** The binding to the connection's document; a reload binds its new one (`rebind`). */
  binding: RoomBinding;
  /** Binds the session to `doc`, the document a reload of the connection holds the room in. */
  rebind(doc: Doc): RoomBinding;
  capabilities: EditorCapabilities;
  /** The draft the session opened on, without waiting for the room's first sync, or null. */
  draft: RoomDraft | null;
  /** Why the editor stopped following the room: content its schema cannot read; null until then. */
  unreadable: WritableStore<HostError | null>;
  /** Whether a replacement room document is waiting for its template. */
  reloading: WritableStore<boolean>;
  /** Retry for the currently outstanding template read, cleared on publication. */
  retryTemplate?: (() => Promise<boolean>) | undefined;
  /** A pending suspension stops input before it requests the final receipt. */
  pausing: WritableStore<boolean>;
  /** While choices cannot be kept alongside edits, only settlement is allowed. */
  draftError: WritableStore<HostError | null>;
  /** The last role granted, including on an earlier connection. */
  access: RoomDraft['access'];
  /**
   * What the writer typed that the room refused (DOCE-SESSION-3.11): the readings of reloads not
   * shown yet, written again when a reload is shown, and the insertions written again so, which a
   * later reload does not write again.
   */
  refusedTyping: { pending: RefusedReading[]; restored: Set<string> };
}

/** An error as a failure of the room's: its content cannot be read, or it cannot be reached. */
export const roomFailure = <E>(error: E): HostError =>
  failure('unavailable', error instanceof Error ? error.message : undefined);

/** The room's content, or why the schema cannot read it. */
export function roomContent(binding: RoomBinding): HostResult<ProseMirrorNode | null> {
  try {
    return { ok: true, value: binding.content() };
  } catch (error) {
    return { ok: false, error: roomFailure(error) };
  }
}

// What the waits below call before they set what they really call.
const doNothing = () => {};

const ABORTED = failure('unavailable', 'The session was closed.');

// A host can keep looking up rights after the session closes. The connection must be released
// without waiting for that lookup (DOCE-SESSION-3.1).
async function openingCapabilities(loading: Promise<EditorCapabilities>, signal: AbortSignal) {
  if (signal.aborted) return null;
  let stop = doNothing;
  const closed = new Promise<null>((resolve) => {
    stop = () => resolve(null);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    return await Promise.race([loading, closed]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

// The reader's room draft of the document, kept through a reload, if any. A draft that cannot be
// read may hold changes the room never had, so the open fails rather than go on without it.
async function roomDraft(
  host: EditorHost,
  documentId: string,
): Promise<HostResult<RoomDraft | undefined>> {
  if (!host.drafts) return { ok: true, value: undefined };
  const kept = await accessDrafts(host.drafts, documentId).get('room');
  if (!kept.ok) return kept;
  return { ok: true, value: kept.value?.mode === 'room' ? kept.value : undefined };
}

interface OpenRoomOptions {
  documentId: string;
  schema: Schema;
  signal: AbortSignal;
  skipDraft?: boolean;
  fieldKey?: string | undefined;
  reader?: Pick<AwarenessPresenceOptions, 'isReader' | 'placed'> | undefined;
  mayEdit: (doc: Doc) => boolean;
  canWrite: (doc: Doc) => boolean;
}

/**
 * Connects the document's room and binds its shared document once it synced, or at once when the
 * reader has a room draft to start from, unless `skipDraft`. `onConnected` runs when the connection
 * is made.
 */
export async function openRoom(
  host: EditorHost,
  options: OpenRoomOptions,
  onConnected: () => void,
): Promise<HostResult<OpenedRoom>> {
  const { documentId, schema, signal, skipDraft, fieldKey, reader, mayEdit, canWrite } = options;
  const collaboration = host.collaboration;
  if (!collaboration) return { ok: false, error: failure('unavailable', 'No shared rooms.') };
  // A draft of another generation is merged in once the room synced (DOCE-SESSION-6.10).
  const kept = skipDraft
    ? { ok: true as const, value: undefined }
    : await roomDraft(host, documentId);
  if (signal.aborted) return { ok: false, error: ABORTED };
  if (!kept.ok) return kept;
  const draft = kept.value;
  const connecting = hostResult(() => collaboration.connect(documentId, { signal, draft }));
  const loading = loadCapabilities(host, documentId);
  const connected = await connecting;
  if (!connected.ok) return connected;
  const connection = connected.value;
  let bound = false;
  try {
    if (!isSharedConnection(connection))
      return { ok: false, error: failure('unavailable', 'The room holds no shared document.') };
    const capabilities = await openingCapabilities(loading, signal);
    if (!capabilities || signal.aborted) return { ok: false, error: ABORTED };
    onConnected();
    const error = draft ? null : await firstSync(connection, signal, ABORTED);
    if (error) return { ok: false, error };
    const unreadable = createValueStore<HostError | null>(null);
    let latest: RoomBinding | null = null;
    const rebind = (doc: Doc) => {
      const binding = bindRoom(doc, {
        schema,
        fieldKey,
        isRemoteOrigin: (origin) => connection.isRemoteOrigin(origin),
        mayEdit: () => latest === binding && mayEdit(doc),
        canWrite: () => latest === binding && canWrite(doc),
        active: () => latest === binding && !signal.aborted,
        awareness: connection.awareness,
        presence: { ...reader, user: presenceUser(host), lifecycle: host.lifecycle },
        onUnreadable: (error) => {
          if (latest === binding) unreadable.set(roomFailure(error));
        },
      });
      latest = binding;
      return binding;
    };
    const binding = rebind(connection.doc);
    bound = true;
    return {
      ok: true,
      value: {
        connection,
        binding,
        rebind,
        capabilities,
        draft: draft ?? null,
        unreadable,
        reloading: createValueStore(false),
        pausing: createValueStore(false),
        draftError: createValueStore<HostError | null>(null),
        access: draft?.access,
        refusedTyping: { pending: [], restored: new Set<string>() },
      },
    };
  } finally {
    if (!bound) connection.destroy();
  }
}

/**
 * Resolves true once the room stored every local change made so far, or, when the connection is
 * lost or closed first, whether the room had confirmed them all.
 */
export async function whenKept(connection: RoomConnection): Promise<boolean> {
  const now = connection.getState();
  if (now.status === 'disconnected') return !now.hasUnconfirmedChanges;
  let stop = doNothing;
  const disconnected = new Promise<boolean>((resolve) => {
    stop = connection.subscribe((state: RoomState) => {
      if (state.status === 'disconnected') resolve(!state.hasUnconfirmedChanges);
    });
  });
  const stored = hostResult(async () => ({
    ok: true as const,
    value: await connection.whenStored(),
  }));
  try {
    const kept = await Promise.race([
      disconnected,
      stored.then((result) => result.ok && result.value),
    ]);
    return kept && !connection.getState().hasUnconfirmedChanges;
  } finally {
    stop();
  }
}
