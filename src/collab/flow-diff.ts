// A change between two flow containers' contents as one delta on their flow (DOCE-COLLAB-6.10).
// Blocks a transaction left alone are found by identity, so a change in a long flow compares only
// the changed blocks. A change inside one textblock is its marker's attributes and its inline
// change. Any other change is matched unit by unit, a marker by its block's element id and text by
// its characters, so a split, a join or a change of type or nesting inserts, deletes or changes
// markers and keeps every character another writer may be editing.

import { $deleteAttrOp, $setAttrOp, create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import { type Fragment, Mark, type Node } from 'prosemirror-model';
import { isString, requireDefined } from '../utils/value-guards.js';
import {
  type AnyDelta,
  flowAttrs,
  flowBlockDelta,
  formatChange,
  markFormat,
  nodeToDelta,
  storedAttrs,
} from './delta.js';
import { IN_KEY, isWrapper, type Wrapper } from './room-layout.js';
import { matchKept, type MatchUnit, suggestionKey } from './suggested-match.js';

type Builder = DeltaBuilderAny;
type Format = Record<string, unknown>;

/** Where two blocks start in the contents of their flow containers, when known. */
export interface FlowPlaces {
  readonly a: number;
  readonly b: number;
}

/** What a flow's diff takes from the tree's. */
export interface FlowDiffer {
  /** The change of a block held as a type of its own, its wrappers left out. */
  node(a: Node, b: Node, at?: FlowPlaces): AnyDelta;
  /** The change of a textblock's inline content. */
  inline(a: Node, b: Node, at: FlowPlaces): AnyDelta;
  /**
   * Whether the editor's steps changed the unit at a position of one side's content: such a unit
   * is new or gone, and never kept as another. False when the steps are not known.
   */
  changed?(side: 'a' | 'b', pos: number): boolean;
}

// A block of a flow with its wrappers, a key that tells two lists of wrappers apart, and where it
// starts in its flow container's content.
interface Entry {
  readonly node: Node;
  readonly wrappers: readonly Wrapper[];
  readonly key: string;
  readonly pos: number;
}

const wrappers = new WeakMap<Node, { wrapper: Wrapper; key: string }>();

function wrapperOf(node: Node): { wrapper: Wrapper; key: string } {
  let found = wrappers.get(node);
  if (!found) {
    const wrapper: Wrapper = { type: node.type.name, attrs: storedAttrs(node) ?? {} };
    found = { wrapper, key: JSON.stringify(wrapper) };
    wrappers.set(node, found);
  }
  return found;
}

function entriesOf(
  content: Fragment,
  into: Entry[],
  outer: { wrappers: readonly Wrapper[]; key: string; pos: number },
): Entry[] {
  content.forEach((child, offset) => {
    const pos = outer.pos + offset;
    if (!isWrapper(child.type)) {
      into.push({ node: child, wrappers: outer.wrappers, key: outer.key, pos });
      return;
    }
    const { wrapper, key } = wrapperOf(child);
    entriesOf(child.content, into, {
      wrappers: [...outer.wrappers, wrapper],
      key: outer.key + key,
      pos: pos + 1,
    });
  });
  return into;
}

/** How many of the old units or children a delta passes: lib0 leaves out a retain at its end. */
export function passed(change: AnyDelta): number {
  const { children = [] } = change.toJSON() as {
    children?: { type?: string; retain?: number; delete?: number }[];
  };
  return children.reduce(
    (sum, op) => sum + (op.retain ?? op.delete ?? (op.type === 'modify' ? 1 : 0)),
    0,
  );
}

// Whether both sides hold an entry unchanged: the same node, or an equal one read again.
const sameEntry = (a: Entry, b: Entry): boolean =>
  a.key === b.key && (a.node === b.node || a.node.eq(b.node));

// The units an entry takes in its flow: a block's marker and inline content, or one embedded type.
function unitsOf({ node }: Entry): number {
  if (!node.isTextblock) return 1;
  let units = 1;
  node.content.forEach((child) => {
    units += child.isText ? (child.text ?? '').length : 1;
  });
  return units;
}

const elementId = (node: Node): string | null => {
  const id: unknown = node.attrs['dataId'];
  return isString(id) && id !== '' ? id : null;
};

// A node's key: its element id, or for a block with none of its own, such as a table's figure, the
// id of the child it is built around, a block before a textblock, so that two such blocks pair by
// what they hold, not by their place. A block whose children carry no id, as a page, keeps its type
// and the attributes a suggestion of it leaves alone: a table suggested for deletion is the table it
// was (DOCE-SUGGESTIONS-1.4).
const idKey = (node: Node): string => {
  let id = elementId(node);
  if (id === null && !node.isTextblock) {
    const children = node.content.content;
    const held = children.find((child) => !child.isTextblock && elementId(child) !== null);
    id = elementId(held ?? children.find((child) => elementId(child) !== null) ?? node);
  }
  if (id !== null) return id;
  const own = Object.entries(node.attrs).filter(([key]) => !SUGGESTION_ATTRS.test(key));
  return `${node.type.name}${JSON.stringify(own)}`;
};

const SUGGESTION_ATTRS = /^(suggestion|dataAuthor$|dataAiSession$)/;

// One unit of a run of entries: a marker, a character, an inline node or an embedded block, with
// a key equal units share and the entry and node it comes from.
interface Token extends MatchUnit {
  readonly entry: Entry;
  readonly node: Node;
  readonly offset: number;
}

// The tokens of a run of entries of one side. A character the editor's steps typed or deleted
// takes a key no character of the other side has, so it is never kept as another: two words
// typed and deleted that share a letter would otherwise keep it, and another writer's typing
// beside that letter would land inside the new word.
function tokensOf(
  entries: readonly Entry[],
  at: { side: 'a' | 'b'; changed: (side: 'a' | 'b', pos: number) => boolean },
): Token[] {
  const tokens: Token[] = [];
  for (const entry of entries) {
    const { node } = entry;
    if (!node.isTextblock) {
      tokens.push({ key: `b${node.type.name}:${idKey(node)}`, entry, node, offset: 0 });
      continue;
    }
    tokens.push({ key: `m${idKey(node)}`, entry, node, offset: 0 });
    node.content.forEach((child, start) => {
      if (!child.isText) {
        tokens.push({ key: `i${child.type.name}:${idKey(child)}`, entry, node: child, offset: 0 });
        return;
      }
      const text = child.text ?? '';
      const writer = suggestionKey(child.marks);
      for (let offset = 0; offset < text.length; offset += 1) {
        const pos = entry.pos + 1 + start + offset;
        const own = at.changed(at.side, pos) ? `\u0000${at.side}${String(pos)}` : '';
        tokens.push({ key: `t${text.charAt(offset)}${own}`, writer, entry, node: child, offset });
      }
    });
  }
  return tokens;
}

// The attribute writes that turn one set of attributes into another.
function attrChange(was: Format, is: Format): AnyDelta | null {
  const change = createDelta();
  let changed = false;
  for (const [key, value] of Object.entries(is)) {
    if (JSON.stringify(was[key]) === JSON.stringify(value)) continue;
    change.setAttr(key, value);
    changed = true;
  }
  for (const key of Object.keys(was)) {
    if (key in is) continue;
    change.deleteAttr(key);
    changed = true;
  }
  return changed ? change.done() : null;
}

// A marker both sides keep: its attribute changes, or a retain.
function appendMarker(change: Builder, a: Entry, b: Entry): void {
  const attrs = attrChange(flowAttrs(a.node, a.wrappers), flowAttrs(b.node, b.wrappers));
  if (attrs) change.modify(attrs);
  else change.retain(1);
}

// An embedded block both sides keep: its own change and its wrappers', or a retain.
function appendBlock(change: Builder, at: { a: Entry; b: Entry; differ: FlowDiffer }): void {
  const { a, b, differ } = at;
  if (sameEntry(a, b)) {
    change.retain(1);
    return;
  }
  const modify = createDelta();
  if (a.key !== b.key) {
    if (b.wrappers.length > 0) modify.setAttr(IN_KEY, b.wrappers);
    else modify.deleteAttr(IN_KEY);
  }
  if (a.node !== b.node) appendWhole(modify, differ.node(a.node, b.node, { a: a.pos, b: b.pos }));
  change.modify(modify.done());
}

// A block's own change, its attributes with its content: a delta's `append` takes only the
// content, which would leave an attribute the change sets or removes out of the room.
function appendWhole(change: Builder, own: AnyDelta): void {
  for (const op of own.attrs as Iterable<{ key: string; value?: unknown }>) {
    if ($setAttrOp.check(op)) change.setAttr(op.key, op.value);
    else if ($deleteAttrOp.check(op)) change.deleteAttr(op.key);
  }
  change.append(own);
}

// A unit both sides keep.
function appendKept(change: Builder, at: { a: Token; b: Token; differ: FlowDiffer }): void {
  const { a, b, differ } = at;
  const kind = a.key.charAt(0);
  if (kind === 'm') appendMarker(change, a.entry, b.entry);
  else if (kind === 'b') appendBlock(change, { a: a.entry, b: b.entry, differ });
  else if (kind === 't' || a.node.eq(b.node))
    change.retain(1, formatChange(a.node.marks, b.node.marks));
  else if (a.node.mark(Mark.none).eq(b.node.mark(Mark.none)))
    change.retain(1, formatChange(a.node.marks, b.node.marks));
  else change.modify(differ.node(a.node, b.node));
}

// Units only the new side holds, as the flow holds them.
function appendInserted(change: Builder, tokens: readonly Token[]): void {
  for (const { key, entry, node, offset } of tokens) {
    const kind = key.charAt(0);
    if (kind === 'm' || kind === 'b') change.insert([flowBlockDelta(node, entry.wrappers)]);
    else if (kind === 't') change.insert((node.text ?? '').charAt(offset), markFormat(node.marks));
    else change.insert([nodeToDelta(node)], markFormat(node.marks));
  }
}

// The changed entries as one delta: matched unit by unit, or replaced whole when they share too
// little to tell.
function appendMatched(
  change: Builder,
  runs: { a: readonly Entry[]; b: readonly Entry[] },
  differ: FlowDiffer,
): void {
  const changed = (side: 'a' | 'b', pos: number) => differ.changed?.(side, pos) ?? false;
  const a = tokensOf(runs.a, { side: 'a', changed });
  const b = tokensOf(runs.b, { side: 'b', changed });
  const pairs = matchKept(a, b);
  let atA = 0;
  let atB = 0;
  const gap = (toA: number, toB: number) => {
    if (toA > atA) change.delete(toA - atA);
    appendInserted(change, b.slice(atB, toB));
  };
  for (const [x, y] of pairs) {
    gap(x, y);
    appendKept(change, {
      a: requireDefined(a[x], 'a[x]'),
      b: requireDefined(b[y], 'b[y]'),
      differ,
    });
    atA = x + 1;
    atB = y + 1;
  }
  gap(a.length, b.length);
}

// Whether two entries are one block that stays: a textblock whose marker stays, so the change is
// inside it, or an embedded block of the same type.
const sameBlock = (a: Entry, b: Entry): boolean =>
  a.node.isTextblock === b.node.isTextblock &&
  (a.node.isTextblock || a.node.type === b.node.type) &&
  idKey(a.node) === idKey(b.node);

// Changed entries that pair one to one, each block staying, as the changes inside each: so text a
// writer replaced is sent as the steps changed it, however many blocks changed at once.
function appendPaired(
  change: Builder,
  runs: { a: readonly Entry[]; b: readonly Entry[] },
  differ: FlowDiffer,
): boolean {
  const { a, b } = runs;
  if (
    a.length !== b.length ||
    a.some((entry, index) => !sameBlock(entry, requireDefined(b[index], 'b[index]')))
  )
    return false;
  a.forEach((one, index) => {
    const other = requireDefined(b[index], 'b[index]');
    if (sameEntry(one, other)) change.retain(unitsOf(one));
    else if (!one.node.isTextblock) appendBlock(change, { a: one, b: other, differ });
    else {
      appendMarker(change, one, other);
      const inline = differ.inline(one.node, other.node, { a: one.pos, b: other.pos });
      change.append(inline);
      // The rest of the block, so the next block's change starts at its marker.
      const rest = unitsOf(one) - 1 - passed(inline);
      if (rest > 0 && index < a.length - 1) change.retain(rest);
    }
  });
  return true;
}

/** Appends to `change` the delta that turns the flow of content `a` into that of content `b`. */
export function appendFlowChange(
  change: Builder,
  contents: { a: Fragment; b: Fragment },
  differ: FlowDiffer,
): void {
  const a = entriesOf(contents.a, [], { wrappers: [], key: '', pos: 0 });
  const b = entriesOf(contents.b, [], { wrappers: [], key: '', pos: 0 });
  let start = 0;
  let units = 0;
  while (
    start < a.length &&
    start < b.length &&
    sameEntry(requireDefined(a[start], 'a[start]'), requireDefined(b[start], 'b[start]'))
  ) {
    units += unitsOf(requireDefined(a[start], 'a[start]'));
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (
    endA > start &&
    endB > start &&
    sameEntry(
      requireDefined(a[endA - 1], 'a[endA - 1]'),
      requireDefined(b[endB - 1], 'b[endB - 1]'),
    )
  ) {
    endA -= 1;
    endB -= 1;
  }
  if (units > 0) change.retain(units);
  const runs = { a: a.slice(start, endA), b: b.slice(start, endB) };
  if (!appendPaired(change, runs, differ)) appendMatched(change, runs, differ);
}
