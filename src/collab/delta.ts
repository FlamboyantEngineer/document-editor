// ProseMirror nodes as Yjs 14 deltas, and back, with no DOM. Every node is a delta named by its
// type; its attributes, other than those left at their default, are the delta's attributes; its
// children are child deltas; text is text, with each mark as a format. A node's delta is cached by
// the node, so the unchanged subtrees of a new document cost nothing to convert and keep the
// fingerprints `delta.diff` compares.

import { Type, type YEvent } from '@y/y';
import {
  $deltaAny,
  $insertOp,
  $setAttrOp,
  $textOp,
  create as createDelta,
  type DeltaAny,
  type DeltaBuilderAny,
  type DeltaConf,
} from 'lib0/delta';
import { Fragment, Mark, type MarkType, type Node, type Schema } from 'prosemirror-model';
import { orderMarks } from '../model/schema/mark-order.js';
import { asColumns, COLUMNS_ATTR, orderedColumns } from '../model/table-columns.js';
import { type Fields, isFields, isObject, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import { appendFlow, type FlowWriter, markerOf, readFlow, unitAt } from './flow.js';
import { planOf } from './placement-plan.js';
import { project } from './placement-read.js';
import {
  HEADER_KEY,
  IN_KEY,
  isFlowContainer,
  isHeaderCell,
  readRoomType,
  roomNameOf,
  TYPE_KEY,
  type Wrapper,
} from './room-layout.js';
import { readTableRows } from './table-read.js';

/** A Yjs delta of any shape, as `lib0/delta` gives it. */
export type AnyDelta = DeltaAny;

/**
 * The change a deep event of a shared type holds, as a delta. Yjs's types leave the delta's class
 * unnamed, so the change is checked to be one where it enters.
 */
export function deepChangeOf(event: YEvent<DeltaConf>): AnyDelta {
  const change: unknown = event.deltaDeep;
  if (!$deltaAny.check(change)) throw new TypeError('A shared change is not a delta.');
  return change;
}

/** The children an insert op of a shared type holds, each checked to be a delta. */
export function childDeltas(inserted: readonly unknown[]): AnyDelta[] {
  return inserted.map((child) => {
    if (!$deltaAny.check(child)) throw new TypeError('A shared child is not a delta.');
    return child;
  });
}

/** The name of the shared document's top-level type that holds the document. */
export const CONTENT_TYPE = 'content';

type Builder = DeltaBuilderAny;
/**
 * A delta's attributes or a run's format as the shared document holds them, built one entry at a
 * time; each value is decoded by the reader of its attribute or mark.
 */
export type SharedFields = Writable<Fields>;

type Format = SharedFields;

// A mark type that excludes itself appears once on a run, so its name is its key. One that does not
// (comment highlights, suggestions) may appear several times with other attributes, so its key adds
// those attributes.
const KEY_SEPARATOR = '--';

const cache = new WeakMap<Node, AnyDelta>();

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
function formatMarks(schema: Schema, format: Format | null | undefined): readonly Mark[] {
  if (!format) return Mark.none;
  const marks: Mark[] = [];
  for (const [key, attrs] of Object.entries(format)) {
    if (attrs === null || attrs === undefined) continue;
    const separator = key.indexOf(KEY_SEPARATOR);
    const type = schema.marks[separator === -1 ? key : key.slice(0, separator)];
    if (type) marks.push(type.create(attrs));
  }
  return orderMarks(Mark.setFrom(marks));
}

const isDefault = <V>(value: V, fallback: V): boolean =>
  value === fallback || (isObject(value) && JSON.stringify(value) === JSON.stringify(fallback));

// The record attributes kept as one shared attribute per key, named by the attribute and the key
// (`values.document.name`), so writers who set different keys at once keep both, and an undo puts
// back only the keys its own change set: the top node's values (DOCE-COLLAB-6.9) and a table's
// columns (DOCE-TABLES-1.8).
const KEYED_ATTRS: ReadonlySet<string> = new Set(['values', COLUMNS_ATTR]);
const KEY_DOT = '.';

/** Whether a node keeps an attribute as one shared attribute per key. */
const isKeyedOn = (node: Node, name: string): boolean =>
  name === COLUMNS_ATTR
    ? node.type.spec.tableRole === 'table'
    : node.type === node.type.schema.topNodeType && KEYED_ATTRS.has(name);

/**
 * Whether a shared attribute is a record attribute held whole, which a room never keeps on the top
 * node or a table: it is read as nothing, replayed as nothing and refused by the guard.
 */
export const isWholeRecordAttr = (name: string | number): boolean =>
  isString(name) && KEYED_ATTRS.has(name);

/** The record attribute a shared attribute name holds one key of, with the key; null for none. */
export function keyedAttrOf(name: string): { attr: string; key: string } | null {
  const dot = name.indexOf(KEY_DOT);
  const attr = dot === -1 ? '' : name.slice(0, dot);
  return KEYED_ATTRS.has(attr) ? { attr, key: name.slice(dot + 1) } : null;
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
    // Each attribute is one shared attribute, a record attribute one per key.
    if (!isKeyedOn(node, name)) attrs[name] = value;
    else if (isFields(value))
      for (const [key, text] of Object.entries(value)) attrs[name + KEY_DOT + key] = text;
  }
  return Object.keys(attrs).length > 0 ? attrs : null;
}

