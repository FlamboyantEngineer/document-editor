import { type Doc, type IdSet, type Transaction, Type } from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import { hasGuardAnchors } from './guard-anchors.js';
import { checkReading } from './guard-check.js';
import {
  checkCommentChanges,
  type GuardPermissions,
  isCrossedCommentChange,
} from './guard-comments.js';
import { checkDocumentChange } from './guard-content.js';
import { createGuardDecisions, type TakenSuggestions } from './guard-decisions.js';
import { hasElementIdFault } from './guard-element-ids.js';
import { createGuardNarrowing, type GuardNarrowing } from './guard-narrow.js';
import { guardPlacement } from './guard-placement.js';
import type { GuardPositions } from './guard-positions.js';
import { hasGuardedShape } from './guard-shape.js';
import {
  type GuardReplay,
  type GuardSnapshot,
  readGuardRecords,
  watchGuardSnapshots,
} from './guard-snapshots.js';
import { laysOthersSuggestion } from './guard-suggestion-runs.js';
import { typesWithoutMerging } from './guard-taken-typing.js';
import { withdrawsOwnTextMeanwhile } from './guard-withdrawals.js';
import { replayChange } from './replay.js';
import { resolveRoomScope, type RoomScope } from './room-scope.js';

/** Authoritative server admission attached to a candidate already applied to the server's shadow. */
export interface RoomChangeGuardRequest {
  actor: { id: string };
  capabilities: ReadonlySet<string>;
  transaction: Transaction;
}

/** Independent document permissions, with an explicit optional moderation exception. */
export type RoomPermissions = Readonly<GuardPermissions>;

export interface RoomChangeGuardOptions {
  schema: Schema;
  scope?: RoomScope | undefined;
  /** Every editable field in a shared room; unknown roots are refused. */
  scopes?: readonly RoomScope[] | undefined;
  /** Maps trusted server admission to document permissions, including business exceptions. */
  permissions(actor: { id: string }, capabilities: ReadonlySet<string>): RoomPermissions;
  /** Trusted suggestion-author mapping; null denies authoring without disabling decisions. */
  authorOf?: ((actor: { id: string }) => string | null) | undefined;
}

/**
 * A guard's answer: `true` takes the change, `false` refuses it for what the writer may not do, and
 * `'conflict'` refuses a change the writer may make whose merge with the room leaves content the
 * schema refuses (DOCE-COLLAB-7.4).
 */
type RoomGuardAnswer = boolean | 'conflict';

/** A room-server openGuard result, disposed when its shadow is replaced or unloaded. */
export interface RoomChangeGuard {
  check(change: RoomChangeGuardRequest): RoomGuardAnswer;
  /**
   * Reads the shadow's content from scratch and says whether the guard's kept reading still
   * matches it; the room server calls it every `verifyEvery` changes and on idle.
   */
  verify(): boolean;
  destroy(): void;
}

/** How a guard reads each change: narrowed to the blocks it touched, or whole as a reference. */
type GuardReading = 'narrowed' | 'whole';

// The readings a change is judged on, and whether it leaves element ids worse: narrowed to the
// blocks it touched where it can be, the whole readings and a full count otherwise.
type ReadChange = (scope: RoomScope, before: Node, after: Node) => GuardNarrowing;

const readWhole: ReadChange = (_scope, before, after) => ({
  before,
  after,
  idFault: hasElementIdFault(before, after),
});

interface SnapshotCheck {
  snapshots: ReturnType<typeof watchGuardSnapshots>;
  empty: Node;
  actor: string;
  author: string | null;
  permissions: GuardPermissions;
  taken: TakenSuggestions;
  inserted: IdSet;
  read: ReadChange;
}

/** The answer to a change and the readings it was judged on. */
interface SnapshotAnswer {
  readonly answer: RoomGuardAnswer;
  readonly pair: { readonly before: Node; readonly after: Node };
}

// Judges a change on the content after it. A change whose exact replay the schema refuses is judged
// on the reading an editor fits from it: allowed there, it is a conflict of the merge, not of the
// writer's rights (DOCE-COLLAB-7.4). Gives the answer and the readings it judged.
function checkSnapshot(before: GuardSnapshot, options: SnapshotCheck): SnapshotAnswer {
  const exact = options.snapshots.content(before.scope);
  const after = exact === undefined ? options.snapshots.fitted(before.scope) : exact;
  const whole = { before: before.content ?? options.empty, after: after ?? options.empty };
  if (after === undefined) return { answer: false, pair: whole };
  if (after) checkReading(after);
  const read = before.content && after ? options.read(before.scope, before.content, after) : null;
  const pair = read ?? whole;
  const allowed = allowedChange(before, after, { ...options, pair, fitted: exact === undefined });
  if (allowed === false) return { answer: false, pair };
  // Element ids the change leaves missing or shared are refused as a merge that does not fit:
  // two honest moves of one block can share one (DOCE-COLLAB-7.5).
  const idFault = read ? read.idFault : hasElementIdFault(before.content, after);
  const fits = allowed === true && exact !== undefined && !idFault;
  return { answer: fits ? true : 'conflict', pair };
}

// Whether a change leaves other writers' suggestions where they were: in place, and on no text the
// room held outside them, which takes another writer's suggestion only from that writer
// (DOCE-COLLAB-7.2).
function keepsOthersSuggestions(
  before: GuardSnapshot,
  after: Node | null,
  options: {
    snapshots: ReturnType<typeof watchGuardSnapshots>;
    empty: Node;
    author: string | null;
    permissions: GuardPermissions;
    inserted: IdSet;
    fitted: boolean;
  },
): boolean {
  const { scope } = before;
  const { permissions, author, fitted } = options;
  if (!after) return true;
  let built: GuardPositions | null = null;
  const positions = () => (built ??= options.snapshots.positions(scope, after));
  const anchors = { scope, actor: author, permissions, before: before.content, fitted, positions };
  if (!hasGuardAnchors(before.anchors, after, anchors)) return false;
  if (fitted) return true;
  const pair = { before: before.content ?? options.empty, after };
  return !laysOthersSuggestion(before.anchors, pair, {
    author,
    inserted: options.inserted,
    positions,
  });
}

