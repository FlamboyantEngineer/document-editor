// The room's readings under move records, kept from one change to the next (DOCE-COLLAB-4.9): the
// stored order, the moves, and the visible reading they give. Each change is replayed on the
// stored order, as a room without moves replays it on an editor, and the moves are laid over the
// result by the index of each node (`findElement`), so a keystroke costs about what it changed,
// not the size of the room. A reading the change cannot be replayed on is read afresh.

import { Doc, type Transaction, Type, type YEvent } from '@y/y';
import type { DeltaConf } from 'lib0/delta';
import type { Node, Schema } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { type AnyDelta, deepChangeOf, readPhysical } from './delta.js';
import type { FlowPlacements } from './flow-replay.js';
import { type PlacementEntry, planOf } from './placement-plan.js';
import { project } from './placement-read.js';
import { type CarriedPlaces, carryTextblockEdits } from './visible-edits.js';

/** The room as it stands: its stored order, its moves and what readers see. */
interface RoomReading {
  /** The room in the order of its shared types, before the moves. */
  readonly physical: Node;
  /** The moves the room holds, null for none. */
  readonly plan: readonly PlacementEntry[] | null;
  /** The room as readers see it, the moves laid over the stored order. */
  readonly visible: Node;
  /** Whether every move found its target. */
  readonly complete: boolean;
}

/** What one change of the room did to the visible reading. */
export interface RoomReadingChange {
  readonly before: Node;
  readonly after: Node;
}

/** Where the kept reading replays a change: on the stored order, strictly, at the root. */
interface StoredOrderPlace {
  readonly tr: Transform;
  readonly schema: Schema;
  readonly at: -1;
  readonly strict: true;
  readonly shared: Type;
  readonly placements: FlowPlacements;
  readonly storedOrder: true;
}

/** How a change is replayed on the stored order (`replayChange`). */
type StoredOrderReplay = (place: StoredOrderPlace, change: AnyDelta) => void;

interface Kept {
  readonly root: Type;
  readonly schema: Schema;
  readonly replay: StoredOrderReplay;
  readonly placements: FlowPlacements;
  // Null while the room holds no move, or until a change or a reader reads it afresh.
  reading: RoomReading | null;
  // A transaction that changed the document and whose observers have not all run yet: the kept
  // reading may not hold it.
  pending: Transaction | null;
  readonly changes: WeakMap<YEvent<DeltaConf>, RoomReadingChange | null>;
}

const kept = new WeakMap<Type, Kept>();

// Where each reading made by carrying edits holds the textblocks it carried (`carryTextblockEdits`).
const carriedIn = new WeakMap<RoomReading, CarriedPlaces>();
const NONE_CARRIED: CarriedPlaces = new Map();

function readingOf(physical: Node, plan: readonly PlacementEntry[] | null): RoomReading {
  if (!plan) return { physical, plan, visible: physical, complete: true };
  const { doc, complete } = project(physical, plan);
  return { physical, plan, visible: doc, complete };
}

// The moves are the same when each holds the same record under the same key; a later move of the
// same rows rewrites its record under its key.
const samePlan = (a: RoomReading['plan'], b: RoomReading['plan']) =>
  a === b ||
  (!!a &&
    !!b &&
    a.length === b.length &&
    a.every(
      (entry, i) =>
        entry.key === b[i]?.key && JSON.stringify(entry.move) === JSON.stringify(b[i].move),
    ));

function readAfresh({ schema, root }: { schema: Schema; root: Type }): RoomReading | null {
  const physical = readPhysical(schema, root);
  return physical && readingOf(physical, planOf(root));
}

function replayed(state: Kept, physical: Node, change: AnyDelta): Node {
  const tr = new Transform(physical);
  const { schema, root, placements } = state;
  const place = { tr, schema, at: -1, strict: true, shared: root, placements } as const;
  state.replay({ ...place, storedOrder: true }, change);
  return tr.doc;
}

// The reading after a change from the reading before it, or read afresh where the change cannot
// be replayed on it.
function advance(state: Kept, before: RoomReading, event: YEvent<DeltaConf>): RoomReading | null {
  try {
    const physical = replayed(state, before.physical, deepChangeOf(event));
    const plan = planOf(state.root);
    if (!samePlan(plan, before.plan)) return readingOf(physical, plan);
    if (physical === before.physical) return before;
    const stored = { before: before.physical, after: physical };
    const shown = { doc: before.visible, carried: carriedIn.get(before) ?? NONE_CARRIED };
    const visible = plan && carryTextblockEdits(stored, shown);
    if (!visible) return readingOf(physical, plan);
    const reading = { ...before, physical, visible: visible.doc };
    carriedIn.set(reading, visible.carried);
    return reading;
  } catch {
    return readAfresh(state);
  }
}

