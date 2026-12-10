// What a change of a room's content did to comments and suggestions, read from the content before
// and after it (DOCE-COLLAB-6.6). The two are compared rather than the Yjs change read op by op:
// a change may express the same edit in several ways, as marking the next equal character and
// inserting a plain one after it for a character typed before its twin.

import type { Mark, Node } from 'prosemirror-model';
import { UNTRACKED_MARKS } from '../engine/format-change-marks.js';
import { breakOf, type SuggestedBreak } from '../engine/suggested-breaks.js';
import { requireDefined } from '../utils/value-guards.js';
import {
  entryFootnote,
  type FootnoteSuggestions,
  readFootnoteSuggestions,
} from './room-change-footnotes.js';
import { alignsAsText, inJoinOrder, isSameElement, unpaired } from './room-change-joins.js';
import {
  type ContentChange,
  type ContentInspection,
  costOfReading,
  COSTS,
  createTally,
  type Tally,
} from './room-change-tally.js';
import {
  type Alignment,
  alignUnits,
  commonEnds,
  type Unit,
  type UnitCosts,
  unitsOf,
} from './room-change-units.js';
import { authorOf, deletionWriters, suggestionAuthor } from './room-change-writers.js';

const COMMENT_MARKS: ReadonlySet<string> = new Set(['comment_highlight']);
const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);
const SUGGESTED_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion']);
// The block attributes a suggestion sets, as `suggestions.ts` and `suggested-split.ts` do. The part
// of a split block a node is (`splitPartIndex`) is the pages' alone, which a room never holds.
const SUGGESTION_ATTRS: ReadonlySet<string> = new Set([
  'suggestionSplitKind',
  'suggestionSplitId',
  'suggestionFormat',
  'suggestionBreak',
]);

// A formatting mark, which a format change records (`UNTRACKED_MARKS` are not).
const isFormatting = (mark: Mark) => !UNTRACKED_MARKS.has(mark.type.name);

const hasMark = (marks: readonly Mark[], names: ReadonlySet<string>): boolean =>
  marks.some((mark) => names.has(mark.type.name));

const sameValue = <V>(a: V, b: V): boolean => JSON.stringify(a) === JSON.stringify(b);

// A node's attribute change: setting a suggestion's attributes proposes it; clearing them accepts
// a suggested insertion (a decision) or withdraws a suggested deletion; any other attribute is an
// edit.
function readAttrs(tally: Tally, a: Node, b: Node): void {
  const names = new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)]);
  const all = [...names].filter((name) => !sameValue(a.attrs[name], b.attrs[name]));
  if (all.includes('suggestionBreak')) readBreak(tally, breakOf(a), breakOf(b));
  const changed = all.filter((name) => name !== 'suggestionBreak');
  if (changed.length === 0) return;
  if (!changed.some((name) => SUGGESTION_ATTRS.has(name))) return tally.need('edit');
  if (b.attrs.suggestionSplitKind || b.attrs.suggestionFormat)
    tally.proposed(suggestionAuthor(tally.writers.after, b));
  else if (a.attrs.suggestionSplitKind === 'deletion')
    tally.withdrawn(suggestionAuthor(tally.writers.before, a));
  else tally.need('decide');
}

// A change of a block's suggested break: setting one proposes it; clearing a break taken away
// withdraws or rejects it, clearing a break added accepts it, a decision. A break rewritten in
// place clears the one it had too, so another writer's break is never taken over as one's own.
function readBreak(tally: Tally, was: SuggestedBreak | null, is: SuggestedBreak | null): void {
  if (is) tally.proposed(is.author);
  if (!was) return;
  if (was.change === 'delete') tally.withdrawn(was.author);
  else tally.need('decide');
}
const isSuggestion = (mark: Mark) => SUGGESTION_MARKS.has(mark.type.name);

