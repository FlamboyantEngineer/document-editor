import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import { listSuggestions, type Suggestion } from '../engine/suggestion-decisions.js';
import type { GuardPermissions } from './guard-comments.js';
import { mayChangeOthersSuggestions } from './guard-others.js';
import { createGuardPositions } from './guard-positions.js';
import type { RoomScope } from './room-scope.js';

export interface GuardAnchor {
  readonly id: string;
  readonly author: string | null;
  readonly from: unknown;
  readonly to: unknown;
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
 * Anchors follow surrounding edits and decisions, while a deleted/reinserted proposal loses its
 * place. A suggestion's start sticks to its first character and its end as `endAssociation` says,
 * so text typed right before or right after it that is not part of it moves neither
 * (DOCE-COLLAB-7.2).
 */
export function captureGuardAnchors(
  scope: RoomScope,
  content: Node | null,
): readonly GuardAnchor[] {
  if (!content) return [];
  const suggestions = listSuggestions(content);
  if (!suggestions.length) return [];
  const positions = createGuardPositions(scope.content, content);
  return suggestions.map((suggestion) => ({
    id: suggestion.id,
    author: suggestion.author,
    from: positions.toRelativeJSON(suggestion.from),
    to: positions.toRelativeJSON(suggestion.to, endAssociation(content, suggestion)),
  }));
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
}

const textOf = (content: Node, { from, to }: { from: number; to: number }) =>
  content.textBetween(from, to, '\n', '\ufffc');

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
 * read after a suggested break that was decided or brought back, which moved its text: the same
 * writer's, with the same text.
 */
function movedWithSplit(
  { before, after }: { before: Node; after: Node },
  held: { from: number; to: number; author: string | null },
  now: { from: number; to: number; author: string | null },
): boolean {
  if (held.author !== now.author || textOf(before, held) !== textOf(after, now)) return false;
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
  const positions = options.fitted ? null : createGuardPositions(options.scope.content, content);
  const remaining = new Map(
    listSuggestions(content).map((suggestion) => [suggestion.id, suggestion]),
  );
  // A fitted reading has no shared positions: each remaining foreign proposal keeps its text.
  const held = new Map(
    (options.before ? listSuggestions(options.before) : []).map((each) => [each.id, each]),
  );
  return anchors.every((anchor) => {
    if (options.actor !== null && anchor.author === options.actor && options.permissions.suggest)
      return true;
    const suggestion = remaining.get(anchor.id);
    if (!suggestion) return true;
    if (!positions) {
      const before = held.get(anchor.id);
      return (
        !!before &&
        !!options.before &&
        before.author === suggestion.author &&
        textOf(options.before, before) === textOf(content, suggestion)
      );
    }
    if (
      positions.fromRelativeJSON(anchor.from) === suggestion.from &&
      positions.fromRelativeJSON(anchor.to) === suggestion.to
    )
      return true;
    const before = held.get(anchor.id);
    return (
      !!before &&
      !!options.before &&
      movedWithSplit({ before: options.before, after: content }, before, suggestion)
    );
  });
}
