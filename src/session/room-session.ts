// A room-mode session: the document opened in its shared room through the host's collaboration
// adapter and kept by the room, which every writer edits at once. The session never saves the
// document itself: its status follows the room's, and saving waits for the room to store it.

import type { Doc } from '@y/y';
import type { Schema } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { AwarenessPresenceOptions } from '../collab/awareness.js';
import { hostResult } from '../host/host-result.js';
import type { TemplatePin } from '../model/format/template-format.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import type { DocumentSession, SessionOptions } from './document-session.js';
import type { DraftOffer } from './drafts.js';
import { samePin } from './open-document.js';
import type { RoomBinding } from './room-binding.js';
import { createRoomDrafts } from './room-drafts.js';
import { failRoomOpen, followRoom, leaveRoom, mayRepairRoom, mayWriteRoom } from './room-follow.js';
import { type OpenedRoom, openRoom, type RoomDraft, roomFailure, whenKept } from './room-open.js';
import { CONNECTING, createRoomPause, trackRoomOpening } from './room-pause.js';
import { readOpening, refusedDraft } from './room-read.js';
import { reloadRoom } from './room-reload.js';
import { roomRefusal } from './room-status.js';
import { roomSetTemplate } from './room-template.js';
import { roomUpdate } from './room-update.js';
import { followSession } from './session-follow.js';
import { createSessionStores, type SessionStores } from './store-session.js';
import { createValueStore } from './value-store.js';

/** Options for opening a shared room. */
export interface RoomSessionOptions extends SessionOptions {
  /** Independent field within the shared room. */
  fieldKey?: string | undefined;
  /**
   * How the room's presence tells the reader's own input (`isReader`), and whether their caret is
   * shared from the start (`placed`); room mode only (DOCE-SESSION-3.9).
   */
  presence?: Pick<AwarenessPresenceOptions, 'isReader' | 'placed'> | undefined;
}

// Room mode opens on its draft by itself, so it offers none to restore.
const NO_DRAFT_OFFER: Pick<DocumentSession, 'draft' | 'restoreDraft' | 'discardDraft'> = {
  draft: createValueStore<DraftOffer | null>(null),
  restoreDraft: () => Promise.resolve(false),
  discardDraft: () => undefined,
};

// What a room session runs on: its stores, its drafts and the room it is connected to now.
export interface RoomRun {
  options: RoomSessionOptions & { schema: Schema };
  signal: AbortSignal;
  stores: SessionStores;
  drafts: ReturnType<typeof createRoomDrafts>;
  follow: ReturnType<typeof followSession>;
  followPin: (binding: RoomBinding, pin: TemplatePin | null) => void;
  current: {
    takePin?: ((state: EditorState) => void) | undefined;
    recovery: RoomDraft | null;
    replaceOpening?: ((next: Promise<boolean>) => void) | undefined;
    room: OpenedRoom | null;
    opening: Promise<boolean> | null;
    stops: (() => void)[];
    stopPin: () => void;
  };
}

// How the session opens its room: first on the reader's draft, if any; again without it, merging
// a draft of an older generation in (`merged`), or after a refusal for the reader's rights.
interface RoomOpening {
  merged: RoomDraft | null;
  skipDraft: boolean;
}
const FIRST_OPENING: RoomOpening = { merged: null, skipDraft: false };

// Opens the room; on a draft of an older generation, again without it, merging it in
// (DOCE-SESSION-6.10); after a refusal for the reader's rights, again without it (`skipDraft`).
async function loadRoom(run: RoomRun, how: RoomOpening): Promise<boolean> {
  const { merged, skipDraft } = how;
  const { options, signal, stores, current } = run;
  const { host, documentId, schema } = options;
  const { status } = stores;
  const syncing = () => status.set({ ...status.get(), load: 'syncing' });
  const { fieldKey, presence: reader } = options;
  const connecting = {
    documentId,
    schema,
    signal,
    skipDraft,
    fieldKey,
    reader,
    mayEdit: (doc: Doc) => mayRepairRoom(run, doc),
    canWrite: (doc: Doc) => mayWriteRoom(run, doc),
  };
  const opened = await hostResult(() => openRoom(host, connecting, syncing));
  if (!opened.ok) {
    failRoomOpen(run, stores.document.get(), opened.error);
    return false;
  }
  const room = opened.value;
  const read = await readOpening(room, run, merged);
  // A cached template may be unavailable precisely because its generation was replaced.
  // Check again after the lookup, even if it failed, before treating that error as terminal.
  const refused = refusedDraft(room);
  if (!signal.aborted && refused) {
    current.recovery = refused;
    room.connection.destroy();
    return joinAgain(run, { merged: refused, skipDraft: true });
  }
  if (signal.aborted || !read.ok) {
    room.connection.destroy();
    if (!read.ok) failRoomOpen(run, stores.document.get(), read.error);
    return false;
  }
  const choices = read.value.choices;
  if (choices.conflicts.length) room.pausing.set(true);
  followRoom(run, room, {
    shown: read.value.document,
    reload: (reload) => reloadRoom(run, room, reload),
    reopen: (draft) => {
      current.recovery = draft;
      void joinAgain(run, { merged: draft, skipDraft: true });
    },
  });
  if (signal.aborted || current.room !== room) return false;
  run.follow.followTemplate(read.value.document.pin, read.value.saved);
  run.followPin(room.binding, room.binding.pin());
  await run.drafts.start(room, choices);
  if (signal.aborted || current.room !== room) return false;
  current.recovery = null;
  if (choices.conflicts.length) room.pausing.set(false);
  status.set({ ...status.get(), load: 'ready' });
  return true;
}

