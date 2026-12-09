// Keeps every element of a document's content identified: after a local change, each element
// without an id, or with an id an earlier element already holds, gets a fresh one, and the elements
// a local change adds are attributed to the writer. Page chrome is view content and is left as it
// is.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import { NodeSelection, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  Transform,
} from 'prosemirror-transform';
import { createElementId, ELEMENT_ID_PATTERN } from '../model/element-id.js';
import {
  changesTableParts,
  COLUMN_ATTR,
  columnChanges,
  COLUMNS_ATTR,
  columnsOf,
  type NamedColumns,
  namedColumns,
} from '../model/table-columns.js';
import { type ChangedRange, changedRanges, stepSpan } from '../utils/changed-ranges.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import {
  countElementIds,
  countOf,
  countsAfter,
  type ElementIdCounts,
  forEachOutermostElement,
  forEachStoredElement,
  isDrawnRegion,
  isStoredElement,
  validId,
} from './element-id-counts.js';
import { markContributors } from './provenance.js';
import { attributeSplits } from './split-authorship.js';
import { DERIVED_META } from './transaction-kind.js';

export { createElementId, ELEMENT_ID_PATTERN } from '../model/element-id.js';
export { forEachStoredElement } from './element-id-counts.js';

/** How an editor identifies its elements. */
interface ElementIdsOptions {
  /** The writer the elements a local change adds are attributed to, or null for none. */
  author?: (() => string | null) | undefined;
  /** Whether a transaction came from elsewhere, such as a collaborator or the server. */
  isRemote?: ((tr: Transaction) => boolean) | undefined;
  /** Makes a fresh id; random by default. */
  newId?: (() => string) | undefined;
}

// A step that only changes text or marks inside text blocks, which adds no element: an inline atom,
// such as a mention or an equation, is an element of its own.
function isTextStep(step: Step): boolean {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
  if (!(step instanceof ReplaceStep)) return false;
  let text = true;
  step.slice.content.forEach((node) => {
    if (!node.isText) text = false;
  });
  return text;
}

/** A range of the document a change inserted. */
interface InsertedRange {
  readonly from: number;
  readonly to: number;
}

/** How element ids are given: who the elements are attributed to, and how ids are made. */
interface AssignOptions {
  author?: string | null | undefined;
  /**
   * The ranges a change inserted: only an element reaching into one, and not around it, is the
   * change's, and is attributed to `author`; every element is when absent.
   */
  inserted?: readonly InsertedRange[] | undefined;
  newId?: (() => string) | undefined;
}

// IDs of original elements visited so far, and a generator that leaves their valid IDs reserved
// throughout the document, including those of originals after an insertion: read from `counts`
// when given, else from one walk made the first time an id is needed.
interface Walk {
  readonly seen: Set<string>;
  readonly author: string | null;
  /** Whether the element at a position is one the change inserted. */
  readonly inserted: (node: ProseMirrorNode, pos: number | null) => boolean;
  readonly freshId: () => string;
}

function walkOf(
  doc: ProseMirrorNode,
  { author = null, inserted, newId = createElementId }: AssignOptions,
  counts?: ElementIdCounts,
): Walk {
  let taken: Set<string> | undefined;
  const freshId = () => {
    // A fully identified document needs only the normal visit and never calls the allocator.
    if (!taken) {
      const existing = new Set<string>();
      if (!counts)
        forEachStoredElement(doc, (node) => {
          if (isString(node.attrs.dataId)) existing.add(node.attrs.dataId);
        });
      taken = existing;
    }
    const held = taken;
    const isTaken = (id: string) =>
      held.has(id) || (counts !== undefined && countOf(counts, id) > 0);
    let fresh = newId();
    while (isTaken(fresh)) fresh = newId();
    held.add(fresh);
    return fresh;
  };
  // The diff a range comes from may start inside the new element, as for a paragraph inserted
  // before one like it, so an element is the change's when it reaches into a range.
  const insertedAt = (node: ProseMirrorNode, pos: number | null) =>
    !inserted ||
    (pos !== null &&
      inserted.some(({ from, to }) => {
        const end = pos + node.nodeSize;
        return pos < to && end > from && !(pos < from && end > to);
      }));
  return { seen: new Set(), author, inserted: insertedAt, freshId };
}

// Null when an element's id is valid and its own; else its attributes with a fresh id. Only an
// element the change inserted takes the writer: one that only lacked an id keeps its author.
function freshAttrs(
  walk: Walk,
  node: ProseMirrorNode,
  pos: number | null,
): ProseMirrorNode['attrs'] | null {
  const id: unknown = node.attrs.dataId;
  const valid = isString(id) && ELEMENT_ID_PATTERN.test(id);
  const copied = valid && walk.seen.has(id);
  if (valid && !copied) {
    walk.seen.add(id);
    return null;
  }
  // A copy of a block suggested for insertion, as a split of it makes, stays its suggestion's
  // writer's.
  const author: unknown = node.attrs.dataAuthor;
  const session: unknown = node.attrs.dataAiSession;
  const suggested = node.attrs.suggestionSplitKind === 'insertion' && author;
  const writer = walk.inserted(node, pos) && ((copied && !suggested) || !author);
  return {
    ...node.attrs,
    dataId: walk.freshId(),
    dataAuthor: writer ? walk.author : (author ?? null),
    dataAiSession: copied ? null : session,
  };
}