function appendContent(builder: Builder, content: Fragment): void {
  content.forEach((child) => {
    if (child.isText) builder.insert(child.text ?? '', markFormat(child.marks));
    else builder.insert([nodeToDelta(child)], markFormat(child.marks));
  });
}

const flowWriter: FlowWriter = {
  block: (node, wrappers) => blockDelta(node, wrappers),
  inline: (builder, content) => appendContent(builder, content),
  attrs: storedAttrs,
};

/** The attributes a room stores for a node held whole: its stored attributes and its header flag. */
export function blockAttrs(node: Node): Format {
  const own = storedAttrs(node) ?? {};
  return isHeaderCell(node.type) ? { ...own, [HEADER_KEY]: true } : own;
}

// A node as a delta, with the wrappers a flow holds it in as its `#in` attribute: a flow container
// holds its blocks as one flow, any other node its children one by one.
function blockDelta(node: Node, wrappers: readonly Wrapper[]): AnyDelta {
  const builder = createDelta(roomNameOf(node.type));
  const attrs = blockAttrs(node);
  if (wrappers.length > 0) builder.setAttrs({ ...attrs, [IN_KEY]: wrappers });
  else if (Object.keys(attrs).length > 0) builder.setAttrs(attrs);
  if (isFlowContainer(node.type))
    appendFlow(builder, node.content, { writer: flowWriter, wrappers: [] });
  else appendContent(builder, node.content);
  return builder.done();
}

