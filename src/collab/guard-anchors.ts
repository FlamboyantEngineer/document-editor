import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import { listSuggestions, type Suggestion } from '../engine/suggestion-decisions.js';
import type { GuardPermissions } from './guard-comments.js';
import { mayChangeOthersSuggestions } from './guard-others.js';
import { createGuardPositions, type GuardPositions } from './guard-positions.js';
import type { RoomScope } from './room-scope.js';

export interface GuardAnchor {
  readonly id: string;
  readonly author: string | null;
  readonly from: unknown;
  readonly to: unknown;
  /** Each stretch of inline content the suggestion's marks cover, from its first to its last unit. */
  readonly runs: readonly GuardRun[];
}

/** A stretch of inline content, its start sticking to its first unit and its end to its last. */
interface GuardRun {
  readonly from: unknown;
  readonly to: unknown;
}

// The suggestions of a reading, listed once: a capture lists the reading the check before it read
// as the content after a change, and the next check reads it as the content before.
const listed = new WeakMap<Node, readonly Suggestion[]>();
function suggestionsOf(content: Node): readonly Suggestion[] {
  let suggestions = listed.get(content);
  if (!suggestions) listed.set(content, (suggestions = listSuggestions(content)));
  return suggestions;
}

// The marks that put text under a writer's suggestion.
const SUGGESTED_TEXT: ReadonlySet<string> = new Set(['insertion', 'deletion']);

// The stretches of inline content each suggestion's marks cover without a gap, by suggestion id.
function markRunsOf(content: Node): Map<string, { from: number; to: number }[]> {
  const runs = new Map<string, { from: number; to: number }[]>();
  content.descendants((node, pos) => {
    if (!node.isInline) return true;
    for (const mark of node.marks) {
      if (!SUGGESTED_TEXT.has(mark.type.name)) continue;
      const id = String(mark.attrs.dataId);
      const own = runs.get(id) ?? [];
      const last = own.at(-1);
      if (last?.to === pos) last.to = pos + node.nodeSize;
      else own.push({ from: pos, to: pos + node.nodeSize });
      runs.set(id, own);
    }
    return false;
  });
  return runs;
}

// Which way a suggestion's end sticks: to its last character, so text typed right after it, which
// is not part of it, does not stretch it; for a change of text formatting alone, whose mark text
// typed at its end takes, to what follows, as the mark does.
function endAssociation(content: Node, suggestion: Suggestion): number {
  const formatsText =
    suggestion.formatted &&
    !suggestion.inserted &&
    !suggestion.deleted &&
    suggestion.objects.length === 0 &&
    content.resolve(suggestion.to).parent.inlineContent;
  return formatsText ? 0 : -1;
}

/**
 * Anchors an earlier capture placed, by suggestion id, with the one textblock that held each, and
 * the suggestions whose marks each textblock of that capture held.
 */
interface GuardAnchorCache {
  readonly anchors: Map<string, { readonly block: Node; readonly anchor: GuardAnchor }>;
  blocks: Map<Node, readonly string[]>;
}

/** An empty anchor cache, for the captures of one scope. */
export const createGuardAnchorCache = (): GuardAnchorCache => ({
  anchors: new Map(),
  blocks: new Map(),
});

// The suggestions whose marks a textblock's inline content holds.
function suggestionsIn(block: Node): readonly string[] {
  const ids = new Set<string>();
  block.forEach((child) => {
    for (const mark of child.marks)
      if (SUGGESTED_TEXT.has(mark.type.name)) ids.add(String(mark.attrs.dataId));
  });
  return [...ids];
}

// The suggestions with marks in a textblock that is new to this capture or that it no longer
// holds, whose runs may have changed anywhere; the capture's textblocks go to the cache.
function touchedSuggestions(blocks: readonly Node[], cache: GuardAnchorCache): Set<string> {
  const touched = new Set<string>();
  const next = new Map<Node, readonly string[]>();
  for (const block of blocks) {
    let ids = cache.blocks.get(block);
    if (!ids) for (const id of (ids = suggestionsIn(block))) touched.add(id);
    next.set(block, ids);
  }
  for (const [block, ids] of cache.blocks)
    if (!next.has(block)) for (const id of ids) touched.add(id);
  cache.blocks = next;
  return touched;
}

