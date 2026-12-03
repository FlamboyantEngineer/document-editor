// ProseMirror nodes as Yjs 14 deltas, and back, with no DOM. Every node is a delta named by its
// type; its attributes, other than those left at their default, are the delta's attributes; its
// children are child deltas; text is text, with each mark as a format. A node's delta is cached by
// the node, so the unchanged subtrees of a new document cost nothing to convert and keep the
// fingerprints `delta.diff` compares.

import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { Fragment, Mark, type MarkType, type Node, type Schema } from 'prosemirror-model';
import { orderMarks } from '../model/schema/mark-order.js';
import { appendFlow, type FlowWriter, markerOf, readFlow, unitAt } from './flow.js';
import {
  IN_KEY,
  isFlowContainer,
  ROOM_LAYOUT,
  type RoomLayout,
  TYPE_KEY,
  type Wrapper,
} from './room-layout.js';

/** A Yjs delta of any shape, as `lib0/delta` gives it. */
export type AnyDelta = delta.DeltaAny;

/** The name of the shared document's top-level type that holds the document. */
export const CONTENT_TYPE = 'content';

type Builder = delta.DeltaBuilderAny;
type Format = Record<string, unknown>;
type AttrOp = { key: string; value?: unknown };

// A mark type that excludes itself appears once on a run, so its name is its key. One that does not
// (comment highlights, suggestions) may appear several times with other attributes, so its key adds
// those attributes.
const KEY_SEPARATOR = '--';

const caches: Record<RoomLayout, WeakMap<Node, AnyDelta>> = {
  tree: new WeakMap(),
  flow: new WeakMap(),
};

const excludesItself = (type: MarkType): boolean => type.excludes(type);

function markKey(mark: Mark): string {
  return excludesItself(mark.type)
    ? mark.type.name
    : `${mark.type.name}${KEY_SEPARATOR}${JSON.stringify(mark.attrs)}`;
}

/** The shared format of a run with these marks, each mark under its key; none for no marks. */
export function markFormat(marks: readonly Mark[]): Format | undefined {
  if (marks.length === 0) return undefined;
  const format: Format = {};
  for (const mark of marks) format[markKey(mark)] = mark.attrs;
  return format;
}

/** The format change that turns one set of marks into another; none when they are the same. */
export function formatChange(a: readonly Mark[], b: readonly Mark[]): Format | undefined {
  if (Mark.sameSet(a, b)) return undefined;
  const was = markFormat(a) ?? {};
  const is = markFormat(b) ?? {};
  const change: Format = {};
  for (const [key, value] of Object.entries(is))
    if (JSON.stringify(was[key]) !== JSON.stringify(value)) change[key] = value;
  for (const key of Object.keys(was)) if (!(key in is)) change[key] = null;
  return Object.keys(change).length > 0 ? change : undefined;
}

/** Marks of a format, in canonical order (DOCE-SCHEMA-5.1), so every peer builds the same document. */
export function formatMarks(schema: Schema, format: Format | null | undefined): readonly Mark[] {
  if (!format) return Mark.none;
  const marks: Mark[] = [];
  for (const [key, attrs] of Object.entries(format)) {
    if (attrs === null || attrs === undefined) continue;
    const separator = key.indexOf(KEY_SEPARATOR);
    const type = schema.marks[separator === -1 ? key : key.slice(0, separator)];
    if (type) marks.push(type.create(attrs as Format));
  }
  return orderMarks(Mark.setFrom(marks));
}

const isDefault = (value: unknown, fallback: unknown): boolean =>
  value === fallback ||
  (value !== null &&
    typeof value === 'object' &&
    JSON.stringify(value) === JSON.stringify(fallback));

// The top node's record attributes, kept as one shared attribute per key, named by the attribute
// and the key (`values.document.name`), so writers who set different keys at once keep both, and an
// undo puts back only the keys its own change set (DOCE-COLLAB-6.9).
const KEYED_ATTRS: ReadonlySet<string> = new Set(['values']);
const KEY_DOT = '.';

/**
 * Whether a shared attribute of the top node is a record attribute held whole, which a room never
 * keeps: it is read as nothing, replayed as nothing and refused by the guard.
 */
export const isWholeRecordAttr = (name: string | number): boolean =>
  typeof name === 'string' && KEYED_ATTRS.has(name);

/** The record attribute a shared attribute name holds one key of, with the key; null for none. */
export function keyedAttrOf(name: string): { attr: string; key: string } | null {
  const dot = name.indexOf(KEY_DOT);
  const attr = dot === -1 ? '' : name.slice(0, dot);
  return KEYED_ATTRS.has(attr) ? { attr, key: name.slice(dot + 1) } : null;
}