// A change of marks. A suggestion mark added proposes it; an insertion mark taken off accepts it
// and a format suggestion taken off decides it, both decisions; a deletion mark taken off
// withdraws or rejects it. Formatting beside a format suggestion is the suggestion's own, as is the
// contributor mark an accepted insertion leaves, and formatting of text that stays a pending
// insertion; any other mark is an edit, and comment highlights alone are a comment.
function readMarks(tally: Tally, a: readonly Mark[], b: readonly Mark[]): void {
  const added = b.filter((mark) => !mark.isInSet(a));
  const removed = a.filter((mark) => !mark.isInSet(b));
  const changed = [...added, ...removed];
  if (changed.length === 0) return;
  for (const mark of added.filter(isSuggestion)) tally.proposed(authorOf(mark.attrs));
  // Text the change suggests as another insertion moved from one suggestion to another: it
  // withdraws the first, as rewriting it does. An insertion taken off text that keeps another it
  // had, as a split's copy of another writer's suggestion keeps the split's own, is accepted
  // (DOCE-SUGGESTIONS-1.4).
  const moved = added.some((mark) => mark.type.name === 'insertion');
  for (const mark of removed.filter(isSuggestion)) {
    const name = mark.type.name;
    if (name === 'deletion' || (name === 'insertion' && moved))
      tally.withdrawn(authorOf(mark.attrs));
    else tally.need('decide');
  }
  // Accepting an insertion leaves its writer's contributor mark in its place.
  const accepted = removed.some((mark) => mark.type.name === 'insertion') && !moved;
  const others = changed.filter(
    (mark) => !isSuggestion(mark) && !(accepted && mark.type.name === 'contributor'),
  );
  if (changed.some((mark) => mark.type.name === 'format_change')) return;
  // Formatting text that stays a pending insertion is part of what the insertion suggests: who may
  // set it is the marks' inspection to judge (DOCE-COLLAB-7.2).
  const pending = a.some((mark) => mark.type.name === 'insertion' && mark.isInSet(b));
  const edits = others.filter(
    (mark) => !COMMENT_MARKS.has(mark.type.name) && !(pending && isFormatting(mark)),
  );
  if (edits.length > 0) tally.need('edit');
  else if (others.some((mark) => COMMENT_MARKS.has(mark.type.name))) tally.need('comment');
}

// What a unit that goes needs: text or a block suggested as an insertion (or a suggested split)
// is withdrawn by its writer or rejected; text or a block suggested as a deletion goes when the
// deletion is accepted, a decision; any other text or block start is an edit.
function readGone(tally: Tally, unit: Unit): void {
  if (unit.isBlock && unit.node) return readGoneBlock(tally, unit.node);
  const insertion = unit.marks.find((mark) => mark.type.name === 'insertion');
  if (insertion) tally.withdrawn(authorOf(insertion.attrs));
  else if (unit.marks.some((mark) => mark.type.name === 'deletion')) tally.need('decide');
  else tally.need('edit');
}

// A block that goes: by its suggestion kind, or, with none, as its text when all of it is
// suggested, so withdrawing or deciding the text takes the block with it.
function readGoneBlock(tally: Tally, node: Node): void {
  const kind: unknown = node.attrs.suggestionSplitKind;
  const footnote = entryFootnote(node);
  if (footnote !== null && tally.footnotes.gone.has(footnote))
    return tally.withdrawn(tally.footnotes.gone.get(footnote) ?? null);
  if (kind === 'deletion') return tally.need('decide');
  if (kind) return tally.withdrawn(suggestionAuthor(tally.writers.before, node));
  // A block start that goes with a suggested break: accepting a break taken away, a decision, or
  // withdrawing or rejecting one added.
  const pending = breakOf(node);
  if (pending?.change === 'delete') return tally.need('decide');
  if (pending) return tally.withdrawn(pending.author);
  if (!isSuggestedBlock(node)) return tally.need('edit');
  node.descendants((child) => {
    if (child.isInline)
      readGone(tally, { text: null, node: child, isBlock: false, marks: child.marks });
    return !child.isInline;
  });
}