// The textblock that holds the whole of a stretch of a document, if one does, found by search over
// one walk of the document's textblocks.
function textblocksOf(content: Node): {
  blocks: readonly Node[];
  holder: (stretch: { from: number; to: number }) => Node | null;
} {
  const starts: number[] = [];
  const blocks: Node[] = [];
  content.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    starts.push(pos + 1);
    blocks.push(node);
    return false;
  });
  const holder = ({ from, to }: { from: number; to: number }) => {
    let [low, high] = [0, starts.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((starts[middle] as number) <= from) low = middle + 1;
      else high = middle;
    }
    const block = blocks[low - 1];
    return block && to <= (starts[low - 1] as number) + block.content.size ? block : null;
  };
  return { blocks, holder };
}

/**
 * Anchors follow surrounding edits and decisions, while a deleted/reinserted proposal loses its
 * place. A suggestion's start sticks to its first character and its end as `endAssociation` says,
 * so text typed right before or right after it that is not part of it moves neither
 * (DOCE-COLLAB-7.2). Each run of text its marks cover is held the same way, for where text the room
 * held may carry it after a change (`laysOthersSuggestion`). A suggestion whose textblock a change
 * left as it was keeps the anchor `cache` holds for it while no textblock the change made or took
 * away holds its marks: its text is the same shared text, which the anchor follows, so only the
 * suggestions the change touched are placed again.
 */
export function captureGuardAnchors(
  scope: RoomScope,
  content: Node | null,
  cache: GuardAnchorCache = createGuardAnchorCache(),
): readonly GuardAnchor[] {
  const suggestions = content ? suggestionsOf(content) : [];
  if (!content || !suggestions.length) {
    cache.anchors.clear();
    cache.blocks.clear();
    return [];
  }
  let positions: GuardPositions | null = null;
  let runs: ReturnType<typeof markRunsOf> | null = null;
  const place = (suggestion: Suggestion): GuardAnchor => {
    positions ??= createGuardPositions(scope.content, content);
    runs ??= markRunsOf(content);
    return anchorOf(suggestion, { content, positions, runs });
  };
  const { blocks, holder } = textblocksOf(content);
  const touched = touchedSuggestions(blocks, cache);
  const placed = suggestions.map((suggestion) => {
    const block = holder(suggestion);
    const kept = block && !touched.has(suggestion.id) && cache.anchors.get(suggestion.id);
    return { block, anchor: kept && kept.block === block ? kept.anchor : place(suggestion) };
  });
  cache.anchors.clear();
  for (const { block, anchor } of placed)
    if (block) cache.anchors.set(anchor.id, { block, anchor });
  return placed.map(({ anchor }) => anchor);
}

// A suggestion's anchor, placed in the shared content.
function anchorOf(
  suggestion: Suggestion,
  {
    content,
    positions,
    runs,
  }: {
    content: Node;
    positions: GuardPositions;
    runs: ReturnType<typeof markRunsOf>;
  },
): GuardAnchor {
  const association = endAssociation(content, suggestion);
  const from = positions.toRelativeJSON(suggestion.from);
  const to = positions.toRelativeJSON(suggestion.to, association);
  // A run that is the whole suggestion is held where the suggestion is.
  const place = ({ from: start, to: end }: { from: number; to: number }) => ({
    from: start === suggestion.from ? from : positions.toRelativeJSON(start),
    to: end === suggestion.to && association === -1 ? to : positions.toRelativeJSON(end, -1),
  });
  const held = (runs.get(suggestion.id) ?? []).map(place);
  return { id: suggestion.id, author: suggestion.author, from, to, runs: held };
}