// Whether a change adds, deletes or changes a table's rows or cells, which a step that adds no
// element, such as a deleted column's, can.
function changesTables(tr: Transaction): boolean {
  return tr.steps.some((step, index) => {
    const before = tr.docs[index];
    return before !== undefined && changesTableParts(step, before);
  });
}

/**
 * Gives each element without a valid id, or with one an earlier element holds, a fresh id, one
 * step each, and returns whether it changed the document. Elements that get one are attributed to
 * `author` when they have no author, or when they copied another element's id, as a split does,
 * unless they are suggested for insertion, which stay their suggestion's writer's.
 */
export function assignElementIds(tr: Transform, options: AssignOptions): boolean {
  const walk = walkOf(tr.doc, options);
  let changed = false;
  forEachStoredElement(tr.doc, (node, pos) => {
    const attrs = freshAttrs(walk, node, pos);
    if (attrs) tr.setNodeMarkup(pos, null, attrs);
    changed ||= attrs !== null;
  });
  return nameColumns(tr, options.newId) || changed;
}

// The tables of a node and the nodes inside it, with their positions; `start` is where its content
// starts.
function forEachTable(
  node: ProseMirrorNode,
  start: number,
  visit: (table: ProseMirrorNode, pos: number) => void,
): void {
  node.descendants((child, offset) => {
    if (child.isTextblock) return false;
    if (child.type.spec.tableRole === 'table') visit(child, start + offset);
    return true;
  });
}

/**
 * Names each table's columns where its columns and cells do not name each of its grid columns once
 * (`namedColumns`, DOCE-TABLES-1.8), of the whole document or of the outermost elements given, and
 * returns whether it changed the document.
 */
function nameColumns(
  tr: Transform,
  newId: (() => string) | undefined,
  within?: readonly { node: ProseMirrorNode; pos: number }[],
): boolean {
  const named: { pos: number; change: NamedColumns }[] = [];
  const name = (table: ProseMirrorNode, pos: number) => {
    const change = namedColumns(table, newId);
    if (change) named.push({ pos, change });
  };
  if (!within) forEachTable(tr.doc, 0, name);
  for (const { node, pos } of within ?? []) {
    if (node.type.spec.tableRole === 'table') name(node, pos);
    forEachTable(node, pos + 1, name);
  }
  for (const { pos, change } of named) {
    const held = columnsOf(requireDefined(tr.doc.nodeAt(pos), 'tr.doc.nodeAt(pos)'));
    if (Object.keys(columnChanges(held, change.columns)).length > 0)
      tr.setNodeAttribute(pos, COLUMNS_ATTR, change.columns);
    for (const cell of change.cells)
      tr.setNodeAttribute(pos + 1 + cell.pos, COLUMN_ATTR, cell.column);
  }
  return named.length > 0;
}

// A node's content with its elements' ids given in document order, as `forEachStoredElement`
// visits them; the same content when none changed.
function identifiedContent(walk: Walk, node: ProseMirrorNode): Fragment {
  let changed = false;
  const children: ProseMirrorNode[] = [];
  node.forEach((child) => {
    const next = identified(walk, child);
    changed ||= next !== child;
    children.push(next);
  });
  return changed ? Fragment.fromArray(children) : node.content;
}

function identified(walk: Walk, node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText || isDrawnRegion(node)) return node;
  const stored = isStoredElement(node);
  const attrs = stored ? freshAttrs(walk, node, null) : null;
  const content = identifiedContent(walk, node);
  if (!attrs && content === node.content) return node;
  return node.type.create(attrs ?? node.attrs, content, node.marks);
}

/**
 * The document with the ids `assignElementIds` would give it, made with the same `newId` calls in
 * the same order, without a step per element; the same document when every element has its own.
 */
export function withElementIds(doc: ProseMirrorNode, options: AssignOptions = {}): ProseMirrorNode {
  const content = identifiedContent(walkOf(doc, options), doc);
  const tr = new Transform(content === doc.content ? doc : doc.copy(content));
  nameColumns(tr, options.newId);
  return tr.doc;
}

const elementIdsKey = new PluginKey<ElementIdCounts>('element-ids');

