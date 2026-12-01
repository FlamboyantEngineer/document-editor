// How a decoration set was made from the one before it, for a plugin that draws many decorations
// and changes few of them at a time, such as search: the set before mapped through a change, then
// drawn again in some ranges. Whatever draws a set elsewhere, as the pages draw the canonical
// state's sets on their own document, can then draw it again only in those ranges.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Mapping } from 'prosemirror-transform';
import { DecorationSet } from 'prosemirror-view';

/** A range of a document. */
interface Range {
  readonly from: number;
  readonly to: number;
}

/** How a decoration set was made from the set before it. */
export interface DecorationChange {
  /** The set before, on `before`. */
  readonly previous: DecorationSet;
  readonly before: ProseMirrorNode;
  /** The document the set is on. */
  readonly doc: ProseMirrorNode;
  /** The change from `before` to `doc`. */
  readonly mapping: Mapping;
  /**
   * The ranges of `doc` drawn again: outside them the set is `previous` mapped through `mapping`,
   * and every decoration touching them, before and after, is inline.
   */
  readonly redrawn: readonly Range[];
}

const changes = new WeakMap<DecorationSet, DecorationChange>();

/** Records how a set was made from the set before it; returns the set. */
export function noteRedrawn(set: DecorationSet, change: DecorationChange): DecorationSet {
  if (set !== DecorationSet.empty && set !== change.previous) changes.set(set, change);
  return set;
}

/** How a set was made from the set before it, when that was recorded. */
export function redrawnFrom(set: DecorationSet): DecorationChange | undefined {
  return changes.get(set);
}
