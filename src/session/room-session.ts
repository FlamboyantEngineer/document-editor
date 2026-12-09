// A room-mode session: the document opened in its shared room through the host's collaboration
// adapter and kept by the room, which every writer edits at once. The session never saves the
// document itself: its status follows the room's, and saving waits for the room to store it.

import type { Doc } from '@y/y';
import type { Schema } from 'prosemirror-model';
import { movedDocument } from '../engine/template-move.js';
import type { HostResult, SavedState } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { TemplatePin } from '../model/format/template-format.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { isFunction } from '../utils/value-guards.js';
import type {
  DocumentSession,
  DocumentSessionOptions,
  SessionDocument,
} from './document-session.js';
import type { DraftOffer } from './drafts.js';
import { failure, loadPinnedTemplate, samePin } from './open-document.js';
import type { RoomBinding } from './room-binding.js';
import { createRoomDrafts } from './room-drafts.js';
import { followRoom, leaveRoom, mayRepairRoom, readConnection } from './room-follow.js';
import {
  type OpenedRoom,
  openRoom,
  roomContent,
  type RoomDraft,
  roomFailure,
  whenKept,
} from './room-open.js';
import { CONNECTING, createRoomPause } from './room-pause.js';
import { reloadRoom } from './room-reload.js';
import { keepRoomSelection } from './room-selection.js';
import { roomRefusal } from './room-status.js';
import { followSession, withCapabilities } from './session-follow.js';
import { createSessionStores, defaultState, type SessionStores } from './store-session.js';
import { changeTemplate, type TemplateCommit } from './template-change.js';
import { createValueStore } from './value-store.js';

// Room mode opens on its draft by itself, so it offers none to restore.
const NO_DRAFT_OFFER: Pick<DocumentSession, 'draft' | 'restoreDraft' | 'discardDraft'> = {
  draft: createValueStore<DraftOffer | null>(null),
  restoreDraft: () => Promise.resolve(false),
  discardDraft: () => undefined,
};

// The document the room holds, read for the editor with the room's plugins.
async function readRoom(
  room: OpenedRoom,
  options: DocumentSessionOptions & { schema: Schema; stores: SessionStores; signal: AbortSignal },
): Promise<HostResult<{ document: SessionDocument; saved: SavedState | null }>> {
  const { connection, capabilities } = room;
  const shared = connection.doc;
  if (room.binding.shared !== shared) room.binding = room.rebind(shared);
  const { binding } = room;
  const pin = binding.pin();
  const template = await hostResult(() => loadPinnedTemplate(options.host, pin, options.signal));
  if (!options.signal.aborted && (shared !== connection.doc || !samePin(pin, binding.pin()))) {
    return readRoom(room, options);
  }
  if (!template.ok) return template;
  const content = roomContent(binding);
  if (!content.ok) return content;
  const doc = content.value ?? options.schema.topNodeType.createAndFill();
  if (!doc) throw new Error('The schema cannot make an empty document.');
  const create = options.createState ?? defaultState(options.schema);
  const state = options.stores.withTemplate(template.value.template, () =>
    create(doc, { ...options.stores.context, room: { plugins: binding.plugins } }),
  );
  const shown = { state, template: template.value.template, pin, templateUpdate: null };
  const cached = room.draft !== null;
  const { gate } = readConnection(connection.getState(), { cached, hasSynced: !cached });
  const document: SessionDocument = withCapabilities(
    { ...shown, capabilities, editingMode: 'read' },
    capabilities,
    gate,
  );
  return { ok: true, value: { document, saved: template.value.saved } };
}

// What a room session runs on: its stores, its drafts and the room it is connected to now.
export interface RoomRun {
  options: DocumentSessionOptions & { schema: Schema };
  signal: AbortSignal;
  stores: SessionStores;
  drafts: ReturnType<typeof createRoomDrafts>;
  follow: ReturnType<typeof followSession>;
  showPin: (
    pin: TemplatePin | null,
    binding: RoomBinding,
    commit?: TemplateCommit,
  ) => Promise<HostResult<null>>;
  current: { room: OpenedRoom | null; stops: (() => void)[]; stopPin: () => void };
}

// A room the session left takes nothing the reader does.
const LEFT = { editable: false, locked: true };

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
  };
  const opened = await hostResult(() => openRoom(host, connecting, syncing));
  const opening = { ...options, stores, signal };
  const read = opened.ok
    ? await hostResult(async () => {
        const room = opened.value;
        let latest = await readRoom(room, opening);
        // The connection can replace its document again before the completed read is published.
        while (!signal.aborted && room.binding.shared !== room.connection.doc)
          latest = await readRoom(room, opening);
        return latest;
      })
    : opened;
  if (signal.aborted || !opened.ok || !read.ok) {
    if (opened.ok) opened.value.connection.destroy();
    if (!signal.aborted) {
      status.set({ ...status.get(), load: 'failed', error: read.ok ? null : read.error });
    }
    return false;
  }
  const room = opened.value;
  followRoom(run, room, {
    shown: read.value.document,
    reload: (reload) => reloadRoom(run, room, reload),
    reopen: (draft) => void joinAgain(run, { merged: draft, skipDraft: true }),
  });
  if (signal.aborted || current.room !== room) return false;
  run.follow.followTemplate(read.value.document.pin, read.value.saved);
  const pin = room.binding.pin();
  if (!samePin(pin, read.value.document.pin)) await run.showPin(pin, room.binding);
  await run.drafts.start(room, merged);
  if (signal.aborted || current.room !== room) return false;
  status.set({ ...status.get(), load: 'ready' });
  return true;
}

