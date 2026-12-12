// Versioned room-only instructions. The shared text and its character IDs remain in the
// original Y types even when their parent is now drawn elsewhere (DOCE-COLLAB-4.9).
import type { Type } from '@y/y';
import type { Placement } from '../engine/placement.js';
import { ELEMENT_ID_PATTERN } from '../model/element-id.js';
import { findDocumentLayoutPreset } from '../model/schema/layout-presets.js';
import { isFields, isString } from '../utils/value-guards.js';
import type { AnyDelta } from './delta.js';

/** The reserved content-root attribute naming relocations, absent in older rooms. */
const PREFIX = '#placements.v1.';

/** Whether an attribute is reserved for the supported room placement version. */
export function placementKey(key: string | number | null): key is string {
  return isString(key) && key.startsWith(PREFIX);
}

// A text edit leaves the move records alone. Only root attribute changes can alter their plan.
export function changesPlacement(change: AnyDelta): boolean {
  for (const op of change.attrs) {
    checkPlacementVersion(op.key);
    if (placementKey(op.key)) return true;
  }
  return false;
}

/** Do not present the original reading of moves stored by a newer peer. */
export function checkPlacementVersion(key: string | number): void {
  if (isString(key) && key.startsWith('#placements.') && !placementKey(key))
    throw new RangeError('Unsupported shared document placement version.');
}

export type RoomPlacement =
  Placement | { kind: 'fit'; id: string } | { kind: 'section'; id: string };

const element = (id: unknown): id is string => isString(id) && ELEMENT_ID_PATTERN.test(id);

function instruction(value: unknown): value is RoomPlacement {
  if (!isFields(value) || !element(value.id)) return false;
  const { kind, id, ...attrs } = value;
  const keys = Object.keys(attrs);
  if (kind === 'join' || kind === 'fit' || kind === 'section') return keys.length === 0;
  if (keys.length !== 1) return false;
  if (kind === 'split') return attrs.name === null || isString(attrs.name);
  if (kind === 'swap') return element(attrs.other) && attrs.other !== id;
  if (kind === 'columns') return isString(attrs.preset) && !!findDocumentLayoutPreset(attrs.preset);
  return kind === 'rows' && uniqueRows(attrs.order);
}

function uniqueRows(order: unknown): order is string[] {
  return (
    Array.isArray(order) &&
    order.length >= 2 &&
    order.every(element) &&
    new Set(order).size === order.length
  );
}

/** An independent shared attribute for each target at a sequence number. */
export interface PlacementEntry {
  readonly key: string;
  readonly rank: number;
  readonly move: RoomPlacement;
}

/** The key acts as a stable tie breaker for independent concurrent moves. */
export function entry(move: RoomPlacement, rank: number): PlacementEntry {
  const target = move.kind === 'swap' && move.other < move.id ? move.other : move.id;
  return { key: PREFIX + String(rank) + '.' + target, rank, move };
}

const rankOf = (key: string) => Number(key.slice(PREFIX.length).split('.')[0]);

/** Reject mismatched IDs, unsupported instructions and noncanonical keys. */
export function validPlacement(key: string, value: unknown): value is RoomPlacement {
  const rank = rankOf(key);
  if (!Number.isSafeInteger(rank) || rank < 1 || !instruction(value)) return false;
  const parsed = entry(value, rank);
  return parsed.key === key;
}

/** Ordered relocations for a root. A room without a move has no additional attributes. */
export function planOf(root: Type): PlacementEntry[] | null {
  const entries: PlacementEntry[] = [];
  root.forEachAttr((value, key: string | number) => {
    checkPlacementVersion(key);
    if (!placementKey(key)) return;
    if (!validPlacement(key, value)) throw new RangeError('Invalid shared document placement.');
    entries.push(entry(value, rankOf(key)));
  });
  if (!entries.length) return null;
  return entries.sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1));
}