// Opens the room again; false when it could not, which fails the session unless it closed and
// leaves the room.
function joinAgain(run: RoomRun, how: RoomOpening): Promise<boolean> {
  return trackRoomOpening(run, async () => {
    const previous = run.stores.document.get();
    try {
      return await loadRoom(run, how);
    } catch (error) {
      if (!run.signal.aborted) {
        leaveRoom(run);
        failRoomOpen(run, previous, roomFailure(error));
      }
      return false;
    }
  });
}

// After the room cut the reader off for a change outside their rights, which closes the connection,
// opens the room again on a new one without the refused draft and shows what the room holds; the
// reader's document as it was goes to the last reload, so nothing they typed is lost silently
// (DOCE-SESSION-3.12). Null when the room has not refused the reader for their rights.
function rejoinRefusedRoom(run: RoomRun): Promise<boolean> | null {
  const { stores, current, signal } = run;
  const state = current.room?.connection.getState();
  if (!state || roomRefusal(state)?.kind !== 'denied') return null;
  const previous = stores.document.get()?.state.doc;
  leaveRoom(run);
  stores.connection.set(CONNECTING);
  const reason = state.refusal ?? 'denied';
  return joinAgain(run, { merged: null, skipDraft: true }).then((joined) => {
    if (joined && previous && !signal.aborted) stores.lastReload.set({ reason, previous });
    return joined;
  });
}

// Save is also Retry in the editor's status bar.
function retryRoom(run: RoomRun): Promise<boolean> | null {
  const { current, signal } = run;
  if (signal.aborted) return Promise.resolve(false);
  if (current.opening) return current.opening;
  if (current.recovery) return joinAgain(run, { merged: current.recovery, skipDraft: true });
  if (!current.room && run.stores.status.get().load === 'failed')
    return joinAgain(run, FIRST_OPENING);
  if (current.room?.retryTemplate) return current.room.retryTemplate();
  if (current.room?.draftError.get()) return run.drafts.retry(current.room);
  return rejoinRefusedRoom(run);
}

// Keep the active binding's edits before disconnecting, even when close is called from a listener.
function roomClosing(run: RoomRun, controller: AbortController, commit: () => boolean) {
  let closing = false;
  return () => {
    if (closing) return;
    closing = true;
    try {
      commit();
    } finally {
      controller.abort();
      run.follow.stop();
      run.drafts.close();
      leaveRoom(run);
    }
  };
}

/** Opens a document in its shared room (DOCE-SESSION-3.2 to 3.6). */
export function createRoomSession(options: RoomSessionOptions): DocumentSession {
  const { host, documentId } = options;
  const schema = options.schema ?? createDocumentSchema();
  const controller = new AbortController();
  const { signal } = controller;
  const stores = createSessionStores(options, 'connecting');
  stores.connection.set(CONNECTING);
  const { status, document } = stores;
  const commit = () => {
    stores.pending.commit();
    const shown = document.get();
    return !!shown && run.current.room?.binding.commit(shown.state) === true;
  };
  const flush = (pause = false) => {
    const sent = commit();
    const opened = run.current.room;
    if (pause) opened?.pausing.set(true);
    if (!sent || !opened || opened.unreadable.get() || opened.draftError.get())
      return Promise.resolve(false);
    return whenKept(opened.connection);
  };
  const follow = followSession({
    host,
    documentId,
    document,
    onLeave: () => void flush(),
    gate: () => stores.connection.get()?.gate ?? null,
  });
  const run: RoomRun = {
    options: { ...options, schema },
    signal,
    stores,
    drafts: createRoomDrafts({
      ...options,
      schema,
      stores,
      isCurrent: (room) => run.current.room === room && !signal.aborted,
      setTemplate: (pin) => roomSetTemplate(run, true)(pin),
    }),
    follow,
    followPin: (binding, pin) => {
      const room = run.current.room;
      if (room?.binding === binding && !samePin(document.get()?.pin ?? null, pin))
        reloadRoom(run, room);
    },
    current: { recovery: null, room: null, opening: null, stops: [], stopPin: () => undefined },
  };
  const pause = createRoomPause(run, flush, {
    join: () => joinAgain(run, FIRST_OPENING),
    leave: leaveRoom,
  });
  return {
    documentId,
    mode: 'room',
    get author() {
      return host.identity.currentPerson().id;
    },
    status,
    document,
    // Left to settle: a draft's blocks a new room generation changed too (DOCE-SESSION-6.10).
    conflicts: stores.conflicts,
    connection: stores.connection,
    lastReload: stores.lastReload,
    ready: joinAgain(run, FIRST_OPENING),
    update: roomUpdate(run),
    setTemplate: roomSetTemplate(run),
    // After a refusal for the reader's rights, saving is the reader asking to open the room again.
    save: () => retryRoom(run) ?? flush(),
    flush,
    ...pause,
    hasUnsavedChanges: () =>
      Boolean(
        run.current.recovery ||
        run.current.room?.connection.getState().hasUnconfirmedChanges ||
        run.current.room?.draftError.get(),
      ),
    holdPendingEdits: stores.pending.hold,
    ...NO_DRAFT_OFFER,
    resolveConflict: (id, choice) => run.drafts.resolve(run.current.room, id, choice),
    close: roomClosing(run, controller, commit),
  };
}