// Opens the room again; false when it could not, which fails the session unless it closed and
// leaves the room.
async function joinAgain(run: RoomRun, how: RoomOpening): Promise<boolean> {
  const { status, document, connection } = run.stores;
  const previous = document.get();
  try {
    return await loadRoom(run, how);
  } catch (error) {
    if (!run.signal.aborted) {
      leaveRoom(run);
      // The document stays in view, but nothing the reader does reaches a room the session left.
      document.set(previous && withCapabilities(previous, previous.capabilities, LEFT));
      connection.set(CONNECTING);
      status.set({ ...status.get(), load: 'failed', error: roomFailure(error) });
    }
    return false;
  }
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

// With no editor bound nothing keeps the state and the room the same: the change is made on what
// the room holds by then and written there, or the editor that binds next would take the room's
// content over it. A whole state was made from what the session showed, so it is written only
// while the room still holds that, never over what the others changed since.
function roomUpdate(run: RoomRun): DocumentSession['update'] {
  const { document } = run.stores;
  return (update) => {
    const shown = document.get();
    if (!shown) return;
    const binding = run.current.room?.binding;
    const held = binding?.held(shown.state) ?? shown.state;
    const whole = !isFunction(update);
    const state = whole ? update : update(held);
    if (state === shown.state) return;
    if (state.doc !== held.doc && (!whole || held === shown.state)) binding?.write(state);
    document.set({ ...shown, state });
  };
}

function roomSetTemplate(run: RoomRun): DocumentSession['setTemplate'] {
  const { stores } = run;
  const allowed = () => stores.document.get()?.editingMode === 'edit';
  return (requestedPin) => {
    const binding = run.current.room?.binding;
    if (!binding || !allowed()) {
      const error = binding
        ? failure('denied', 'The reader may not change the template.')
        : failure('unavailable', 'The room is not open.');
      return Promise.resolve({ ok: false, error });
    }
    // The pin and the content moved to the template reach the room in one change.
    const pin = requestedPin ? { ...requestedPin } : null;
    return run.showPin(pin, binding, {
      allowed,
      apply: (template) =>
        stores.withTemplate(template, () => {
          binding.setPin(pin, (held) => movedDocument(held, template));
          const shown = stores.document.get();
          if (!shown) return undefined;
          const held = binding.held(shown.state);
          return held === shown.state ? held : keepRoomSelection(held, shown.state.selection);
        }),
    });
  };
}

// Keep the active binding's edits before disconnecting, even when close is called from a listener.
function roomClosing(run: RoomRun, controller: AbortController, commit: () => void) {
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
export function createRoomSession(options: DocumentSessionOptions): DocumentSession {
  const { host, documentId } = options;
  const schema = options.schema ?? createDocumentSchema();
  const controller = new AbortController();
  const { signal } = controller;
  const stores = createSessionStores(options, 'connecting');
  stores.connection.set(CONNECTING);
  const { status, document } = stores;
  const commit = () => {
    const shown = document.get();
    if (shown) run.current.room?.binding.flush(shown.state);
    stores.pending.commit();
  };
  const flush = () => {
    commit();
    const opened = run.current.room;
    return opened ? whenKept(opened.connection) : Promise.resolve(true);
  };
  const follow = followSession({
    host,
    documentId,
    document,
    onLeave: () => void flush(),
    gate: () => stores.connection.get()?.gate ?? null,
  });
  const showPin = async (
    pin: TemplatePin | null,
    binding: RoomBinding,
    commit?: TemplateCommit,
  ) => {
    const isCurrent = () => run.current.room?.binding === binding;
    const changed = await changeTemplate({ host, signal, isCurrent, commit }, stores, pin);
    if (!changed.ok) return changed;
    if (isCurrent() && samePin(document.get()?.pin ?? null, pin))
      follow.followTemplate(pin, changed.value.saved);
    return { ok: true as const, value: null };
  };
  const run: RoomRun = {
    options: { ...options, schema },
    signal,
    stores,
    drafts: createRoomDrafts({ host, documentId, schema, stores, labels: options.labels }),
    follow,
    showPin,
    current: { room: null, stops: [], stopPin: () => undefined },
  };
  const room = () => run.current.room;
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
    save: () => rejoinRefusedRoom(run) ?? flush(),
    flush,
    ...pause,
    hasUnsavedChanges: () => room()?.connection.getState().hasUnconfirmedChanges ?? false,
    holdPendingEdits: stores.pending.hold,
    ...NO_DRAFT_OFFER,
    resolveConflict: (id, choice) => run.drafts.resolve(room(), id, choice),
    close: roomClosing(run, controller, commit),
  };
}
