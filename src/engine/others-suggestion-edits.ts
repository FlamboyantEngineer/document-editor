// Direct edits of another writer's pending suggestion (DOCE-SUGGESTIONS-1.15). A writer who may
// decide suggestions may change one, as they could accept it and edit its text anyway; anyone else
// would have the room refuse the change and cut them off (DOCE-COLLAB-7.2), so the editor refuses
// it first and says why.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { listSuggestions, type Suggestion } from './suggestion-decisions.js';
import { isDirectEdit, refusedChange } from './suggestion-refusal.js';

const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);

const isOthers = (mark: Mark, author: string | null) =>
  SUGGESTION_MARKS.has(mark.type.name) && (author === null || mark.attrs.dataAuthor !== author);

// What a suggestion does, as the room compares it: who made it and what it inserts, deletes and
// formats.
const reading = (suggestion: Suggestion) =>
  JSON.stringify([
    suggestion.author,
    suggestion.inserted,
    suggestion.deleted,
    suggestion.formatted,
  ]);

// Whether another writer's suggestion is gone or does something else after a change.
function changesOthersReading(
  before: ProseMirrorNode,
  after: ProseMirrorNode,
  author: string | null,
) {
  const now = new Map(listSuggestions(after).map((each) => [each.id, each]));
  return listSuggestions(before).some((suggestion) => {
    if (author !== null && suggestion.author === author) return false;
    const next = now.get(suggestion.id);
    return !next || reading(next) !== reading(suggestion);
  });
}

// Whether content holds text or a block another writer's suggestion marks.
function holdsOthers(
  content: ProseMirrorNode | { forEach: ProseMirrorNode['forEach'] },
  author: string | null,
) {
  let found = false;
  const visit = (node: ProseMirrorNode) => {
    found ||= node.marks.some((mark) => isOthers(mark, author));
    found ||=
      Boolean(node.attrs.suggestionSplitKind) &&
      (author === null || node.attrs.dataAuthor !== author);
    if (!found && !node.isLeaf) node.forEach(visit);
  };
  content.forEach(visit);
  return found;
}

// Whether a range of a document holds text another writer suggested inserting, whose formatting
// a direct change would change with it.
function formatsOthersInsertion(
  doc: ProseMirrorNode,
  { from, to }: { from: number; to: number },
  author: string | null,
) {
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    found ||= node.marks.some((mark) => mark.type.name === 'insertion' && isOthers(mark, author));
    return !found;
  });
  return found;
}

// Whether a step takes on another writer's suggestion: content it inserts carries one, as text
// typed inside their suggestion does, or it formats text they suggested inserting or a block they
// suggested.
function stepTakesOthers(step: Step, doc: ProseMirrorNode, author: string | null): boolean {
  if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep)
    return holdsOthers(step.slice.content, author);
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep)
    return formatsOthersInsertion(doc, step, author);
  if (
    step instanceof AttrStep ||
    step instanceof AddNodeMarkStep ||
    step instanceof RemoveNodeMarkStep
  ) {
    const node = doc.nodeAt(step.pos);
    return Boolean(node && holdsOthers({ forEach: (f) => f(node, 0, 0) }, author));
  }
  return false;
}

/**
 * A change the writer makes without suggesting, as it is, or, when it changes another writer's
 * pending suggestion and the writer may not decide suggestions, in its place a change that records
 * why (`othersSuggestion`): text typed inside the suggestion or right after a suggested format
 * change that takes it, part of its text deleted, its text formatted, or the suggestion gone.
 */
export function keepOthersSuggestions(
  tr: Transaction,
  state: EditorState,
  { author = null }: { author?: string | null } = {},
): Transaction {
  if (!isDirectEdit(tr) || !listSuggestions(state.doc).length) return tr;
  const takes = tr.steps.some((step, index) =>
    stepTakesOthers(step, tr.docs[index] ?? tr.doc, author),
  );
  return takes || changesOthersReading(state.doc, tr.doc, author)
    ? refusedChange(state, 'othersSuggestion')
    : tr;
}