/** A block of a flow as the flow holds it: a textblock's marker, or the block's own type. */
export function flowBlockDelta(node: Node, wrappers: readonly Wrapper[]): AnyDelta {
  return node.isTextblock
    ? markerOf(node, { writer: flowWriter, wrappers })
    : blockDelta(node, wrappers);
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
export function nodeToDelta(node: Node): AnyDelta {
  let cached = cache.get(node);
  if (!cached) {
    cached = blockDelta(node, []);
    cache.set(node, cached);
  }
  return cached;
}

/** A node's children as an unnamed delta without attributes, for diffing content alone. */
export function contentToDelta(content: Fragment): AnyDelta {
  const builder = createDelta();
  appendContent(builder, content);
  return builder.done();
}

/** The attributes a delta sets. */
function deltaAttrs(value: AnyDelta): Format {
  const attrs: Format = {};
  for (const op of value.attrs) {
    if ($setAttrOp.check(op)) attrs[op.key] = op.value;
  }
  return attrs;
}

// A node's attributes from its shared ones, each record attribute gathered from its keys, as
// entries, so a key such as `__proto__` is a key like any other.
function gatheredAttrs(value: AnyDelta): Format {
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

/** How a delta is read: from the shared type it came from, when the reader has it. */
interface DeltaReading {
  /** The shared type the delta was read from, asked for only when the reading needs its items. */
  readonly shared?: (() => Type | undefined) | undefined;
}

// The shared type of the child at `index` of a shared type, when it is one.
const childOf =
  (reading: DeltaReading, index: number): (() => Type | undefined) =>
  () => {
    const child: unknown = reading.shared?.()?.get(index);
    return child instanceof Type ? child : undefined;
  };

// The id a node's stored attributes give it, when they give one.
function idOf(attrs: Format): string | null {
  const id = attrs['dataId'];
  return isString(id) && id !== '' ? id : null;
}

/** Builds the node a delta describes; throws on a node type the schema does not have. */
export function deltaToNode(schema: Schema, value: AnyDelta, reading: DeltaReading = {}): Node {
  const name = String(value.name);
  const stored = deltaAttrs(value);
  const type = readRoomType(schema, name, stored[HEADER_KEY] === true);
  if (!type) throw new Error(`The shared document holds a node of an unknown type: ${name}`);
  const attrs = type.spec.tableRole === 'table' ? gatheredAttrs(value) : stored;
  delete attrs[HEADER_KEY];
  const content = contentOf(schema, value, { reading, type, id: idOf(attrs) });
  const columns = type.spec.tableRole === 'table' ? asColumns(attrs[COLUMNS_ATTR]) : null;
  if (!columns) return type.create(attrs, content);
  const ordered = orderedColumns(columns);
  return type.create(
    { ...attrs, [COLUMNS_ATTR]: ordered },
    readTableRows(ordered, content.content),
  );
}

// A node's content from its delta: a flow container's flow, or another node's children one by one.
function contentOf(
  schema: Schema,
  value: AnyDelta,
  at: { reading: DeltaReading; type: Node['type']; id: string | null },
): Fragment {
  const { reading, type, id } = at;
  if (!isFlowContainer(type)) return deltaToFragment(schema, value, reading);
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

/** A flow container's content from its flow's delta. */
export function flowContentOf(
  schema: Schema,
  value: AnyDelta,
  at: { type: Node['type']; id: string | null; shared?: (() => Type | undefined) | undefined },
): Fragment {
  return contentOf(schema, value, {
    reading: { shared: at.shared },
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
    if (isString(child)) return child.length > 0 ? [schema.text(child, at.marks)] : [];
    const reading = { ...at.reading, shared: childOf(at.reading, at.index + offset) };
    if (!$deltaAny.check(child)) throw new TypeError('A shared child is neither text nor a delta.');
    const node = deltaToNode(schema, child, reading);
    return [at.marks.length > 0 ? node.mark(at.marks) : node];
  });
}

/** The children a finished, insert-only delta holds. */
export function deltaToFragment(
  schema: Schema,
  value: AnyDelta,
  reading: DeltaReading = {},
): Fragment {
  const nodes: Node[] = [];
  let index = 0;
  for (let op = value.children.start; op !== null; op = op.next) {
    if ($textOp.check(op)) {
      if (op.insert.length > 0) {
        nodes.push(schema.text(op.insert, formatMarks(schema, op.format)));
      }
      index += op.insert.length;
    } else if ($insertOp.check(op)) {
      const marks = formatMarks(schema, op.format);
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
export function writeContent(type: Type, node: Node): void {
  type.applyDelta(nodeToDelta(node));
}

/** The document a shared type holds, built by `schema`; `null` while it is empty. */
export function readContent(schema: Schema, type: Type): Node | null {
  const raw = readPhysical(schema, type);
  const plan = planOf(type);
  return raw && plan ? project(raw, plan).doc : raw;
}

/** The room before structural moves, in the order of the underlying shared types. */
export function readPhysical(schema: Schema, type: Type): Node | null {
  if (type.length === 0) return null;
  const value: AnyDelta = type.toDelta({ deep: true });
  const top = schema.topNodeType;
  const content = contentOf(schema, value, {
    reading: { shared: () => type },
    type: top,
    id: null,
  });
  return top.create(gatheredAttrs(value), content);
}
