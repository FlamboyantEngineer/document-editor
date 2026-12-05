// Keeps every element of a document's content identified: after a local change, each element
// without an id, or with an id an earlier element already holds, gets a fresh one, and the elements
// a local change adds are attributed to the writer. Page chrome is view content and is left as it
// is.

import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  RemoveMarkStep,
  ReplaceStep,
  type Step,
  Transform,
} from 'prosemirror-transform';
import { createElementId, ELEMENT_ID_PATTERN } from '../model/element-id.js';
import { isStructureNode, regionKind } from '../model/index.js';
import { clearIdentityAttrs } from '../model/schema/element-attributes.js';
import {
  changesTableParts,
  COLUMN_ATTR,
  columnChanges,
  COLUMNS_ATTR,
  columnsOf,
  type NamedColumns,
  namedColumns,
} from '../model/table-columns.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import { markContributors } from './provenance.js';
import { attributeSplits } from './split-authorship.js';

export { createElementId, ELEMENT_ID_PATTERN } from '../model/element-id.js';

/** How an editor identifies its elements. */
export interface ElementIdsOptions {
  /** The writer the elements a local change adds are attributed to, or null for none. */
  author?: (() => string | null) | undefined;
  /** Whether a transaction came from elsewhere, such as a collaborator or the server. */
  isRemote?: ((tr: Transaction) => boolean) | undefined;
  /** Makes a fresh id; random by default. */
  newId?: (() => string) | undefined;
}

// The regions the pagination draws from the template and the footnotes, which hold no stored
// elements; sections, pages and the content are structure around the elements.
const isDrawnRegion = (node: ProseMirrorNode) => {
  const kind = regionKind(node);
  return kind !== null && kind !== 'content';
};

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

/**
 * Calls `visit` for each stored element of a document in order: every node an element id names,
 * and not the page chrome or the structure around the elements.
 */
export function forEachStoredElement(
  doc: ProseMirrorNode,
  visit: (node: ProseMirrorNode, pos: number) => void,
): void {
  doc.descendants((node, pos) => {
    if (node.isText || isDrawnRegion(node)) return false;
    if (!isStructureNode(node) && node.type.spec.unstored !== true) visit(node, pos);
    return true;
  });
}

/** How element ids are given: who the elements are attributed to, and how ids are made. */
interface AssignOptions {
  author?: string | null | undefined;
  newId?: (() => string) | undefined;
}

// IDs of original elements visited so far, and a generator that leaves their valid IDs reserved
// throughout the document, including those of originals after an insertion.
interface Walk {
  readonly seen: Set<string>;
  readonly author: string | null;
  readonly freshId: () => string;
}

function walkOf(
  doc: ProseMirrorNode,
  { author = null, newId = createElementId }: AssignOptions,
): Walk {
  let taken: Set<string> | undefined;
  const freshId = () => {
    // A fully identified document needs only the normal visit and never calls the allocator.
    if (!taken) {
      const existing = new Set<string>();
      forEachStoredElement(doc, (node) => {
        if (isString(node.attrs.dataId)) existing.add(node.attrs.dataId);
      });
      taken = existing;
    }
    let fresh = newId();
    while (taken.has(fresh)) fresh = newId();
    taken.add(fresh);
    return fresh;
  };
  return { seen: new Set(), author, freshId };
}

// Null when an element's id is valid and its own; else its attributes with a fresh id.
function freshAttrs(walk: Walk, node: ProseMirrorNode): ProseMirrorNode['attrs'] | null {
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
  return {
    ...node.attrs,
    dataId: walk.freshId(),
    dataAuthor: (copied && !suggested) || !author ? walk.author : author,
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
    const attrs = freshAttrs(walk, node);
    if (attrs) tr.setNodeMarkup(pos, null, attrs);
    changed ||= attrs !== null;
  });
  return nameColumns(tr, options.newId) || changed;
}

/**
 * Names each table's columns where its columns and cells do not name each of its grid columns once
 * (`namedColumns`, DOCE-TABLES-1.8), and returns whether it changed the document.
 */
function nameColumns(tr: Transform, newId: (() => string) | undefined): boolean {
  const named: { pos: number; change: NamedColumns }[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (node.type.spec.tableRole !== 'table') return true;
    const change = namedColumns(node, newId);
    if (change) named.push({ pos, change });
    return true;
  });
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
  const stored = !isStructureNode(node) && node.type.spec.unstored !== true;
  const attrs = stored ? freshAttrs(walk, node) : null;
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

const elementIdsKey = new PluginKey('element-ids');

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
  return new Plugin({
    key: elementIdsKey,
    appendTransaction(transactions, _before, after) {
      const tr = after.tr;
      const writer = author();
      const marked = markContributors(tr, transactions, { contributor, isRemote: remote });
      const split = attributeSplits(tr, transactions.filter(isLocalEdit), writer);
      const edits = transactions.filter(isLocalEdit);
      if (edits.every((each) => each.steps.every(isTextStep))) {
        const named = edits.some(changesTables) && nameColumns(tr, newId);
        return marked || split || named ? tr : null;
      }
      return assignElementIds(tr, { author: writer, newId }) || marked || split ? tr : null;
    },
  });
}

/** Marks the change that repairs a document's element ids when it opens. */
export const ELEMENT_IDS_REPAIR = 'elementIdsRepair';

/** How `repairElementIds` repairs a document. */
export interface RepairElementIdsOptions {
  /** The writer the repaired elements without one are attributed to, such as a system account. */
  readonly author?: string | null | undefined;
  /** Makes a fresh id; random by default. */
  readonly newId?: (() => string) | undefined;
}

/**
 * The change that gives a document opened with missing, invalid or repeated element ids valid ones,
 * out of the undo history; null when every element already has one. A server can run it on a
 * stored document too.
 */
export function repairElementIds(
  state: EditorState,
  options: RepairElementIdsOptions = {},
): Transaction | null {
  const tr = state.tr;
  if (!assignElementIds(tr, options)) return null;
  return tr.setMeta('addToHistory', false).setMeta(ELEMENT_IDS_REPAIR, true);
}

// A node as a new copy: its own identity cleared, and its contributors' marks on its text removed.
function copyOf(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) {
    const marks = node.marks.filter((mark) => mark.type.name !== 'contributor');
    return marks.length === node.marks.length ? node : node.mark(marks);
  }
  return node.type.create(
    clearIdentityAttrs(node.type, node.attrs),
    copiesOf(node.content),
    node.marks,
  );
}

function copiesOf(fragment: Fragment): Fragment {
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node) => nodes.push(copyOf(node)));
  return Fragment.fromArray(nodes);
}

/**
 * Pasted content as new elements: every element's identity attributes that a copy clears are
 * cleared (DOCE-SCHEMA-2.3), and the contributor marks on its text removed, so the element ids give
 * the copy fresh ids and attribute it to its paster, and the original keeps its own. Content moved
 * by dragging it within the document is the same content, and keeps its identity.
 */
export function clearCopiedIdentity(slice: Slice): Slice {
  return new Slice(copiesOf(slice.content), slice.openStart, slice.openEnd);
}
