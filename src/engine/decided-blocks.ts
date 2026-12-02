// What a reader's editor remembers of a suggested split or join it decided: the blocks it leaves
// accepted and the blocks it leaves rejected, where they are, so a change from elsewhere that
// leaves neither form can be told apart and repaired (DOCE-SUGGESTIONS-2.10).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import {
  decideSuggestions,
  type SuggestionDecision,
  suggestionOfPart,
} from './suggestion-decisions.js';
import { text } from './suggestion-pieces.js';

/** A suggested split or join a reader decided, as its two forms. */
export interface DecidedBlocks {
  /** Tells one record from another as positions move. */
  readonly key: number;
  /** Where its first block starts in the current document. */
  readonly pos: number;
  /** The element id of its first block, which both forms keep. */
  readonly first: string;
  /** The sibling blocks accepting leaves, and rejecting leaves, from the first one. */
  readonly accepted: readonly ProseMirrorNode[];
  readonly rejected: readonly ProseMirrorNode[];
}

/** A block's element id, or null. */
export const elementIdOf = (node: ProseMirrorNode | null | undefined): string | null =>
  text(node?.attrs.dataId);

/** The sibling blocks from the one starting at `pos`, at most `count`, or null when none starts there. */
export function siblingsFrom(
  doc: ProseMirrorNode,
  { pos, count }: { pos: number; count: number },
): ProseMirrorNode[] | null {
  if (pos < 0 || pos >= doc.content.size) return null;
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  const start = $pos.index();
  if ($pos.textOffset > 0 || start >= parent.childCount) return null;
  const end = Math.min(parent.childCount, start + count);
  const found: ProseMirrorNode[] = [];
  for (let index = start; index < end; index += 1) found.push(parent.child(index));
  return found;
}

// The blocks between two positions that start and end blocks of one parent, or null.
function siblingsBetween(doc: ProseMirrorNode, from: number, to: number): ProseMirrorNode[] | null {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if ($from.parent !== $to.parent || $from.textOffset > 0 || $to.textOffset > 0) return null;
  const found: ProseMirrorNode[] = [];
  for (let index = $from.index(); index < $to.index(); index += 1)
    found.push($from.parent.child(index));
  return found;
}

/** The range of sibling blocks each pending split or join of the decided suggestions takes. */
function decidedRuns(before: ProseMirrorNode, ids: ReadonlySet<string>) {
  const runs = new Map<string, { from: number; to: number; parent: ProseMirrorNode }>();
  const broken = new Set<string>();
  before.descendants((node, pos, parent) => {
    const split = text(node.attrs.suggestionSplitId);
    if (!split || !node.attrs.suggestionSplitKind || !parent) return true;
    if (!ids.has(suggestionOfPart(before, split) ?? split)) return false;
    const run = runs.get(split);
    if (run && run.parent !== parent) broken.add(split);
    runs.set(split, {
      from: Math.min(run?.from ?? pos, pos),
      to: Math.max(run?.to ?? 0, pos + node.nodeSize),
      parent,
    });
    return false;
  });
  for (const split of broken) runs.delete(split);
  return [...runs.values()];
}

// The document the other decision would have left, and how it moved positions.
function otherDecision(before: ProseMirrorNode, decision: SuggestionDecision, ids: Set<string>) {
  const tr = EditorState.create({ doc: before }).tr;
  decideSuggestions(tr, decision === 'accept' ? 'reject' : 'accept', { ids });
  return tr;
}

/**
 * The splits and joins a reader's own decision decided, each with both its forms, starting where
 * the decision left its first block. `ids` are the decided suggestions' ids and their parts'.
 */
export function decidedBlocksOf(
  tr: Transaction,
  {
    decision,
    ids,
    nextKey,
  }: { decision: SuggestionDecision; ids: Set<string>; nextKey: () => number },
): DecidedBlocks[] {
  const other = otherDecision(tr.before, decision, ids);
  const records: DecidedBlocks[] = [];
  for (const { from, to } of decidedRuns(tr.before, ids)) {
    const own = siblingsBetween(tr.doc, tr.mapping.map(from, -1), tr.mapping.map(to, 1));
    const theirs = siblingsBetween(
      other.doc,
      other.mapping.map(from, -1),
      other.mapping.map(to, 1),
    );
    const first = elementIdOf(own?.[0]);
    if (!own || !theirs || !first || elementIdOf(theirs[0]) !== first) continue;
    if (own.length === theirs.length) continue;
    const [accepted, rejected] = decision === 'accept' ? [own, theirs] : [theirs, own];
    records.push({ key: nextKey(), pos: tr.mapping.map(from, -1), first, accepted, rejected });
  }
  return records;
}
