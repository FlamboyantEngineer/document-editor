// The parts of blocks another writer's change took text from, as the reader's repair of a move
// reads them (DOCE-COLLAB-4.9): each unit with how it stood for the reader before the change.

import * as Y from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import type { MoveJournal } from './move-journal.js';
import { unitById } from './move-overlap.js';
import {
  inlineUnitsOf,
  isDeletedIn,
  isInsertedIn,
  nodeAtPath,
  parentOf,
  pathOf,
  type SharedUnit,
  unitIdOf,
  unitsOf,
  wasVisible,
} from './shared-units.js';

const blockMoves = new WeakMap<Y.Transaction, boolean>();

/**
 * Whether a change inserted or deleted a block, as a split, a join, a change of type or a list move
 * does on the tree layout. Only such a change copies text; one that deletes and inserts text inside
 * blocks that stay the same shared blocks inserts its writer's own text, which no repair reads as a
 * copy of anything.
 */
export function movesBlocks(transaction: Y.Transaction, schema: Schema): boolean {
  const known = blockMoves.get(transaction);
  if (known !== undefined) return known;
  let moves = false;
  const visit = (struct: Y.Item | Y.GC | Y.Skip) => {
    if (moves || !(struct instanceof Y.Item) || !(struct.content instanceof Y.ContentType)) return;
    moves = schema.nodes[String(struct.content.type.name)]?.isBlock ?? false;
  };
  Y.iterateStructsByIdSet(transaction, transaction.insertSet, visit);
  Y.iterateStructsByIdSet(transaction, transaction.deleteSet, visit);
  blockMoves.set(transaction, moves);
  return moves;
}

/** What a repair reads: the change from elsewhere and the documents before and after it. */
export interface MoveRepairInput {
  readonly transaction: Y.Transaction;
  readonly root: Y.Type;
  readonly journal: MoveJournal;
  /** The reader's Yjs client id: their own units are the ones it made. */
  readonly client: number;
  /** Whether the room had not yet taken a unit of the reader's when the change reached them. */
  readonly unconfirmed: (unit: SharedUnit) => boolean;
  readonly before: Node;
  readonly after: Node;
  /**
   * Whether the reader may change content directly. A reader who may not, such as a suggester or a
   * commenter, puts back only their own changes and never moves another writer's text.
   */
  readonly mayEdit: boolean;
}

// How a unit of a block stood before the change: taken by it (`taken`), typed by the reader and
// taken with its block by a change made before the room had it (`unseen`), typed by the reader and
// left in place by such a change (`stranded`), deleted by the reader before (`deleted`), typed by
// the reader and left in place after the room had it (`left`), kept by everyone (`kept`), or none
// of these (`other`).
type Role = 'taken' | 'unseen' | 'stranded' | 'deleted' | 'left' | 'kept' | 'other';

export interface Placed {
  readonly unit: SharedUnit;
  readonly role: Role;
  /** The unit as a ProseMirror node before the change, when it was in the content. */
  readonly node: Node | null;
}

// The textblocks a change took units from, which were in the content before it.
export function sourcesOf(transaction: Y.Transaction): Set<Y.Type> {
  const sources = new Set<Y.Type>();
  Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    if (!(struct instanceof Y.Item) || !struct.countable || struct.parentSub !== null) return;
    if (struct.content instanceof Y.ContentFormat) return;
    const parent = parentOf(struct);
    if (parent && !isInsertedIn(transaction, { item: struct, offset: 0 })) sources.add(parent);
  });
  return sources;
}

// Whether the change took the text the reader moved from where the reader's moves left it.
function isTakenOnward(input: MoveRepairInput, target: string): boolean {
  const doc = input.root.doc as Y.Doc;
  let at = unitById(doc, target);
  for (let hops = 0; at && at.item.deleted && hops < 8; hops += 1) {
    if (isDeletedIn(input.transaction, at)) return true;
    const next: string | null | undefined = input.journal.deleted(unitIdOf(at))?.target;
    at = next ? unitById(doc, next) : null;
  }
  return false;
}

function roleOf(input: MoveRepairInput, unit: SharedUnit): Role {
  const { transaction, journal, client } = input;
  if (isInsertedIn(transaction, unit)) return 'other';
  if (isDeletedIn(transaction, unit))
    return unit.item.id.client === client && input.unconfirmed(unit) ? 'unseen' : 'taken';
  if (unit.item.deleted) {
    const entry = journal.deleted(unitIdOf(unit));
    // Text the reader moved and the change took from where it went is the change's to copy.
    if (!entry || (entry.target && isTakenOnward(input, entry.target))) return 'other';
    // Only a change that moved blocks can have copied text the reader deleted back.
    if (!entry.target && !movesBlocks(transaction, input.after.type.schema)) return 'other';
    return 'deleted';
  }
  if (unit.item.id.client !== client) return 'kept';
  return input.unconfirmed(unit) ? 'stranded' : 'left';
}

// A source block's units with their roles and, for those in the content before, their nodes.
export function placedUnits(input: MoveRepairInput, type: Y.Type): Placed[] | null {
  const path = pathOf(type, input.root, (unit) => wasVisible(input.transaction, unit));
  const held = path ? nodeAtPath(input.before, path) : null;
  if (!held?.node.inlineContent) return null;
  const nodes = inlineUnitsOf(held.node);
  let index = 0;
  return unitsOf(type).map((unit) => {
    const role = roleOf(input, unit);
    const node = wasVisible(input.transaction, unit) ? (nodes[index++] ?? null) : null;
    return { unit, role, node };
  });
}

// The part of a block a change took text from: its taken units with the units beside them that it
// could not see, the reader's deletions and text. The reader's text at an outer edge stays where
// it is, typed beside the part rather than in it, unless the part reaches that end of the block.
export function regionOf(placed: readonly Placed[]): Placed[] {
  const taken = placed.flatMap((each, index) => (each.role === 'taken' ? [index] : []));
  if (taken.length === 0) return [];
  let start = taken[0] as number;
  let end = taken.at(-1) as number;
  const joins = (each: Placed | undefined) =>
    !!each && each.role !== 'kept' && each.role !== 'taken';
  while (joins(placed[start - 1])) start -= 1;
  while (joins(placed[end + 1])) end += 1;
  const isEdge = (each: Placed) => each.role === 'deleted' || each.role === 'taken';
  if (start > 0) while (!isEdge(placed[start] as Placed)) start += 1;
  if (end < placed.length - 1) while (!isEdge(placed[end] as Placed)) end -= 1;
  return placed.slice(start, end + 1);
}

// Whether a region holds anything of the reader's to carry over: typing, a deletion, formatting.
export const hasOwnPart = (input: MoveRepairInput, region: readonly Placed[]) =>
  region.some(
    (each) =>
      each.role === 'deleted' ||
      each.role === 'unseen' ||
      each.role === 'stranded' ||
      (each.role === 'taken' && input.journal.formatted(unitIdOf(each.unit)) !== undefined),
  );