// The change one shared change made to the visible reading, worked out once for the change
// whichever reader asks first; null where there was no reading before it or no move on either side.
function changeOf(state: Kept, event: YEvent<DeltaConf>): RoomReadingChange | null {
  const known = state.changes.get(event);
  if (known !== undefined) return known;
  const before = state.reading;
  let change: RoomReadingChange | null = null;
  try {
    const after = before ? advance(state, before, event) : planOf(state.root) && readAfresh(state);
    state.reading = after?.plan ? after : null;
    if (before && after) change = { before: before.visible, after: after.visible };
  } catch {
    state.reading = null;
  }
  state.changes.set(event, change);
  if (state.pending === event.transaction) state.pending = null;
  return change;
}

function watch(root: Type, schema: Schema, replay: StoredOrderReplay): Kept | null {
  const known = kept.get(root);
  if (known) return known.schema === schema ? known : null;
  const doc: unknown = root.doc;
  if (!(doc instanceof Doc)) return null;
  const state: Kept = {
    root,
    schema,
    replay,
    placements: new WeakMap(),
    reading: null,
    pending: null,
    changes: new WeakMap(),
  };
  kept.set(root, state);
  doc.on('beforeObserverCalls', (transaction) => {
    if (changedWithin(root, transaction)) state.pending = transaction;
  });
  doc.on('afterTransaction', (transaction) => {
    if (state.pending === transaction) state.pending = null;
  });
  const observer = (event: YEvent<DeltaConf>) => changeOf(state, event);
  root.observeDeep(observer);
  return state;
}

/**
 * Keeps the readings of a shared content root from now on, and gives the change of its visible
 * reading that a change of the root made, for a replay that reads it rather than the whole room.
 */
export function readRoomReadingChange(
  root: Type,
  {
    schema,
    replay,
    event,
  }: { schema: Schema; replay: StoredOrderReplay; event: YEvent<DeltaConf> },
): RoomReadingChange | null {
  const state = watch(root, schema, replay);
  return state && changeOf(state, event);
}

/** Keeps the readings of a shared content root from now on, read at the next change. */
export function keepRoomReading(root: Type, schema: Schema, replay: StoredOrderReplay): void {
  watch(root, schema, replay);
}

// Whether a transaction changed a shared type within the root.
function changedWithin(root: Type, transaction: Transaction | null | undefined): boolean {
  for (const changed of transaction?.changed.keys() ?? []) {
    let type: unknown = changed;
    while (type instanceof Type && type !== root) type = type.parent;
    if (type === root) return true;
  }
  return false;
}

// Whether the kept reading holds every change made so far: no open transaction changed the root,
// and none that did waits for its observers.
function isCurrent(state: Kept): boolean {
  const doc: unknown = state.root.doc;
  return (
    state.pending === null && !(doc instanceof Doc && changedWithin(state.root, doc._transaction))
  );
}

/**
 * The room as it now stands: the kept reading where it holds every change, else read afresh, and
 * kept from then on where nothing is in between. Null while the room is empty.
 */
export function readRoomReading(schema: Schema, root: Type): RoomReading | null {
  const state = kept.get(root);
  const usable = state?.schema === schema && isCurrent(state);
  if (usable && state.reading) return state.reading;
  const reading = readAfresh({ schema, root });
  if (state && usable && reading?.plan) state.reading = reading;
  return reading;
}

/**
 * The stored order with a writer's own edit from `a` to `b` in it, where `a` shows the kept
 * reading and the edit only rewrote textblocks, as typing does (DOCE-COLLAB-4.9): the moves lay
 * `b` over it, so the writer sends it without laying them over the whole room. Null where the
 * writer must work it out from the room.
 */
export function storedOrderAfter(
  schema: Schema,
  root: Type,
  edit: { readonly a: Node; readonly b: Node },
): Node | null {
  const state = kept.get(root);
  const reading = state?.schema === schema && isCurrent(state) ? state.reading : null;
  if (!state || !reading?.plan || !reading.complete) return null;
  // The editor's document shares its nodes with the next one: once it shows the reading, the
  // reading keeps it as its visible reading, and the next comparison only walks what changed.
  if (reading.visible !== edit.a) {
    if (!reading.visible.eq(edit.a)) return null;
    const adopted = { ...reading, visible: edit.a };
    carriedIn.set(adopted, carriedIn.get(reading) ?? NONE_CARRIED);
    state.reading = adopted;
  }
  const stored = { before: edit.a, after: edit.b };
  return carryTextblockEdits(stored, { doc: reading.physical, carried: NONE_CARRIED })?.doc ?? null;
}