// The writer of a unit that comes as a suggested insertion, or undefined when it is not one: the
// entry of a footnote the change suggests comes with its marker.
function comeAuthor(unit: Unit, footnotes: FootnoteSuggestions): string | null | undefined {
  if (!unit.isBlock || !unit.node) {
    const mark = unit.marks.find((each) => each.type.name === 'insertion');
    return mark ? authorOf(mark.attrs) : undefined;
  }
  const footnote = entryFootnote(unit.node);
  if (footnote !== null && footnotes.come.has(footnote)) return footnotes.come.get(footnote);
  const pending = breakOf(unit.node);
  if (pending?.change === 'insert') return pending.author;
  if (unit.node.attrs.suggestionSplitKind !== 'insertion') return undefined;
  return authorOf(unit.node.attrs);
}

const unitCosts = (footnotes: FootnoteSuggestions): UnitCosts => ({
  gone: (unit) => costOfReading((tally) => readGone(tally, unit), footnotes),
  come: (unit) => (comeAuthor(unit, footnotes) === undefined ? COSTS.edit : COSTS.suggest),
  kept: (a, b) => costOfReading((tally) => readKept(tally, a, b), footnotes),
});

// Keeping a unit with other marks, or a block with other attributes.
function readKept(tally: Tally, a: Unit, b: Unit): void {
  tally.inspectMarks(a.marks, b.marks);
  if (a.isBlock && a.node && b.node) tally.inspectNode(a.node, b.node);
  if (a.isBlock && a.node && b.node) readAttrs(tally, a.node, b.node);
  readMarks(tally, a.marks, b.marks);
}

// The units a change aligns: kept ones change marks (and a block's attributes), what goes must be
// suggested, what comes the writer's own suggested insertion.
function readUnits(tally: Tally, { pairs, gone, come }: Alignment): void {
  for (const [was, is] of pairs) readKept(tally, was, is);
  for (const unit of gone) readGone(tally, unit);
  for (const unit of come) {
    tally.inspectMarks([], unit.marks);
    if (unit.isBlock && unit.node) tally.inspectInserted(unit.node);
    const author = comeAuthor(unit, tally.footnotes);
    if (author === undefined) tally.need('edit');
    else tally.proposed(author);
  }
}

// Reads aligned units; false, reading nothing, when they are too long to align.
function readAligned(tally: Tally, before: Unit[], after: Unit[]): boolean {
  const alignment = alignUnits(before, after, unitCosts(tally.footnotes));
  if (alignment) readUnits(tally, alignment);
  return alignment !== null;
}

// A block that deleting decides on or withdraws: one suggested, or all of whose text is.
function isSuggestedBlock(node: Node): boolean {
  if (node.attrs.suggestionSplitKind) return true;
  let suggested = true;
  node.descendants((child) => {
    if (child.isInline && !hasMark(child.marks, SUGGESTED_MARKS)) suggested = false;
    return suggested;
  });
  return suggested && node.content.size > 0;
}

// A block a change inserts: the writer's suggested block, all of whose text is suggested. Text in
// a block that takes no suggestion marks, as an equation's source, comes with the suggested block
// that holds it (DOCE-COLLAB-7.2).
function readInserted(tally: Tally, node: Node): void {
  const block: Unit = { text: null, node, isBlock: true, marks: node.marks };
  const units = [block];
  const insertion = node.type.schema.marks.insertion;
  const suggested = comeAuthor(block, tally.footnotes) !== undefined;
  const withBlock = (parent: Node) =>
    suggested && insertion !== undefined && !parent.type.allowsMarkType(insertion);
  node.descendants((child, _pos, parent) => {
    if (child.isInline && !(parent && withBlock(parent)))
      units.push({ text: null, node: child, isBlock: false, marks: child.marks });
    return !child.isInline;
  });
  readUnits(tally, { pairs: [], gone: [], come: units });
}
const units = (nodes: readonly Node[]) =>
  nodes.filter(alignsAsText).flatMap((node) => unitsOf(node, true));