// The range a step inserted, in the document after it: all a replace step put in, and the opening
// of the nodes a step wrapped content in, as a list around a paragraph; none for a step that only
// retypes a node in its place or deletes.
function insertedBy(step: Step): ChangedRange[] {
  if (step instanceof ReplaceAroundStep) {
    const opened = step.insert - (step.gapFrom - step.from);
    return opened > 0 ? [{ from: step.from, to: step.from + opened }] : [];
  }
  if (!(step instanceof ReplaceStep) || step.slice.size === 0) return [];
  const ranges: ChangedRange[] = [];
  step.getMap().forEach((...range: number[]) => {
    // A range's start and end before the step, then after it.
    const [, , from = 0, to = 0] = range;
    if (to > from) ranges.push({ from, to });
  });
  return ranges;
}

// The outermost elements a run of transactions' local edits changed, in the document after them,
// in order, each once.
function changedElements(
  doc: ProseMirrorNode,
  transactions: readonly Transaction[],
  steps: ReadonlySet<Step>,
) {
  const ranges = changedRanges(transactions, (step) => (steps.has(step) ? stepSpan(step) : []));
  const found = new Map<number, ProseMirrorNode>();
  for (const range of ranges)
    forEachOutermostElement(doc, range, (node, pos) => found.set(pos, node));
  return [...found].sort(([a], [b]) => a - b).map(([pos, node]) => ({ node, pos }));
}

// Gives the elements a change touched ids of their own, read against the counts of the whole
// document, and names the columns of the tables among them; whether it changed the document. An id
// held outside the touched elements stays theirs: each holder inside is a copy.
function identifyChanged(
  tr: Transform,
  changed: readonly { node: ProseMirrorNode; pos: number }[],
  options: AssignOptions & { counts: ElementIdCounts },
): boolean {
  const { counts } = options;
  const elements: { node: ProseMirrorNode; pos: number }[] = [];
  for (const outer of changed) {
    elements.push(outer);
    outer.node.descendants((node, offset) => {
      if (node.isText || isDrawnRegion(node)) return false;
      if (isStoredElement(node)) elements.push({ node, pos: outer.pos + 1 + offset });
      return true;
    });
  }
  const inside = new Map<string, number>();
  for (const { node } of elements) {
    const id = validId(node);
    if (id) inside.set(id, (inside.get(id) ?? 0) + 1);
  }
  const walk = walkOf(tr.doc, options, counts);
  for (const [id, held] of inside) if (countOf(counts, id) > held) walk.seen.add(id);
  let identified = false;
  for (const { node, pos } of elements) {
    const attrs = freshAttrs(walk, node, pos);
    if (attrs) tr.setNodeMarkup(pos, null, attrs);
    identified ||= attrs !== null;
  }
  return nameColumns(tr, options.newId, changed) || identified;
}

/**
 * Keeps the elements of a document identified after each local change, and the text it inserts
 * marked as its writer's (`markContributors`). Changes that stay out of the history, such as the
 * pagination's, and changes from elsewhere are left as they are, and changes that only edit text
 * are given no ids.
 */
export function createElementIds({
  author = () => null,
  isRemote: remote,
  newId,
}: ElementIdsOptions = {}): Plugin {
  const isRemote = remote ?? (() => false);
  const contributor = () => {
    const id = author();
    return id ? { author: id } : null;
  };
  const isLocalEdit = (tr: Transaction) =>
    tr.docChanged && tr.getMeta('addToHistory') !== false && !isRemote(tr);
  return new Plugin<ElementIdCounts>({
    key: elementIdsKey,
    state: {
      init: (_, state) => countElementIds(state.doc),
      apply: (tr, counts) => (tr.docChanged ? countsAfter(counts, tr) : counts),
    },
    appendTransaction(transactions, _before, after) {
      // Derived before ProseMirror marks it appended, so no filter takes the ids for the writer's
      // change: the edit lock, an embed's and a script's would refuse them on the content they guard.
      // It stays in the history, so undoing the change undoes its ids.
      const tr = after.tr.setMeta(DERIVED_META, true);
      const writer = author();
      const marked = markContributors(tr, transactions, { contributor, isRemote: remote });
      const split = attributeSplits(tr, transactions.filter(isLocalEdit), writer);
      const edits = transactions.filter(isLocalEdit);
      if (edits.every((each) => each.steps.every(isTextStep))) {
        const named =
          edits.some(changesTables) &&
          nameColumns(
            tr,
            newId,
            changedElements(tr.doc, transactions, new Set(edits.flatMap((each) => each.steps))),
          );
        return marked || split || named ? tr : null;
      }
      const counts = requireDefined(elementIdsKey.getState(after), 'the element id counts');
      const ownSteps = new Set(edits.flatMap((each) => each.steps));
      const inserted = changedRanges(transactions, (step) =>
        ownSteps.has(step) ? insertedBy(step) : [],
      );
      const changed = changedElements(tr.doc, transactions, ownSteps);
      const options = { author: writer, inserted, newId, counts };
      if (!identifyChanged(tr, changed, options) && !marked && !split) return null;
      // An id changes no position, so the node a change selected, as an inserted embed, stays so.
      if (after.selection instanceof NodeSelection)
        tr.setSelection(NodeSelection.create(tr.doc, after.selection.from));
      return tr;
    },
  });
}