function allowedChange(
  before: GuardSnapshot,
  after: Node | null,
  options: SnapshotCheck & { fitted: boolean; pair: { before: Node; after: Node } },
): RoomGuardAnswer {
  const { scope } = before;
  const { permissions, actor, author } = options;
  if (!keepsOthersSuggestions(before, after, options)) return false;
  const version: unknown = scope.meta.getAttr('formatVersion');
  if (version !== undefined && version !== 1) return false;
  if (!permissions.edit && before.meta !== JSON.stringify([...readGuardRecords(scope.meta)]))
    return false;
  // The content is judged on the readings narrowed to the blocks the change touched.
  const content = {
    ...options.pair,
    actor: author,
    permissions,
    taken: options.taken,
  };
  // Withdrawing one's own text while another writer suggests a change to it meanwhile does not
  // merge; the writer had the right to it (DOCE-COLLAB-7.4).
  if (!checkDocumentChange(content)) return withdrawsOwnTextMeanwhile(content) ? 'conflict' : false;
  const comments = {
    before: before.comments,
    after: readGuardRecords(scope.comments),
    actor,
    permissions,
  };
  if (checkCommentChanges(comments)) return true;
  // A comment written to a thread another writer deleted meanwhile, or a thread two writers'
  // editors started at once, does not merge; the writer had the right to it (DOCE-COLLAB-7.6).
  return isCrossedCommentChange(comments) ? 'conflict' : false;
}

// Whether every shared type a transaction changed lies in one of the `allowed` top-level types.
function changesOnly(transaction: Transaction, allowed: ReadonlySet<Type>): boolean {
  for (const changed of transaction.changed.keys()) {
    if (!(changed instanceof Type)) return false;
    let root = changed;
    while (root.parent instanceof Type) root = root.parent;
    if (!allowed.has(root)) return false;
  }
  return true;
}

/** Validates candidates on a persistent server-owned shadow before broadcast or persistence. */
export function createRoomChangeGuard(
  shadow: Doc,
  options: RoomChangeGuardOptions,
): RoomChangeGuard {
  return openGuardWith(shadow, options, { replay: replayChange });
}

/**
 * `createRoomChangeGuard`, its kept readings replayed by `replay`, reading each change narrowed to
 * the blocks it touched or, as the reference the narrowed reading is tested against, whole.
 */
export function openGuardWith(
  shadow: Doc,
  options: RoomChangeGuardOptions,
  { replay, reading = 'narrowed' }: { replay: GuardReplay; reading?: GuardReading },
): RoomChangeGuard {
  const scopes = (options.scopes ?? [options.scope]).map((scope) =>
    resolveRoomScope(shadow, scope),
  );
  const allowed = new Set(scopes.flatMap((scope) => [scope.content, scope.meta, scope.comments]));
  const empty = options.schema.topNodeType.createAndFill();
  if (!empty) throw new Error('The schema cannot create a neutral document.');
  const snapshots = watchGuardSnapshots(shadow, { scopes, schema: options.schema, replay });
  // What each writer's admitted changes took away, which they may bring back (DOCE-COLLAB-7.7).
  const decisions = createGuardDecisions();
  const narrowings = new Map(scopes.map((scope) => [scope, createGuardNarrowing()] as const));
  const read: ReadChange =
    reading === 'whole'
      ? readWhole
      : (scope, before, after) =>
          narrowings.get(scope)?.read(before, after) ?? readWhole(scope, before, after);
  let destroyed = false;
  return {
    check(change) {
      if (destroyed) return false;
      try {
        if (!changesOnly(change.transaction, allowed)) return false;
        if (!hasGuardedShape(change.transaction, { scopes, schema: options.schema })) return false;
        const before = snapshots.before(change.transaction);
        if (!before) return false;
        const permissions = options.permissions(change.actor, change.capabilities);
        const author = options.authorOf ? options.authorOf(change.actor) : change.actor.id;
        const writer = { permissions, actor: author, taken: decisions.takenBy(change.actor.id) };
        for (const snapshot of before) {
          const check = guardPlacement(snapshot, writer, {
            transaction: change.transaction,
            schema: options.schema,
          });
          if (check !== true) return check;
        }
        const checks = before.map((snapshot) =>
          checkSnapshot(snapshot, {
            snapshots,
            empty,
            actor: change.actor.id,
            author,
            permissions,
            taken: decisions.takenBy(change.actor.id),
            inserted: change.transaction.insertSet,
            read,
          }),
        );
        const answers = new Set(checks.map(({ answer }) => answer));
        // Typing beside one's own text while another writer's change takes it away, or inside text
        // another writer suggests deleting meanwhile, does not merge; the writer had the right to it
        // (DOCE-COLLAB-7.4).
        if (answers.has(false)) return typesWithoutMerging(change.transaction) ? 'conflict' : false;
        if (answers.has('conflict')) return 'conflict';
        for (const { pair } of checks) decisions.record(change.actor.id, { ...pair, author });
        return true;
      } catch {
        return false;
      }
    },
    verify: () => !destroyed && snapshots.verify(),
    destroy() {
      destroyed = true;
      snapshots.destroy();
    },
  };
}