// The shared attributes of one of a node's attributes: itself, or one per key of a record attribute.
function sharedEntries(node: Node, name: string, value: unknown): [string, unknown][] {
  if (node.type !== node.type.schema.topNodeType || !KEYED_ATTRS.has(name)) return [[name, value]];
  return Object.entries(value as Format).map(([key, text]) => [name + KEY_DOT + key, text]);
}

/**
 * A node's attributes as a room stores them, null when all are at their default. Attributes left
 * at their default are not stored, so a schema can add an attribute with a default without
 * rewriting every shared document.
 */
export function storedAttrs(node: Node): Format | null {
  const attrs: Format = {};
  const specs = node.type.spec.attrs ?? {};
  for (const [name, value] of Object.entries(node.attrs)) {
    if (isDefault(value, specs[name]?.default)) continue;
    for (const [shared, stored] of sharedEntries(node, name, value)) attrs[shared] = stored;
  }
  return Object.keys(attrs).length > 0 ? attrs : null;
}

function appendContent(builder: Builder, content: Fragment, layout: RoomLayout): void {
  content.forEach((child) => {
    if (child.isText) builder.insert(child.text ?? '', markFormat(child.marks));
    else builder.insert([nodeToDelta(child, layout)], markFormat(child.marks));
  });
}

const flowWriter: FlowWriter = {
  block: (node, wrappers) => blockDelta(node, { layout: 'flow', wrappers }),
  inline: (builder, content) => appendContent(builder, content, 'flow'),
  attrs: storedAttrs,
};

// A node as a delta in a layout, with the wrappers a flow holds it in as its `#in` attribute.
function blockDelta(
  node: Node,
  { layout, wrappers }: { layout: RoomLayout; wrappers: readonly Wrapper[] },
): AnyDelta {
  const builder = delta.create(node.type.name);
  const attrs = storedAttrs(node);
  if (wrappers.length > 0) builder.setAttrs({ ...attrs, [IN_KEY]: wrappers });
  else if (attrs) builder.setAttrs(attrs);
  if (layout === 'flow' && isFlowContainer(node.type))
    appendFlow(builder, node.content, { writer: flowWriter, wrappers: [] });
  else appendContent(builder, node.content, layout);
  return builder.done();
}

/** A block of a flow as the flow holds it: a textblock's marker, or the block's own type. */
export function flowBlockDelta(node: Node, wrappers: readonly Wrapper[]): AnyDelta {
  return node.isTextblock
    ? markerOf(node, { writer: flowWriter, wrappers })
    : blockDelta(node, { layout: 'flow', wrappers });
}

/** The attributes of a block's marker or type in a flow, its wrappers among them. */
export function flowAttrs(node: Node, wrappers: readonly Wrapper[]): Format {
  const attrs: Format = node.isTextblock
    ? { [TYPE_KEY]: node.type.name, ...storedAttrs(node) }
    : { ...storedAttrs(node) };
  if (wrappers.length > 0) attrs[IN_KEY] = wrappers;
  return attrs;
}

/** The node as a finished delta, from the cache when this node was converted before. */
export function nodeToDelta(node: Node, layout: RoomLayout = ROOM_LAYOUT): AnyDelta {
  const cache = caches[layout];
  let cached = cache.get(node);
  if (!cached) {
    cached = blockDelta(node, { layout, wrappers: [] });
    cache.set(node, cached);
  }
  return cached;
}

/** A node's children as an unnamed delta without attributes, for diffing content alone. */
export function contentToDelta(content: Fragment, layout: RoomLayout = ROOM_LAYOUT): AnyDelta {
  const builder = delta.create();
  appendContent(builder, content, layout);
  return builder.done();
}

/** The attributes a delta sets. */
export function deltaAttrs(value: AnyDelta): Format {
  const attrs: Format = {};
  for (const op of value.attrs as Iterable<AttrOp>) {
    if (delta.$setAttrOp.check(op)) attrs[op.key] = op.value;
  }
  return attrs;
}

// The top node's attributes from its shared ones, each record attribute gathered from its keys,
// as entries, so a key such as `__proto__` is a key like any other.
function topAttrs(value: AnyDelta): Format {
  const attrs: Format = {};
  const records = new Map<string, [string, unknown][]>();
  for (const [name, stored] of Object.entries(deltaAttrs(value))) {
    if (isWholeRecordAttr(name)) continue;
    const keyed = keyedAttrOf(name);
    if (!keyed) attrs[name] = stored;
    else {
      const entries = records.get(keyed.attr);
      if (entries) entries.push([keyed.key, stored]);
      else records.set(keyed.attr, [[keyed.key, stored]]);
    }
  }
  for (const [name, entries] of records) attrs[name] = Object.fromEntries(entries);
  return attrs;
}

/** How a delta is read: in a layout and, when the reader has it, from the shared type it came from. */
interface DeltaReading {
  readonly layout: RoomLayout;
  /** The shared type the delta was read from, asked for only when the reading needs its items. */
  readonly shared?: (() => Y.Type | undefined) | undefined;
}