// A run of text blocks, read as one text when it is short enough to align: whether it was. Suggested
// objects, lists and quotes among the blocks that go, as a join across them suggests deleting
// (DOCE-SUGGESTIONS-1.14), go on their own, and the text blocks around them align as one text, as
// do suggested objects among the blocks that come, as a table pasted between the halves of a
// suggested split (DOCE-SUGGESTIONS-1.12).
function readRunAsText(tally: Tally, gone: readonly Node[], come: readonly Node[]): boolean {
  const others = gone.filter((node) => !alignsAsText(node));
  const objects = come.filter((node) => !alignsAsText(node));
  if (!others.every(isSuggestedBlock) || !objects.every((node) => isComingBlock(tally, node)))
    return false;
  if (!readAligned(tally, units(gone), units(come))) return false;
  for (const node of others) readGoneBlock(tally, node);
  for (const node of objects) readInserted(tally, node);
  return true;
}

// A run read as one text (`readRunAsText`): whether it was. With objects among the blocks that
// come, only where that needs less than reading the run as replaced, as a whole suggested figure
// inserted beside text reads.
function readTextRun(tally: Tally, gone: readonly Node[], come: readonly Node[]): boolean {
  if (come.some((node) => !alignsAsText(node))) {
    const asText = costOfReading((each) => {
      if (!readRunAsText(each, gone, come)) each.need('edit');
    }, tally.footnotes);
    const replaced = costOfReading((each) => readReplaced(each, gone, come), tally.footnotes);
    if (asText >= replaced) return false;
  }
  return readRunAsText(tally, gone, come);
}

// A run replaced: what goes, then what comes.
function readReplaced(tally: Tally, gone: readonly Node[], come: readonly Node[]): void {
  for (const node of gone) readGoneBlock(tally, node);
  for (const node of come) readInserted(tally, node);
}

// A block that comes whole as a suggestion, as the paragraph typed over everything does
// (DOCE-SUGGESTIONS-1.11).
const isComingBlock = (tally: Tally, node: Node): boolean =>
  comeAuthor({ text: null, node, isBlock: true, marks: node.marks }, tally.footnotes) !== undefined;

// A run of changed children between two that stay: pairs by place when it holds as many children
// of the same types, as one text when it is all text blocks, and is replaced otherwise. A run of
// as many children that keeps some of them as they were in their places, as a block with no
// element id among retyped headings, is read in the stretches between those.
function readRun(tally: Tally, gone: readonly Node[], come: readonly Node[]): void {
  const paired = gone.length === come.length;
  if (paired && gone.every((node, index) => pairsInPlace(node, come[index])))
    gone.forEach((node, index) => readInPlace(tally, node, requireDefined(come[index], 'come')));
  else if (paired && gone.some((node, index) => node.eq(requireDefined(come[index], 'come'))))
    readAroundKept(tally, gone, come);
  else if (!readBesideInserted(tally, gone, come) && !readTextRun(tally, gone, come))
    readReplaced(tally, gone, come);
}

// A run that keeps its children in their places beside suggested blocks inserted before or after
// them, as typing over everything inserts its paragraph before the tables it suggests deleting
// (DOCE-SUGGESTIONS-1.12): whether it was one.
function readBesideInserted(tally: Tally, gone: readonly Node[], come: readonly Node[]): boolean {
  const extra = come.length - gone.length;
  if (extra <= 0) return false;
  const coming = (nodes: readonly Node[]) => nodes.every((node) => isComingBlock(tally, node));
  const pairs = (kept: readonly Node[]) =>
    gone.every((node, index) => pairsInPlace(node, kept[index]));
  for (const [inserted, kept] of [
    [come.slice(0, extra), come.slice(extra)],
    [come.slice(-extra), come.slice(0, -extra)],
  ] as const) {
    if (!coming(inserted) || !pairs(kept)) continue;
    for (const node of inserted) readInserted(tally, node);
    gone.forEach((node, index) => readInPlace(tally, node, requireDefined(kept[index], 'kept')));
    return true;
  }
  return false;
}

// Whether two children in one place read as one: of one type, or text blocks whose text aligns, as
// a heading Clear formatting makes a paragraph again beside a table it formats.
const pairsInPlace = (a: Node, b: Node | undefined): boolean =>
  b !== undefined &&
  (a.type === b.type || (alignsAsText(a) && alignsAsText(b)) || isRetypedCell(a, b));

