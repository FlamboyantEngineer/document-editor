// What a room-mode session follows on its connection: the room's status as the session's, and the
// connection's phase and gate, which narrow what the reader may do (DOCE-SESSION-3.3, 3.4, 3.8).

import type { Doc } from '@y/y';
import { createConnectionGate, getConnectionPhase } from '../collab/connection.js';
import type { HostError } from '../host/adapters.js';
import type { EditorCapabilities } from '../host/capabilities.js';
import type { RoomConnection, RoomReload, RoomState } from '../host/session-adapters.js';
import type { TemplatePin } from '../model/format/template-format.js';
import type { SessionConnection, SessionDocument } from './document-session.js';
import type { RoomBinding } from './room-binding.js';
import type { OpenedRoom, RoomDraft } from './room-open.js';
import { CONNECTING } from './room-pause.js';
import type { RoomRun } from './room-session.js';
import { roomRefusal, roomSavePhase } from './room-status.js';
import { withCapabilities } from './session-follow.js';
import type { SessionStores } from './store-session.js';
import type { ValueStore } from './value-store.js';

/** How a session follows its room's connection. */
interface ConnectionFollowing {
  /** Whether the session opened on a draft of the room. */
  cached: boolean;
  /** The capabilities the host grants the reader. */
  granted: () => EditorCapabilities;
  /** Why the editor stopped following the room, once it has (DOCE-COLLAB-4.7). */
  unreadable: ValueStore<HostError | null>;
  /** Whether a reload is waiting for the template its replacement content pins. */
  reloading: ValueStore<boolean>;
  /** Whether this connection still belongs to the session. */
  isCurrent: () => boolean;
  /** Registers a subscription's cleanup with the active room. */
  keep: (stop: () => void) => void;
}

// Nothing the reader does would reach a room the editor no longer follows.
const LOCKED = { editable: false, locked: true };

/** Keeps an earlier document locked while a failed opening has no connection. */
export function failRoomOpen(run: RoomRun, previous: SessionDocument | null, error: HostError) {
  const { signal, stores } = run;
  const { connection, document, status } = stores;
  if (signal.aborted) return;
  // Future grants still pass through this gate until another connection is ready.
  connection.set(previous ? { ...CONNECTING, gate: LOCKED } : CONNECTING);
  if (signal.aborted) return;
  document.set(
    previous && withCapabilities(previous, run.follow.granted(previous.capabilities), LOCKED),
  );
  if (!signal.aborted) status.set({ ...status.get(), load: 'failed', error });
}

/** The phase a room connection is in, and its gate, for a session opened on a draft or not. */
export function readConnection(
  state: RoomState,
  { cached, hasSynced }: { cached: boolean; hasSynced: boolean },
): SessionConnection {
  const phase = getConnectionPhase(state);
  return { phase, gate: createConnectionGate(phase, { cached, hasSynced }) };
}

/**
 * Follows a room connection until the session leaves it: the session's status, its `connection`
 * store, and the document's capabilities and editing mode as the gate narrows the
 * ones the host grants (`granted`). A room whose content the editor cannot read is an error, and
 * locks every surface.
 */
function followConnection(
  connection: RoomConnection,
  { status, document, connection: shownConnection }: SessionStores,
  { cached, granted, unreadable, reloading, isCurrent, keep }: ConnectionFollowing,
) {
  let hasSynced = !cached;
  let version = 0;
  const show = () => {
    if (!isCurrent()) return;
    const reading = ++version;
    const state = connection.getState();
    hasSynced ||= state.synced;
    const unread = unreadable.get();
    const error = unread ?? roomRefusal(state);
    const save = error ? 'error' : roomSavePhase(state);
    status.set({ ...status.get(), save, error, dirty: state.hasUnconfirmedChanges });
    if (!isCurrent() || reading !== version) return;
    const read = readConnection(state, { cached, hasSynced });
    const next = unread || reloading.get() ? { ...read, gate: LOCKED } : read;
    const last = shownConnection.get();
    if (last?.phase === next.phase && sameGate(last, next)) return;
    shownConnection.set(next);
    const shown = document.get();
    if (shown && isCurrent() && shownConnection.get() === next)
      document.set(withCapabilities(shown, granted(), next.gate));
  };
  keep(connection.subscribe(show));
  if (!isCurrent()) return;
  keep(unreadable.subscribe(show));
  keep(reloading.subscribe(show));
  show();
}

const sameGate = (one: SessionConnection, other: SessionConnection) =>
  one.gate.editable === other.gate.editable && one.gate.locked === other.gate.locked;

/** Follows the pin of the binding, while loading its contents or after showing them. */
export function watchRoomPin(
  run: RoomRun,
  binding: RoomBinding,
  onPin: (pin: TemplatePin | null) => void = (pin) => void run.showPin(pin, binding),
) {
  run.current.stopPin();
  run.current.stopPin = binding.followPin(onPin);
}

/** Stops following and closes the active connection, relinquishing it before notifying listeners. */
export function leaveRoom({ drafts, current }: RoomRun) {
  const { room } = current;
  current.room = null;
  try {
    drafts.stop();
    for (const stop of current.stops.splice(0)) stop();
    current.stopPin();
  } finally {
    room?.connection.destroy();
  }
}

/** Whether a binding is active and the reader may repair remote shape and element ids. */
export function mayRepairRoom({ current, signal, stores }: RoomRun, doc: Doc): boolean {
  const room = current.room;
  return (
    !signal.aborted &&
    room?.binding.shared === doc &&
    !room.unreadable.get() &&
    !room.reloading.get() &&
    stores.document.get()?.capabilities.edit === true
  );
}

/** Publishes initial room state and follows the connection until the session leaves it. */
export function followRoom(
  run: RoomRun,
  room: OpenedRoom,
  {
    shown,
    reload,
    reopen,
  }: {
    shown: SessionDocument;
    reload: (reload: RoomReload<Doc>) => void;
    reopen: (draft: RoomDraft) => void;
  },
) {
  const { current, signal, stores } = run;
  const { document } = stores;
  const { connection, unreadable, reloading } = room;
  current.room = room;
  const isCurrent = () => !signal.aborted && current.room === room;
  const keep = (stop: () => void) => {
    if (isCurrent()) current.stops.push(stop);
    else stop();
  };
  const granted = () => run.follow.granted(room.capabilities);
  const following = {
    cached: room.draft !== null,
    granted,
    unreadable,
    reloading,
    isCurrent,
    keep,
  };
  followConnection(connection, stores, following);
  if (!isCurrent()) return;
  document.set(withCapabilities(shown, granted(), stores.connection.get()?.gate));
  if (!isCurrent()) return;
  watchRoomPin(run, room.binding);
  const stopReload = connection.onReload?.(reload);
  if (stopReload) keep(stopReload);
  if (!isCurrent()) return;
  keep(
    run.drafts.follow(room, (draft) => {
      if (!isCurrent()) return;
      try {
        leaveRoom(run);
      } finally {
        reopen(draft);
      }
    }),
  );
}
