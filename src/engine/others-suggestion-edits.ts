// Direct edits of another writer's pending suggestion (DOCE-SUGGESTIONS-1.15). A writer who may
// decide suggestions may change one, as they could accept it and edit its text anyway; anyone else
// would have the room refuse the change and cut them off (DOCE-COLLAB-7.2), so the editor refuses
// it first and says why.

import { Fragment, type Mark, type Node as ProseMirrorNode } from 'prosemirror-model';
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
import { movesOthers } from './others-suggestion-places.js';
import { breakOf } from './suggested-breaks.js';
import { blockFormatOf } from './suggested-formatting.js';
import { listSuggestions, type Suggestion } from './suggestion-decisions.js';
import { isDirectEdit, refusedChange } from './suggestion-refusal.js';

const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);

const isOthers = (mark: Mark, author: string | null) =>
  SUGGESTION_MARKS.has(mark.type.name) && (author === null || mark.attrs.dataAuthor !== author);

// A change to a suggested break can leave all the suggestion's text untouched.
const reading = (suggestion: Suggestion) =>
  JSON.stringify([
    suggestion.author,
    suggestion.inserted,
    suggestion.deleted,
    suggestion.formatted,
    suggestion.breaks,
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

// The blocks another writer's suggested split, join or whole blocks make, by suggestion and kind.
function othersBlocks(doc: ProseMirrorNode, author: string | null): string[] {
  const blocks: string[] = [];
  doc.descendants((node) => {
    const kind = String(node.attrs.suggestionSplitKind ?? '');
    if (kind && (author === null || node.attrs.dataAuthor !== author))
      blocks.push(`${String(node.attrs.suggestionSplitId)}:${kind}`);
    return !node.isTextblock;
  });
  return blocks.sort();
}

// Whether a change takes away or adds a block of another writer's suggested split or join, as
// Backspace at the start of the block their split makes joins it.
const changesOthersBlocks = (
  before: ProseMirrorNode,
  after: ProseMirrorNode,
  author: string | null,
) => othersBlocks(before, author).join('\n') !== othersBlocks(after, author).join('\n');

// The places in a document where a block that is no text would move another writer's suggested
// text into a block of its own: inside a text block before the end of their suggested text, and
// right before a block their split or join makes, between its halves.
function othersTextRanges(doc: ProseMirrorNode, author: string | null): [number, number][] {
  const ranges: [number, number][] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const split = Boolean(node.attrs.suggestionSplitKind);
    if (split && (author === null || node.attrs.dataAuthor !== author))
      ranges.push([pos - 1, pos + node.nodeSize - 1]);
    else {
      // Up to the end of the last of their suggested text: a block put after it moves none.
      let last = -1;
      node.forEach((child, offset) => {
        if (holdsOthers(Fragment.from(child), author)) last = pos + 1 + offset + child.nodeSize;
      });
      if (last >= 0) ranges.push([pos + 1, last]);
    }
    return false;
  });
  return ranges;
}

// Whether a step puts a block that is no text inside a run of another writer's suggested text, as
// pasting a table or putting a page break in the paragraph does: the room reads the text that
// moves after it as written anew (DOCE-COLLAB-7.2). Enter there splits the text alone.
function putsObjectsInOthersText(
  tr: Transaction,
  before: ProseMirrorNode,
  author: string | null,
): boolean {
  const ranges = othersTextRanges(before, author);
  if (!ranges.length) return false;
  return tr.steps.some((step, index) => {
    if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return false;
    let objects = false;
    step.slice.content.descendants((node) => {
      objects ||= node.isBlock && !node.isTextblock;
      return !objects && !node.isTextblock;
    });
    const map = tr.mapping.slice(0, index);
    return (
      objects &&
      ranges.some(([from, to]) => step.from > map.map(from, 1) && step.from < map.map(to, -1))
    );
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
    found ||= blockPartsByOthers(node, author);
    if (!found && !node.isLeaf) node.forEach(visit);
  };
  content.forEach(visit);
  return found;
}

// Whether a block carries another writer's suggested break or block format change.
function blockPartsByOthers(node: ProseMirrorNode, author: string | null): boolean {
  const others = (writer: string | null | undefined) =>
    writer !== undefined && (author === null || writer !== author);
  return others(breakOf(node)?.author) || others(blockFormatOf(node)?.author);
}

/**
 * Whether a change, while suggesting, puts in a copy of a block that holds another writer's pending
 * suggestion, as moving a layout section past it does: the copy would be theirs in two places,
 * which only a writer who may decide suggestions may make (DOCE-COLLAB-7.2).
 */
export function copiesOthersBlocks(tr: Transaction, author: string | null): boolean {
  return tr.steps.some((step) => {
    if (!(step instanceof ReplaceStep)) return false;
    const { content, openStart, openEnd } = step.slice;
    let found = false;
    // A block the slice cuts open is the rest of one in place, as Enter splits a block.
    content.forEach((child, _, index) => {
      const open =
        (index === 0 && openStart > 0) || (index === content.childCount - 1 && openEnd > 0);
      found ||=
        !open && child.isBlock && holdsOthers({ forEach: (visit) => visit(child, 0, 0) }, author);
    });
    return found;
  });
}

// Whether a step puts content holding another writer's suggestion in a new block,
// as wrapping a paragraph in a list does: the room reads that content as written anew, under marks
// that are not the writer's (DOCE-COLLAB-7.2). Changing only a block's type keeps its content.
function rewrapsOthers(step: ReplaceAroundStep, doc: ProseMirrorNode, author: string | null) {
  const retypes =
    step.insert === 1 &&
    step.gapFrom === step.from + 1 &&
    step.gapTo === step.to - 1 &&
    step.slice.content.childCount === 1;
  if (retypes) return false;
  let found = false;
  doc.nodesBetween(step.gapFrom, step.gapTo, (node) => {
    found ||= node.marks.some((mark) => isOthers(mark, author));
    return !found;
  });
  return found;
}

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
  if (step instanceof ReplaceAroundStep && rewrapsOthers(step, doc, author)) return true;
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
  return takes ||
    changesOthersReading(state.doc, tr.doc, author) ||
    changesOthersBlocks(state.doc, tr.doc, author) ||
    putsObjectsInOthersText(tr, state.doc, author) ||
    movesOthers(tr, state.doc, author)
    ? refusedChange(state, 'othersSuggestion')
    : tr;
}
