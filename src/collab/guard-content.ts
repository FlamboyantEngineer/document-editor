import type { Mark, Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import {
  decideSuggestions,
  listSuggestions,
  type Suggestion,
} from '../engine/suggestion-decisions.js';
import { canChangeGuardAttributes, canInsertGuardNode } from './guard-attributes.js';
import { keepsBreaks } from './guard-breaks.js';
import type { GuardPermissions } from './guard-comments.js';
import { restoredSuggestions, type TakenSuggestions } from './guard-decisions.js';
import { citedFootnotes, settleRejectedFootnotes } from './guard-footnotes.js';
import { canChangeGuardMarks } from './guard-marks.js';
import {
  growsInPlace,
  holdsOthersSuggestion,
  holdsSuggestedBlock,
  holdsSuggestionMark,
  mayChangeOthersSuggestions,
} from './guard-others.js';
import { readGuardProposals } from './guard-proposals.js';
import { readSplitCopies } from './guard-splits.js';
import { readContentChange } from './room-change-walk.js';

export interface ContentGuardOptions {
  before: Node;
  after: Node;
  actor: string | null;
  permissions: GuardPermissions;
  /** The suggestions the writer took away and may bring back (`GuardDecisions.takenBy`). */
  taken?: TakenSuggestions | undefined;
}

function original(node: Node, actor?: string | null): Node {
  const tr = EditorState.create({ doc: node }).tr;
  const ids =
    actor === undefined
      ? undefined
      : new Set(
          listSuggestions(node)
            .filter((suggestion) => actor !== null && suggestion.author === actor)
            .map((suggestion) => suggestion.id),
        );
  const cited = citedFootnotes(tr);
  decideSuggestions(tr, 'reject', { ids });
  settleRejectedFootnotes(tr, cited);
  const highlight = node.type.schema.marks.comment_highlight;
  if (highlight) tr.removeMark(0, tr.doc.content.size, highlight);
  return tr.doc;
}

// The proposals of `before` as they read once the suggestions a change decided are all accepted,
// or all rejected, as `fates` allows: a split that carries a decided suggestion
// (DOCE-SUGGESTIONS-1.4) changes with it, as deciding it in the struck block and the copies does.
function decidedReadings(
  before: Node,
  decided: ReadonlySet<string>,
  fates: readonly ('accept' | 'reject')[],
) {
  return fates.map((how) => {
    const tr = EditorState.create({ doc: before }).tr;
    decideSuggestions(tr, how, { ids: decided });
    return readGuardProposals(tr.doc);
  });
}

type Proposals = ReturnType<typeof readGuardProposals>;

/**
 * Whether a proposal the change rewrote reads as it would once the suggestions the change decided
 * are decided: a decider may accept or reject them, a writer withdraw their own.
 */
function keptByDecision(
  { before, actor, permissions }: ContentGuardOptions,
  { previous, next }: { previous: Proposals; next: Proposals },
): (id: string, signature: string) => boolean {
  const gone = previous.list.filter((each) => !next.byId.has(each.id));
  const own = actor !== null && gone.every((each) => each.author === actor);
  const fates = permissions.decide
    ? (['accept', 'reject'] as const)
    : own
      ? (['reject'] as const)
      : [];
  let readings: Proposals[] | null = null;
  return (id, signature) => {
    if (!gone.length || !fates.length) return false;
    readings ??= decidedReadings(before, new Set(gone.map((each) => each.id)), fates);
    return readings.some((reading) => reading.byId.get(id)?.signature === signature);
  };
}

function canChangeProposals(options: ContentGuardOptions): boolean {
  const { before, after, actor, permissions } = options;
  const previous = readGuardProposals(before);
  const next = readGuardProposals(after);
  const changed = next.list.filter(
    (suggestion) => !previous.signatures.has(next.byId.get(suggestion.id)?.signature ?? ''),
  );
  const decides = keptByDecision(options, { previous, next });
  // A writer who may edit and decide may change another writer's suggestion the content holds,
  // which stays that writer's (DOCE-COLLAB-7.2).
  const others = mayChangeOthersSuggestions(permissions);
  const keepsWriter = (suggestion: Suggestion) =>
    permissions.manageProposals === true ||
    (others && previous.byId.get(suggestion.id)?.suggestion.author === suggestion.author);
  const breaksKept = keepsBreaks(before, after);
  // Whether another writer's suggestion reads as it did, its text, blocks and breaks.
  const unchanged = (held: Suggestion, now: { suggestion: Suggestion; signature: string }) =>
    now.signature === previous.byId.get(held.id)?.signature && breaksKept(held, now.suggestion);
  for (const suggestion of previous.list) {
    if (actor !== null && suggestion.author === actor) continue;
    const candidate = next.byId.get(suggestion.id);
    if (
      candidate
        ? !keepsWriter(candidate.suggestion) &&
          !unchanged(suggestion, candidate) &&
          !decides(suggestion.id, candidate.signature)
        : !permissions.decide
    )
      return false;
  }
  if (
    changed.some(
      (suggestion) =>
        !keepsWriter(suggestion) &&
        (actor === null || suggestion.author !== actor) &&
        !decides(suggestion.id, next.byId.get(suggestion.id)?.signature ?? ''),
    )
  )
    return false;
  if (
    !permissions.decide &&
    previous.list.some((suggestion) => !next.byId.has(suggestion.id)) &&
    !original(before).eq(original(after))
  )
    return false;
  if (!permissions.suggest && changed.length > 0) return false;
  return true;
}

/**
 * Structural permission checks independent of update encoding and transaction origins. A writer's
 * new suggested split is judged with the other suggestions it copies read as its own text, and
 * refused when it does not copy them faithfully (`readSplitCopies`). A change that brings back
 * suggestions the writer took away is judged as taking them away again (`isRestoration`).
 */
export function checkDocumentChange(options: ContentGuardOptions): boolean {
  const { before, after, actor, permissions } = options;
  const judged = readSplitCopies(before, after, { actor, edit: permissions.edit });
  if (judged !== null && checkJudgedChange({ ...options, after: judged })) return true;
  return isRestoration(options);
}

// A change that brings back suggestions the writer's own admitted changes took away, as undoing
// their decision does: each as it was when it went, no other suggestion brought in or changed, and
// taking them away again a change the writer may make (DOCE-COLLAB-7.7).
function isRestoration({ before, after, actor, permissions, taken }: ContentGuardOptions): boolean {
  if (!taken) return false;
  // A split brought back copies the other suggestions it carried, read as its own text.
  const judged = readSplitCopies(before, after, { actor, edit: permissions.edit });
  if (judged === null || restoredSuggestions(before, judged, taken) === null) return false;
  return checkDocumentChange({ before: after, after: before, actor, permissions });
}

// Reads a change with its marks, attributes and inserted nodes inspected: what it needs, or null
// when one of them, or how far it extends other writers' suggestions, is not the writer's to make.
function readInspectedChange({ before, after, actor, permissions }: ContentGuardOptions) {
  let allowed = true;
  const held = (mark: Mark) => holdsSuggestionMark(before, mark);
  const othersId = (mark: Mark) => holdsOthersSuggestion(before, mark);
  const grown = new Map<string, boolean>();
  const extended = (mark: Mark) => {
    const id = String(mark.attrs.dataId);
    grown.set(id, grown.get(id) === true || mark.type.name === 'deletion');
  };
  // A writer who may change other writers' suggestions may carry their parts to other blocks.
  const heldBlock = mayChangeOthersSuggestions(permissions)
    ? (node: Node) => holdsSuggestedBlock(before, node, actor)
    : undefined;
  const nodeOptions = { actor, permissions, held: heldBlock };
  const change = readContentChange(before, after, {
    marks: (a, b) => {
      if (!canChangeGuardMarks(a, b, { actor, permissions, held, othersId, extended }))
        allowed = false;
    },
    nodes: (a, b) => {
      if (!canChangeGuardAttributes(a, b, nodeOptions)) allowed = false;
    },
    inserted: (node) => {
      if (!permissions.manageProposals && !canInsertGuardNode(node, actor, heldBlock))
        allowed = false;
    },
  });
  return allowed && growsInPlace(before, after, grown) ? change : null;
}

function checkJudgedChange(options: ContentGuardOptions): boolean {
  const { before, after, actor, permissions } = options;
  if (before.eq(after)) return true;
  const change = readInspectedChange(options);
  if (!change) return false;
  if (change.needs.has('comment') && !permissions.comment) return false;
  if (!canChangeProposals({ before, after, actor, permissions })) return false;
  if (change.proposed.size > 0 && !permissions.suggest) return false;
  if (permissions.edit) return true;
  if (!permissions.suggest && !permissions.decide) return false;
  if (change.needs.has('edit')) return false;
  if (permissions.decide) return true;
  const author = permissions.manageProposals ? undefined : actor;
  return original(before, author).eq(original(after, author));
}