interface AnchorCheck {
  scope: RoomScope;
  actor: string | null;
  permissions: GuardPermissions;
  /** The content before the change, for a reading fitted to the schema (DOCE-COLLAB-7.4). */
  before: Node | null;
  /**
   * Whether the content is the reading fitted to the schema of a change the exact replay refused,
   * whose structure is not the shared content's. An exact reading whose positions cannot be built
   * throws, and the change is refused.
   */
  fitted: boolean;
  /** The positions of the content in the shared content, built when first asked for. */
  positions: () => GuardPositions;
}

const textOf = (content: Node, { from, to }: { from: number; to: number }) =>
  content.textBetween(from, to, '\n', '\ufffc');

/**
 * A suggestion's text with a line feed before each block that starts in it, left out only before a
 * block holding a suggested break that `other` does not hold: a break added or taken back is the
 * one difference two readings may show, so a join or split without a record still counts.
 */
function breakReading(content: Node, range: { from: number; to: number }, other: Node) {
  let text = '';
  content.nodesBetween(range.from, range.to, (node, pos) => {
    if (!node.isBlock || !(node.isTextblock || node.isLeaf)) return node.isBlock;
    const id = breakOf(node)?.id;
    if (pos >= range.from && (!id || holdsBreak(other, id))) text += '\n';
    const end = Math.min(range.to, pos + node.nodeSize);
    text += content.textBetween(Math.max(range.from, pos), end, '', '\ufffc');
    return false;
  });
  return text;
}

// The pending split or join whose struck block holds a position, if any.
function struckSplitAt(content: Node, pos: number): string | null {
  const block = content.resolve(pos).parent;
  const id: unknown = block.attrs.suggestionSplitId;
  return block.attrs.suggestionSplitKind === 'deletion' && typeof id === 'string' && id ? id : null;
}

// Whether a split or join is still pending in a document.
function isPendingSplit(content: Node, id: string): boolean {
  let found = false;
  content.descendants((node) => {
    found ||= node.attrs.suggestionSplitId === id;
    return !found && !node.isTextblock;
  });
  return found;
}

/**
 * Whether a suggestion read in the struck block of a pending split or join, which copied it into
 * the blocks it inserts (DOCE-SUGGESTIONS-1.4), is now read in its copy because the split was
 * decided, or the other way round because a decided split was brought back (DOCE-COLLAB-7.7); or
 * read after a suggested break that was decided or brought back, or a change of its block's type,
 * which moved its text: the same writer's, with the same text.
 */
function movedWithSplit(
  { before, after }: { before: Node; after: Node },
  held: { from: number; to: number; author: string | null },
  now: { from: number; to: number; author: string | null },
): boolean {
  if (held.author !== now.author) return false;
  if (textOf(before, held) !== textOf(after, now)) {
    // A suggested break added inside its text, or one taken out of it again, moves part of its
    // text into another block, its words the same.
    return breakReading(before, held, after) === breakReading(after, now, before);
  }
  // On the tree layout a change of its block's type writes the block's text anew in a new block.
  const [was, is] = [before.resolve(held.from).parent, after.resolve(now.from).parent];
  if (was.type !== is.type && was.attrs.dataId && was.attrs.dataId === is.attrs.dataId) return true;
  const decided = struckSplitAt(before, held.from);
  const restored = struckSplitAt(after, now.from);
  const joined = breakAt(before, held.from);
  const parted = breakAt(after, now.from);
  return (
    (decided !== null && !isPendingSplit(after, decided)) ||
    (restored !== null && !isPendingSplit(before, restored)) ||
    (joined !== null && !holdsBreak(after, joined)) ||
    (parted !== null && !holdsBreak(before, parted))
  );
}

