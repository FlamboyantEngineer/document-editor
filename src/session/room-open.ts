// Opening a document in its shared room: the reader's room draft, the connection through the host's
// collaboration adapter, its first sync, and the room's shared document bound for the session. The
// binding, and with it the realtime library, loads only now (DOCE-SESSION-3.1).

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
import type { RoomBinding, SharedConnection } from './room-binding.js';
import { roomRefusal } from './room-status.js';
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

// Waits for the connection's first sync: null once it synced, or why it did not.
async function firstSync(connection: RoomConnection, signal: AbortSignal) {
  if (signal.aborted) return ABORTED;
  let abort = doNothing;
  const aborted = new Promise<void>((resolve) => {
    abort = resolve;
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    await Promise.race([connection.whenSynced, aborted]);
  } catch {
    return roomRefusal(connection.state()) ?? failure('denied', 'The room refused the connection.');
  } finally {
    signal.removeEventListener('abort', abort);
  }
  return signal.aborted ? ABORTED : null;
}

/**
 * Connects the document's room and binds its shared document once it synced, or at once when the
 * reader has a room draft to start from, unless `skipDraft`. `onConnected` runs when the connection
 * is made.
 */
export async function openRoom(
  host: EditorHost,
  {
    documentId,
    schema,
    signal,
    skipDraft = false,
    fieldKey,
    reader,
  }: {
    documentId: string;
    schema: Schema;
    signal: AbortSignal;
    skipDraft?: boolean;
    fieldKey?: string | undefined;
    reader?: Pick<AwarenessPresenceOptions, 'isReader' | 'placed'> | undefined;
  },
  onConnected: () => void,
): Promise<HostResult<OpenedRoom>> {
  const collaboration = host.collaboration;
  if (!collaboration) return { ok: false, error: failure('unavailable', 'No shared rooms.') };
  // A draft of another generation is merged in once the room synced (DOCE-SESSION-6.10).
  const kept = skipDraft
    ? { ok: true as const, value: undefined }
    : await roomDraft(host, documentId);
  if (signal.aborted) return { ok: false, error: ABORTED };
  if (!kept.ok) return kept;
  const draft = kept.value;
  const [connected, capabilities, { bindRoom, isSharedConnection }] = await Promise.all([
    hostResult(() => collaboration.connect(documentId, { signal, draft })),
    loadCapabilities(host, documentId),
    import('./room-binding.js'),
  ]);
  if (!connected.ok) return connected;
  const connection = connected.value;
  if (!isSharedConnection(connection)) {
    connection.close();
    return { ok: false, error: failure('unavailable', 'The room holds no shared document.') };
  }
  let error: HostError | null = signal.aborted ? ABORTED : null;
  if (!error) onConnected();
  if (!error && !draft) error = await firstSync(connection, signal);
  if (error) {
    connection.close();
    return { ok: false, error };
  }
  const unreadable = createValueStore<HostError | null>(null);
  const rebind = (doc: Doc) =>
    bindRoom(doc, {
      schema,
      fieldKey,
      isRemoteOrigin: (origin) => connection.isRemoteOrigin(origin),
      mayEdit: () => capabilities.edit,
      awareness: connection.awareness,
      presence: { ...reader, user: presenceUser(host), lifecycle: host.lifecycle },
      onUnreadable: (error) => unreadable.set(roomFailure(error)),
    });
  const binding = rebind(connection.doc);
  const opened = {
    connection,
    binding,
    rebind,
    capabilities,
    draft: draft ?? null,
    unreadable,
    reloading: createValueStore(false),
    refusedTyping: { pending: [], restored: new Set<string>() },
  };
  return { ok: true, value: opened };
}

/**
 * Resolves true once the room stored every local change made so far, or, when the connection is
 * lost or closed first, whether the room had confirmed them all.
 */
export async function whenKept(connection: RoomConnection): Promise<boolean> {
  const now = connection.state();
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
    return await Promise.race([disconnected, stored.then((result) => result.ok && result.value)]);
  } finally {
    stop();
  }
}