const TREE_READING: DeltaReading = { layout: 'tree' };
const defaultReading = (): DeltaReading =>
  ROOM_LAYOUT === 'tree' ? TREE_READING : { layout: ROOM_LAYOUT };

// The shared type of the child at `index` of a shared type, when it is one.
const childOf =
  (reading: DeltaReading, index: number): (() => Y.Type | undefined) =>
  () => {
    const child: unknown = reading.shared?.()?.get(index);
    return child instanceof Y.Type ? child : undefined;
  };

// The id a node's stored attributes give it, when they give one.
function idOf(attrs: Format): string | null {
  const id = attrs['dataId'];
  return typeof id === 'string' && id !== '' ? id : null;
}

/** Builds the node a delta describes; throws on a node type the schema does not have. */
export function deltaToNode(
  schema: Schema,
  value: AnyDelta,
  reading: DeltaReading = defaultReading(),
): Node {
  const name = String(value.name);
  const type = schema.nodes[name];
  if (!type) throw new Error(`The shared document holds a node of an unknown type: ${name}`);
  const attrs = deltaAttrs(value);
  return type.create(attrs, contentOf(schema, value, { reading, type, id: idOf(attrs) }));
}

// A node's content from its delta: a flow, in the flowing layout, or its children one by one.
function contentOf(
  schema: Schema,
  value: AnyDelta,
  at: { reading: DeltaReading; type: Node['type']; id: string | null },
): Fragment {
  const { reading, type, id } = at;
  if (reading.layout !== 'flow' || !isFlowContainer(type))
    return deltaToFragment(schema, value, reading);
  return Fragment.from(
    readFlow(value, {
      schema,
      container: { type, id },
      child: (child, index) =>
        deltaToNode(schema, child, { ...reading, shared: childOf(reading, index) }),
      marks: (format) => formatMarks(schema, format),
      unit: (index) => {
        const shared = reading.shared?.();
        return shared ? unitAt(shared, index) : null;
      },
    }),
  );
}

/** A flow container's content from its flow's delta, read in the flowing layout. */
export function flowContentOf(
  schema: Schema,
  value: AnyDelta,
  at: { type: Node['type']; id: string | null; shared?: (() => Y.Type | undefined) | undefined },
): Fragment {
  return contentOf(schema, value, {
    reading: { layout: 'flow', shared: at.shared },
    type: at.type,
    id: at.id,
  });
}

function insertedNodes(
  schema: Schema,
  inserted: readonly unknown[],
  at: { marks: readonly Mark[]; reading: DeltaReading; index: number },
) {
  return inserted.flatMap((child, offset) => {
    if (typeof child === 'string') return child.length > 0 ? [schema.text(child, at.marks)] : [];
    const reading = { ...at.reading, shared: childOf(at.reading, at.index + offset) };
    const node = deltaToNode(schema, child as AnyDelta, reading);
    return [at.marks.length > 0 ? node.mark(at.marks) : node];
  });
}

/** The children a finished, insert-only delta holds, in the layout it is read in. */
export function deltaToFragment(
  schema: Schema,
  value: AnyDelta,
  reading: DeltaReading = defaultReading(),
): Fragment {
  const nodes: Node[] = [];
  let index = 0;
  for (let op = value.children.start; op !== null; op = op.next) {
    if (delta.$textOp.check(op)) {
      if (op.insert.length > 0) {
        nodes.push(schema.text(op.insert, formatMarks(schema, op.format as Format | null)));
      }
      index += op.insert.length;
    } else if (delta.$insertOp.check(op)) {
      const marks = formatMarks(schema, op.format as Format | null);
      const inserted = op.insert as unknown[];
      nodes.push(...insertedNodes(schema, inserted, { marks, reading, index }));
      index += inserted.length;
    } else {
      throw new Error('A finished delta holds only inserts.');
    }
  }
  return Fragment.from(nodes);
}

/** Writes a document into an empty shared type, in the caller's Yjs transaction. */
export function writeContent(type: Y.Type, node: Node, layout: RoomLayout = ROOM_LAYOUT): void {
  type.applyDelta(nodeToDelta(node, layout) as never);
}

/** The document a shared type holds, built by `schema`; `null` while it is empty. */
export function readContent(
  schema: Schema,
  type: Y.Type,
  layout: RoomLayout = ROOM_LAYOUT,
): Node | null {
  if (type.length === 0) return null;
  const value = type.toDelta({ deep: true }) as unknown as AnyDelta;
  const top = schema.topNodeType;
  const content = contentOf(schema, value, {
    reading: { layout, shared: () => type },
    type: top,
    id: null,
  });
  return top.create(topAttrs(value), content);
}