// The content of the textblock that ends right before a position between blocks, if any.
function textblockBefore(content: Node, pos: number): { from: number; to: number } | null {
  const $pos = content.resolve(pos);
  if ($pos.parent.inlineContent) return null;
  let node = $pos.nodeBefore;
  let end = pos;
  while (node && !node.isTextblock && node.lastChild) {
    end -= 1;
    node = node.lastChild;
  }
  return node?.isTextblock ? { from: end - node.nodeSize + 1, to: end - 1 } : null;
}

/**
 * Whether a whole-block suggestion's end, held on the last unit of its last textblock, is still in
 * that textblock, now ending where the suggestion does: in the flowing layout no unit stands for a
 * block's end, so text typed at the end of another writer's suggested block, which joins it, moves
 * the unit the end was held on (DOCE-COLLAB-6.10).
 */
function endsInSameBlock(
  content: Node,
  positions: GuardPositions,
  end: { value: unknown; pos: number },
): boolean {
  const block = textblockBefore(content, end.pos);
  return block !== null && positions.isBetween(end.value, block);
}

// Whether a suggestion was and is wholly in one textblock the change left as it was: the same text
// under the same marks, which its anchor still names.
function keptTextblocks(before: Node | null, after: Node) {
  if (!before) return () => false;
  const blockBefore = textblocksOf(before).holder;
  const blockAfter = textblocksOf(after).holder;
  return (was: Suggestion, is: Suggestion) => {
    const block = blockAfter(is);
    return block !== null && block === blockBefore(was);
  };
}

// The suggested break the block holding a position records, if any: on a layout that keeps each
// block's text apart, joining the block moves its text, and its suggestions, into the one before.
function breakAt(content: Node, pos: number): string | null {
  return breakOf(content.resolve(pos).parent)?.id ?? null;
}

// Whether a suggested break is still pending in a document.
function holdsBreak(content: Node, id: string): boolean {
  let found = false;
  content.descendants((node) => {
    found ||= breakOf(node)?.id === id;
    return !found && !node.isTextblock;
  });
  return found;
}

/** Remaining foreign proposals cannot be relocated or repurposed through another capability. */
export function hasGuardAnchors(
  anchors: readonly GuardAnchor[],
  content: Node | null,
  options: AnchorCheck,
): boolean {
  // A writer who may change other writers' suggestions may move them too (DOCE-COLLAB-7.2).
  if (!content || !anchors.length || mayChangeOthersSuggestions(options.permissions)) return true;
  const remaining = new Map(
    suggestionsOf(content).map((suggestion) => [suggestion.id, suggestion]),
  );
  // A fitted reading has no shared positions: each remaining foreign proposal keeps its text.
  const held = new Map(
    (options.before ? suggestionsOf(options.before) : []).map((each) => [each.id, each]),
  );
  // An exact reading whose shared positions cannot be built throws here, and the change is refused.
  if (!options.fitted) options.positions();
  const kept = keptTextblocks(options.before, content);
  return anchors.every((anchor) => {
    if (options.actor !== null && anchor.author === options.actor && options.permissions.suggest)
      return true;
    const suggestion = remaining.get(anchor.id);
    if (!suggestion) return true;
    const before = held.get(anchor.id);
    if (before && kept(before, suggestion)) return true;
    if (options.fitted) {
      return (
        !!before &&
        !!options.before &&
        before.author === suggestion.author &&
        textOf(options.before, before) === textOf(content, suggestion)
      );
    }
    if (isAnchored(anchor, suggestion, { content, positions: options.positions() })) return true;
    return (
      !!before &&
      !!options.before &&
      movedWithSplit({ before: options.before, after: content }, before, suggestion)
    );
  });
}

// Whether a suggestion is where its anchor holds it.
function isAnchored(
  anchor: GuardAnchor,
  suggestion: Suggestion,
  { content, positions }: { content: Node; positions: GuardPositions },
): boolean {
  const end = { value: anchor.to, pos: suggestion.to };
  const ends = positions.isAt(anchor.to, suggestion.to) || endsInSameBlock(content, positions, end);
  return ends && positions.isAt(anchor.from, suggestion.from);
}
