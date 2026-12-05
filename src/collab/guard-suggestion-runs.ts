// Where a change may put another writer's suggestion (DOCE-COLLAB-7.2): on text it inserts, or on
// text that suggestion held before. Text the room held outside it does not take it from anyone but
// its writer, so a writer who may change others' suggestions cannot take part of one off one end
// and lay the same amount on the text beside it. In the flowing layout a split, a join or a change
// of type keeps every unit of text the item it was (DOCE-COLLAB-6.10), so the room's own items say
// which text a change inserted.

import type { IdSet } from '@y/y';
import type { Node } from 'prosemirror-model';
import type { GuardAnchor } from './guard-anchors.js';
import type { GuardPositions } from './guard-positions.js';

const SUGGESTED_TEXT: ReadonlySet<string> = new Set(['insertion', 'deletion']);

// The suggestion ids a block's inline content is marked with.
function suggestionsIn(block: Node): string[] {
  const ids: string[] = [];
  block.descendants((node) => {
    for (const mark of node.marks)
      if (SUGGESTED_TEXT.has(mark.type.name)) ids.push(String(mark.attrs.dataId));
    return true;
  });
  return ids;
}

/**
 * The suggestions each struck block of a split or join the change decided takes back from the
 * blocks the split inserted, by the struck block's element id: rejecting the split gives the
 * struck block back the text its copies held (DOCE-COLLAB-7.7).
 */
function returnedWithSplits(before: Node, after: Node): Map<string, Set<string>> {
  const pending = new Set<unknown>();
  after.descendants((node) => {
    if (node.attrs.suggestionSplitId) pending.add(node.attrs.suggestionSplitId);
    return !node.isTextblock;
  });
  const struck = new Map<string, unknown>();
  const copied = new Map<unknown, Set<string>>();
  before.descendants((node) => {
    const split: unknown = node.attrs.suggestionSplitId;
    if (!node.isTextblock || !split || pending.has(split)) return !node.isTextblock;
    if (node.attrs.suggestionSplitKind === 'deletion') struck.set(String(node.attrs.dataId), split);
    else
      for (const id of suggestionsIn(node))
        copied.set(split, copied.get(split)?.add(id) ?? new Set([id]));
    return false;
  });
  return new Map([...struck].map(([block, split]) => [block, copied.get(split) ?? new Set()]));
}

/**
 * Whether a change puts text the room held before it under another writer's suggestion where that
 * suggestion's marks did not cover it (`anchors`): only text the change inserts may take it, and a
 * struck block whose split the change decided takes back the suggestions its copies held.
 */
export function laysOthersSuggestion(
  anchors: readonly GuardAnchor[],
  { before, after }: { before: Node; after: Node },
  options: { author: string | null; inserted: IdSet; positions: () => GuardPositions },
): boolean {
  const byId = new Map(
    anchors.flatMap((anchor) =>
      anchor.author === options.author ? [] : [[anchor.id, anchor] as const],
    ),
  );
  if (byId.size === 0) return false;
  const { positions } = options;
  const isNew = (pos: number) => {
    const id = positions().idAt(pos);
    return id !== null && options.inserted.has(id.client, id.clock);
  };
  let returned: Map<string, Set<string>> | null = null;
  const isReturned = (pos: number, id: string) =>
    (returned ??= returnedWithSplits(before, after))
      .get(String(after.resolve(pos).parent.attrs.dataId))
      ?.has(id) ?? false;
  const held = (anchor: GuardAnchor, pos: number) =>
    anchor.runs.some((run) => positions().isWithin(pos, run)) || isNew(pos);
  // A textblock the change left as it was holds the same text under the same marks.
  const kept = new Set<Node>();
  before.descendants((node) => {
    if (node.isTextblock) kept.add(node);
    return !node.isTextblock;
  });
  let lays = false;
  after.descendants((node, pos) => {
    if (lays || kept.has(node)) return false;
    if (!node.isInline) return true;
    for (const mark of node.marks) {
      const anchor = SUGGESTED_TEXT.has(mark.type.name)
        ? byId.get(String(mark.attrs.dataId))
        : undefined;
      if (!anchor) continue;
      const units = node.isText ? node.nodeSize : 1;
      for (let at = pos; at < pos + units && !lays; at += 1) lays = !held(anchor, at);
      lays &&= !isReturned(pos, anchor.id);
    }
    return false;
  });
  return lays;
}
