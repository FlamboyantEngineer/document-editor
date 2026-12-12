import type { Doc, Transaction, Type, YEvent } from '@y/y';
import type { DeltaConf } from 'lib0/delta';
import type { Node, Schema } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { type JsonValue, requireDefined } from '../utils/value-guards.js';
import { deepChangeOf, readContent } from './delta.js';
import type { FlowPlacements } from './flow-replay.js';
import { captureGuardAnchors, createGuardAnchorCache, type GuardAnchor } from './guard-anchors.js';
import { checkReading } from './guard-check.js';
import { guardPositionsOf } from './guard-kept-positions.js';
import type { GuardPositions } from './guard-positions.js';
import { watchStaleRestores } from './guard-restores.js';
import { planOf } from './placement-plan.js';
import { replayChange } from './replay.js';
import { keepRoomReading, readRoomReading, readRoomReadingChange } from './room-reading.js';
import type { RoomScope } from './room-scope.js';

export interface GuardSnapshot {
  readonly scope: RoomScope;
  readonly content: Node | null;
  readonly original: Node | null;
  readonly comments: ReadonlyMap<string, unknown>;
  readonly meta: string;
  readonly anchors: readonly GuardAnchor[];
}

export function readGuardRecords(type: Type): Map<string, unknown> {
  const result = new Map<string, unknown>();
  type.forEachAttr((value: JsonValue, key: string | number) => result.set(String(key), value));
  return result;
}

/** How a guard replays a change of the shared content on the reading it keeps (`replayChange`). */
export type GuardReplay = typeof replayChange;

// Replays a change of a scope's shared content on the reading it held, strictly or fitted to the
// schema.
// The guard replays every change of the shared content, so it keeps each flow's placements from one
// change to the next (`FlowPlacements`).
// In a room that holds moves, the change is read from the room's kept readings (DOCE-COLLAB-4.9).
function replayOn(scope: RoomScope, { schema, replay }: { schema: Schema; replay: GuardReplay }) {
  const placements: FlowPlacements = new WeakMap();
  return (held: Node, event: YEvent<DeltaConf>, strict: boolean): Node => {
    const tr = new Transform(held);
    const shared = scope.content;
    const reading = readRoomReadingChange(shared, { schema, replay, event });
    replay({ tr, schema, at: -1, strict, shared, placements, reading }, deepChangeOf(event));
    return tr.doc;
  };
}

// The reading an editor would fit from a change the strict replay refused, or null where not even
// an editor could show it.
function fittedReading(
  replay: ReturnType<typeof replayOn>,
  held: Node,
  event: YEvent<DeltaConf>,
): Node | null {
  try {
    const reading = replay(held, event, false);
    checkReading(reading);
    return reading;
  } catch {
    return null;
  }
}

// The stored order of a room that holds moves, which the placement guard compares (DOCE-COLLAB-4.9).
const storedOrderOf = (root: Type, schema: Schema) =>
  planOf(root) ? (readRoomReading(schema, root)?.physical ?? null) : null;

/** Keeps parsed content incrementally while the server owns and rolls back the shadow document. */
export function watchGuardSnapshots(
  doc: Doc,
  options: { scopes: readonly RoomScope[]; schema: Schema; replay?: GuardReplay | undefined },
) {
  const before = new WeakMap<Transaction, readonly GuardSnapshot[]>();
  const replayWith = options.replay ?? replayChange;
  const content = new Map<RoomScope, Node | null>();
  const invalid = new Set<RoomScope>();
  // What an editor would show of a change the strict replay refused: the reading fitted to the
  // schema, for judging the writer's rights on it (DOCE-COLLAB-7.4).
  const fitted = new Map<RoomScope, Node>();
  // Each scope's stale restores, read as their repair leaves them (DOCE-COLLAB-7.8).
  const restores = new Map(
    options.scopes.map((scope) => [scope, watchStaleRestores(scope, options.schema)] as const),
  );
  const repaired = (scope: RoomScope, reading: Node | null | undefined) =>
    restores.get(scope)?.read(reading) ?? reading;
  const stops = options.scopes.map((scope) => {
    content.set(scope, readContent(options.schema, scope.content));
    keepRoomReading(scope.content, options.schema, replayWith);
    const replay = replayOn(scope, { schema: options.schema, replay: replayWith });
    const fit = (held: Node | null | undefined, event: YEvent<DeltaConf>) => {
      const reading = held && fittedReading(replay, held, event);
      if (reading) fitted.set(scope, reading);
    };
    const observer = (event: YEvent<DeltaConf>) => {
      restores.get(scope)?.note(event.transaction);
      const held = content.get(scope);
      try {
        content.set(
          scope,
          held ? replay(held, event, true) : readContent(options.schema, scope.content),
        );
      } catch {
        invalid.add(scope);
        fit(held, event);
      }
    };
    scope.content.observeDeep(observer);
    return () => scope.content.unobserveDeep(observer);
  });
  // The anchors each scope's last capture placed, which the next keeps where nothing moved them.
  const caches = new Map(options.scopes.map((scope) => [scope, createGuardAnchorCache()]));
  const capture = (scope: RoomScope): GuardSnapshot => ({
    scope,
    content: repaired(scope, content.get(scope)) ?? null,
    original: storedOrderOf(scope.content, options.schema),
    // A reading the replay could not keep matches the shared content no more: its anchors cannot
    // be placed, and the change is judged on the fitted reading or refused (DOCE-COLLAB-7.4).
    anchors: invalid.has(scope)
      ? []
      : captureGuardAnchors(scope, content.get(scope) ?? null, caches.get(scope)),
    comments: readGuardRecords(scope.comments),
    meta: JSON.stringify([...readGuardRecords(scope.meta)]),
  });
  const remember = (transaction: Transaction) =>
    before.set(transaction, options.scopes.map(capture));
  // A change of the shared content moves what the kept positions and capture were placed in; a
  // change the shadow already held, as the room's own copy of an admitted one, moves nothing.
  const moved = ({ insertSet, deleteSet }: Transaction) => {
    if (insertSet.isEmpty() && deleteSet.isEmpty()) return;
    for (const cache of caches.values()) Object.assign(cache, { positions: null, captured: null });
  };
  doc.on('beforeTransaction', remember);
  doc.on('afterTransaction', moved);
  return {
    before: (transaction: Transaction) => before.get(transaction),
    /** The positions of a reading of a scope in its shared content as it now is. */
    positions: (scope: RoomScope, reading: Node): GuardPositions =>
      guardPositionsOf(scope.content, reading, requireDefined(caches.get(scope), 'its cache')),
    content: (scope: RoomScope) =>
      invalid.has(scope) ? undefined : repaired(scope, content.get(scope)),
    /** The reading fitted to the schema of a change the strict replay refused, if one could be. */
    fitted: (scope: RoomScope) =>
      invalid.has(scope) ? repaired(scope, fitted.get(scope)) : undefined,
    /** Whether the kept reading of every scope equals a reading of its content from scratch. */
    verify: () =>
      options.scopes.every((scope) => {
        if (invalid.has(scope)) return false;
        const held = content.get(scope) ?? null;
        const fresh = readContent(options.schema, scope.content);
        return held === null || fresh === null ? held === fresh : held.eq(fresh);
      }),
    destroy() {
      for (const stop of stops) stop();
      doc.off('beforeTransaction', remember);
      doc.off('afterTransaction', moved);
    },
  };
}
