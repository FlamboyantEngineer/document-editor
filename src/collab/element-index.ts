// Where an element stands in a reading of the room, found by its id without walking the whole
// reading. A node small enough keeps the ids below it in one index, made once for that node; a
// larger node's children are searched in turn. Readings one change apart share all but a few
// nodes, and so their indexes, so a reading after a keystroke costs what the keystroke changed
// (DOCE-COLLAB-4.9).

import type { Node, Slice } from 'prosemirror-model';
import { ReplaceStep, type Transform } from 'prosemirror-transform';
import { validId } from '../engine/element-id-counts.js';

/** An element and its position in a reading. */
export interface ElementAt {
  readonly node: Node;
  readonly pos: number;
}

// Below this size a node keeps one index of the ids below it; a node this large is searched by
// its children, so a change in a long document makes no index of the whole anew.
const INDEXED_SIZE = 4096;

// At most this many children, a large node is searched child by child rather than indexed.
const FEW_CHILDREN = 16;

// An id that more than one element holds, which names none of them.
const MANY = -1;

/** Each node's ids below it, by the position of their element from the start of its content. */
const indexes = new WeakMap<Node, ReadonlyMap<string, number>>();

/** A stable stored element, or the entry belonging to a footnote. */
export function identity(node: Node) {
  if (node.type.name === 'footnote_entry' && node.attrs.footnoteId)
    return 'note:' + String(node.attrs.footnoteId);
  return validId(node);
}

function indexOf(node: Node): ReadonlyMap<string, number> {
  const known = indexes.get(node);
  if (known) return known;
  const index = new Map<string, number>();
  const add = (id: string, at: number) => index.set(id, index.has(id) ? MANY : at);
  node.forEach((child, offset) => {
    if (child.isText) return;
    const id = identity(child);
    if (id) add(id, offset);
    if (child.childCount === 0) return;
    for (const [inner, at] of indexOf(child)) add(inner, at === MANY ? MANY : offset + 1 + at);
  });
  indexes.set(node, index);
  return index;
}

// A large node's ids by the child that holds each, the child's own id with them.
const childIndexes = new WeakMap<Node, ReadonlyMap<string, number>>();

function childIndexOf(node: Node): ReadonlyMap<string, number> {
  const known = childIndexes.get(node);
  if (known) return known;
  const index = new Map<string, number>();
  const add = (id: string, child: number) => index.set(id, index.has(id) ? MANY : child);
  node.forEach((child, _offset, at) => {
    if (child.isText) return;
    const id = identity(child);
    if (id) add(id, at);
    if (child.childCount === 0) return;
    const inner = child.nodeSize <= INDEXED_SIZE ? indexOf(child) : childIndexOf(child);
    // An id the child holds twice, itself and below or twice below, names none of them.
    for (const [held, place] of inner)
      if (place === MANY || held === id) index.set(held, MANY);
      else add(held, at);
  });
  childIndexes.set(node, index);
  return index;
}

/**
 * Gives `to` the index `from` kept of the ids below it, where a change left every id below in the
 * same child: it rewrote textblocks that hold no element, as typing does.
 */
export function keepElementIndex(from: Node, to: Node): void {
  const known = childIndexes.get(from);
  if (known && from.childCount === to.childCount && !childIndexes.has(to))
    childIndexes.set(to, known);
}

/**
 * Keeps the indexes of the nodes around a node at `pos` that a change replaced by one holding the
 * same ids, as a textblock retyped or a table's rows reordered.
 */
export function keepElementIndexesAround(before: Node, after: Node, pos: number): void {
  const [was, is] = [before.resolve(pos), after.resolve(pos)];
  for (let depth = 0; depth <= was.depth; depth += 1)
    keepElementIndex(was.node(depth), is.node(depth));
}

// A large node with few children, as the document and its sections, is searched child by child:
// a change makes it anew, and an index of it would hold every id of the reading.
function searchChildren(node: Node, start: number, sought: Sought): void {
  const { id, found } = sought;
  let offset = 0;
  for (let index = 0; index < node.childCount && found.length < 2; index += 1) {
    const child = node.child(index);
    if (identity(child) === id) found.push(start + offset);
    if (child.childCount > 0) search(child, start + offset + 1, sought);
    offset += child.nodeSize;
  }
}

// An id sought and the positions of the elements found holding it.
interface Sought {
  readonly id: string;
  readonly found: number[];
}

// Adds the positions of the elements the id names in `node`, whose content starts at `start`,
// until two are found.
function search(node: Node, start: number, sought: Sought): void {
  const { id, found } = sought;
  if (node.nodeSize <= INDEXED_SIZE) {
    const at = indexOf(node).get(id);
    if (at === MANY) found.push(MANY, MANY);
    else if (at !== undefined) found.push(start + at);
    return;
  }
  if (node.childCount <= FEW_CHILDREN) {
    searchChildren(node, start, sought);
    return;
  }
  const at = childIndexOf(node).get(id);
  if (at === undefined) return;
  if (at === MANY) {
    found.push(MANY, MANY);
    return;
  }
  let offset = 0;
  for (let index = 0; index < at; index += 1) offset += node.child(index).nodeSize;
  const child = node.child(at);
  if (identity(child) === id) found.push(start + offset);
  else search(child, start + offset + 1, sought);
}

// What each reading answered, as a caret's conversions ask one reading for the same block more
// than once.
const answers = new WeakMap<Node, Map<string, ElementAt | null>>();

/** The element an id names in a reading, when exactly one does. */
export function findElement(doc: Node, id: string): ElementAt | undefined {
  let known = answers.get(doc);
  const answer = known?.get(id);
  if (answer !== undefined) return answer ?? undefined;
  const found: number[] = [];
  search(doc, 0, { id, found });
  const pos = found.length === 1 ? found[0] : undefined;
  const node = pos === undefined ? null : doc.nodeAt(pos);
  const element = pos !== undefined && node ? { node, pos } : null;
  if (!known) answers.set(doc, (known = new Map<string, ElementAt | null>()));
  known.set(id, element);
  return element ?? undefined;
}

// Whether a range of a document holds an element with an id, or the range's own parents end in it.
function holdsElement(doc: Node, from: number, to: number): boolean {
  let held = false;
  doc.nodesBetween(from, to, (node, pos) => {
    if (held || node.isText) return false;
    // A parent around the whole range stays; one the range cuts or covers goes with it.
    if (pos < from && pos + node.nodeSize > to) return true;
    held = Boolean(identity(node));
    return !held;
  });
  return held;
}

function sliceHoldsElement(slice: Slice): boolean {
  let held = false;
  slice.content.descendants((node) => {
    if (held || node.isText) return false;
    held = Boolean(identity(node));
    return !held;
  });
  return held;
}

/**
 * Keeps the indexes of a transform's documents through its steps that replace, within one parent,
 * content holding no element by content holding none, as typing does: the editor's next document
 * then answers by the indexes of the last.
 */
export function keepElementIndexesThrough(tr: Transform): void {
  tr.steps.forEach((step, index) => {
    const before = tr.docs[index];
    const after = tr.docs[index + 1] ?? tr.doc;
    if (!(step instanceof ReplaceStep) || !before || step.slice.openStart || step.slice.openEnd)
      return;
    if (sliceHoldsElement(step.slice) || holdsElement(before, step.from, step.to)) return;
    if (!before.resolve(step.from).sameParent(before.resolve(step.to))) return;
    keepElementIndexesAround(before, after, step.from);
  });
}
