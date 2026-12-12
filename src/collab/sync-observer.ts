// Replays changes where Yjs applied them, then repairs changes from other writers after replay.

import type { Transaction as YTransaction, Type, YEvent } from '@y/y';
import type { DeltaConf } from 'lib0/delta';
import type { Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import type { RoomOrigin } from '../host/session-adapters.js';
import { isFunction, isNumber, isObject, isString, isSymbol } from '../utils/value-guards.js';
import { deepChangeOf } from './delta.js';
import { repeatedIdRepairs } from './id-repair.js';
import { withdrawInheritedAfter } from './inherited-deletions.js';
import { replayChange } from './replay.js';
import { readRepaired, restoreRuns } from './restore-readings.js';
import { keepRoomReading, readRoomReadingChange } from './room-reading.js';
import { deleteUnits, emptyContainerDeletions } from './shape-repair.js';
import { repairRestores, staleRestores } from './stale-restores.js';
import type { BindingSource, RoomSyncChangeKind } from './sync-binding.js';
import { kindOf } from './sync-bring.js';

/** Who made a Yjs transaction: its origin, null for one that is no room origin (`RoomOrigin`). */
function originOf(transaction: YTransaction): RoomOrigin {
  const origin: unknown = transaction.origin;
  return isObject(origin) ||
    isFunction(origin) ||
    isString(origin) ||
    isNumber(origin) ||
    isSymbol(origin)
    ? origin
    : null;
}

/** A thrown value as an error: itself when it is one, else an error that names it. */
export const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

// The repairs every reader makes after a change from elsewhere: a container the change left empty
// (DOCE-COLLAB-4.10), an element id it repeated, and a restore it left stale (DOCE-COLLAB-4.14).
// Only a reader who may change content directly repairs other writers' content: a suggester's or
// a commenter's repair would be refused by a room's guard and cut them off.
function repairChange(
  source: BindingSource,
  { transaction, schema }: { transaction: YTransaction; schema: Schema },
  by: WeakKey,
): void {
  const mayEdit = source.mayEdit?.() ?? true;
  const root = source.type;
  const empty = mayEdit ? emptyContainerDeletions({ transaction, schema, root }) : new Map();
  const ids = mayEdit ? repeatedIdRepairs(transaction, source.type) : [];
  // Every reader repairs a stale restore, the same way: a guard reads the repair as no change.
  const restores = staleRestores(transaction, root);
  if (empty.size === 0 && ids.length === 0 && restores.length === 0) return;
  source.doc.transact(() => {
    // First, as a format change moves no unit the other repairs count.
    repairRestores(restores);
    deleteUnits(empty);
    for (const { type, id } of ids) type.setAttr('dataId', id);
  }, by);
}

// Repairs after each change from elsewhere that the observer replayed, once the change is in:
// typing inside the reader's own suggested deletion (DOCE-COLLAB-4.15), then the repairs of
// `repairChange`.
function watchRepairs(source: BindingSource, schema: Schema) {
  const by = {};
  const replayed = new WeakSet<YTransaction>();
  const repair = (transaction: YTransaction) => {
    // Only a change from elsewhere that the observer replayed: the editor's own sends, which
    // every origin being remote by default would count, and the repairs themselves are not.
    if (!replayed.has(transaction) || transaction.origin === by) return;
    withdrawInheritedAfter(transaction, { by, root: source.type });
    repairChange(source, { transaction, schema }, by);
  };
  source.doc.on('afterTransaction', repair);
  return {
    /** Notes a change from elsewhere the observer replays; whether the reader repairs it. */
    remember: (transaction: YTransaction, kind: RoomSyncChangeKind): boolean => {
      if (kind !== 'remote' || transaction.origin === by) return false;
      replayed.add(transaction);
      return true;
    },
    stop: () => source.doc.off('afterTransaction', repair),
  };
}

// Replays a change of the shared document as steps, with the runs of the restores it left stale as
// their repair leaves them when the reader repairs it (DOCE-COLLAB-4.14); the reader's own repair,
// an undo and a change under the host's own origin stay as the shared document holds them. Throws
// on what the schema cannot read.
function replayEvent(
  schema: Schema,
  event: YEvent<DeltaConf>,
  { shared, repaired }: { shared: Type; repaired: boolean },
) {
  const runs = repaired ? restoreRuns(staleRestores(event.transaction, shared), shared) : [];
  // Read now, while the room's kept readings stand at this change, though the replay may wait.
  const reading = readRoomReadingChange(shared, { schema, replay: replayChange, event });
  return (tr: Transform) => {
    replayChange({ tr, schema, at: -1, shared, wide: true, reading }, deepChangeOf(event));
    readRepaired(tr, schema, runs);
  };
}

/** Watches the bound field until stopped or unable to replay the shared content. */
export function watchChanges(
  source: BindingSource,
  schema: Schema,
  {
    isOwn,
    wait,
    ready,
    unreadable,
  }: {
    isOwn: (origin: RoomOrigin, transaction: YTransaction) => boolean;
    wait: (kind: RoomSyncChangeKind, origin: RoomOrigin, replay: (tr: Transform) => void) => void;
    ready: (kind: RoomSyncChangeKind) => void;
    unreadable: (error: Error) => void;
  },
): () => void {
  const { type } = source;
  const repairs = watchRepairs(source, schema);
  // The room's readings under moves are kept from now on, for the editor's own sends as well.
  keepRoomReading(type, schema, replayChange);
  const observer = (event: YEvent<DeltaConf>, transaction: YTransaction) => {
    const from = originOf(transaction);
    if (isOwn(from, transaction)) return;
    const kind = kindOf(from, source);
    const repaired = repairs.remember(transaction, kind);
    try {
      wait(kind, from, replayEvent(schema, event, { shared: type, repaired }));
    } catch (error) {
      // The shared document holds what the schema cannot read, such as a block of a newer schema:
      // the editor no longer shows what it holds, so nothing more is taken from it or sent to it,
      // where the editor's changes would land in the wrong places.
      stop();
      return unreadable(asError(error));
    }
    ready(kind);
  };

  const stop = () => {
    type.unobserveDeep(observer);
    repairs.stop();
  };
  type.observeDeep(observer);
  return stop;
}