// Two table cells of which one became a header cell or back, as toggling a header row makes them:
// a direct edit of the cell, its content read as kept.
const isRetypedCell = (a: Node, b: Node): boolean =>
  isCell(a) && isCell(b) && a.type.spec.content === b.type.spec.content;
const isCell = (node: Node): boolean => {
  const role: unknown = node.type.spec.tableRole;
  return role === 'cell' || role === 'header_cell';
};

// Two children in one place: as one node of one type, a retyped cell, or as one text.
function readInPlace(tally: Tally, a: Node, b: Node): void {
  if (a.type === b.type) return readNode(tally, a, b);
  if (isRetypedCell(a, b)) {
    tally.need('edit');
    return readChildren(tally, a.children, b.children);
  }
  if (readTextRun(tally, [a], [b])) return;
  readGoneBlock(tally, a);
  readInserted(tally, b);
}

// A run of as many children before and after, read in the stretches between the children it
// keeps as they were in their places.
function readAroundKept(tally: Tally, gone: readonly Node[], come: readonly Node[]): void {
  let from = 0;
  gone.forEach((node, index) => {
    if (!node.eq(requireDefined(come[index], 'come'))) return;
    if (index > from) readRun(tally, gone.slice(from, index), come.slice(from, index));
    from = index + 1;
  });
  if (from < gone.length) readRun(tally, gone.slice(from), come.slice(from));
}

// The changed children: text blocks as one text when short enough, which follows text from block
// to block as deciding a suggested split moves it; otherwise paired as the same element by id, in
// order, with the runs between pairs read on their own.
function readChildren(tally: Tally, a: readonly Node[], b: readonly Node[]): void {
  const ends = commonEnds(a, b, (x, y) => x.eq(y));
  const gone = a.slice(ends.start, a.length - ends.end);
  const come = inJoinOrder(gone, b.slice(ends.start, b.length - ends.end));
  if (readTextRun(tally, gone, come)) return;
  let from = 0;
  let to = 0;
  for (let index = 0; index < gone.length; index += 1) {
    const node = requireDefined(gone[index], 'gone[index]');
    const match = come.findIndex((other, at) => at >= to && isSameElement(node, other));
    if (match < 0) continue;
    readRun(tally, gone.slice(from, index), come.slice(to, match));
    // The pair, with the text blocks a join takes into it or a split makes of it, as one text.
    let [joined, parted] = [unpaired(gone, index, come), unpaired(come, match, gone)];
    const run = [gone.slice(index, index + 1 + joined), come.slice(match, match + 1 + parted)];
    if (joined + parted === 0 || !readTextRun(tally, run[0] ?? [], run[1] ?? [])) {
      readNode(tally, node, requireDefined(come[match], 'come[match]'));
      [joined, parted] = [0, 0];
    }
    index += joined;
    from = index + 1;
    to = match + 1 + parted;
  }
  readRun(tally, gone.slice(from), come.slice(to));
}

function readNode(tally: Tally, a: Node, b: Node): void {
  if (a.eq(b)) return;
  tally.inspectNode(a, b);
  tally.inspectMarks(a.marks, b.marks);
  readAttrs(tally, a, b);
  readMarks(tally, a.marks, b.marks);
  if (a.content.eq(b.content)) return;
  if (a.inlineContent && b.inlineContent) {
    if (!readAligned(tally, unitsOf(a), unitsOf(b))) tally.need('edit');
    return;
  }
  readChildren(tally, a.children, b.children);
}

/** What a change of the content did, from the content before and after it. */
export function readContentChange(
  before: Node,
  after: Node,
  inspection: ContentInspection = {},
): ContentChange {
  const writers = { before: deletionWriters(before), after: deletionWriters(after) };
  const tally = createTally(inspection, readFootnoteSuggestions(before, after), writers);
  readNode(tally, before, after);
  return tally.result();
}
