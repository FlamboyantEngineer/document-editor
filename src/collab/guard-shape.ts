import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import type { NodeType, Schema } from 'prosemirror-model';
import { FRAGMENT_RULES } from '../model/pagination/fragments.js';
import { COLUMN_ATTR, COLUMNS_ATTR } from '../model/table-columns.js';
import { type AnyDelta, isWholeRecordAttr, keyedAttrOf } from './delta.js';
import { isGuardFormatRecord, isGuardProposalMark } from './guard-format.js';
import { IN_KEY, isWrapper, MARKER, TYPE_KEY } from './room-layout.js';
import type { RoomScope } from './room-scope.js';

function hasKnownFormats(format: unknown, schema: Schema): boolean {
  if (format === null || format === undefined) return true;
  if (typeof format !== 'object' || Array.isArray(format)) return false;
  return Object.entries(format).every(([key, attrs]: [string, unknown]) => {
    const name = key.split('--')[0] ?? '';
    const type = schema.marks[name];
    if (!type || typeof attrs !== 'object' || attrs === null || Array.isArray(attrs)) return false;
    if (Object.keys(attrs).some((attribute) => !Object.hasOwn(type.spec.attrs ?? {}, attribute)))
      return false;
    const mark = type.create(attrs);
    if (!isGuardProposalMark(mark, schema)) return false;
    const canonical = type.excludes(type) ? name : `${name}--${JSON.stringify(mark.attrs)}`;
    return key === canonical;
  });
}

// Whether a value is a suggested break's record, as `breakOf` reads one.
function isBreakRecord(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { change, id, author, ...rest } = value as Record<string, unknown>;
  return (
    (change === 'insert' || change === 'delete') &&
    typeof id === 'string' &&
    id.length > 0 &&
    (author === null || (typeof author === 'string' && author.length > 0)) &&
    Object.keys(rest).length === 0
  );
}

// Whether a block's suggested break and suggested formatting, when it holds them, are records.
function hasKnownRecords(type: Y.Type, schema: Schema): boolean {
  const pending: unknown = type.getAttr('suggestionBreak');
  const format: unknown = type.getAttr('suggestionFormat');
  return (
    (pending === undefined || pending === null || isBreakRecord(pending)) &&
    (format === undefined || format === null || isGuardFormatRecord(format, schema))
  );
}

function hasKnownSplit(type: Y.Type): boolean {
  const kind: unknown = type.getAttr('suggestionSplitKind');
  if (kind === null || kind === undefined) return true;
  if (kind !== 'insertion' && kind !== 'deletion') return false;
  const id: unknown = type.getAttr('suggestionSplitId');
  if (typeof id !== 'string' || !id) return false;
  const author: unknown = type.getAttr('dataAuthor');
  return kind !== 'insertion' || (typeof author === 'string' && author.length > 0);
}

// What only the pages set, as each type's value when whole: the attributes its fragment rule gives
// back when the parts join (`FRAGMENT_RULES`), which part of a split block a node is, a list item
// continued from an earlier page, a continued container's placeholder, and a later part's caption
// text. A room holds the document whole, so each holds its whole value there; another would draw a
// block as a part of one, or a caption with text that is not its own.
const WHOLE_ANY: Readonly<Record<string, unknown>> = {
  splitPartIndex: null,
  orphanedListContinuation: false,
  continuationPlaceholder: false,
};
const WHOLE_OWN: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  table_caption: { continuedText: null },
  code_caption: { continuedText: null },
};

/** Each attribute only the pages set on a node type, with its value when the node is whole. */
export function wholeValuesOf(name: string): Readonly<Record<string, unknown>> {
  return { ...WHOLE_ANY, ...FRAGMENT_RULES[name]?.whole, ...WHOLE_OWN[name] };
}

// Whether a stored value is the whole value: unset, the value itself, or null for false.
const isWhole = (value: unknown, whole: unknown) =>
  value === undefined || value === whole || (value === null && whole === false);

function hasPageOnlyAttr(type: Y.Type, name: string): boolean {
  return Object.entries(wholeValuesOf(name)).some(
    ([attr, whole]) => !isWhole(type.getAttr(attr), whole),
  );
}

// One key of a record attribute (`values.document.name`, `columns.<id>`), which holds a text.
const isStoredKey = (name: string | number, value: unknown) =>
  typeof name === 'string' && keyedAttrOf(name) !== null && typeof value === 'string';

// The node type a shared type holds: the top node at the root, a marker's by its `#type` (a
// textblock), or the one it is named for (DOCE-COLLAB-6.10).
function nodeTypeOf(type: Y.Type, { schema, root }: { schema: Schema; root: Y.Type }) {
  if (type === root) return schema.topNodeType;
  if (String(type.name) !== MARKER) return schema.nodes[String(type.name)];
  const node = schema.nodes[String(type.getAttr(TYPE_KEY))];
  return node?.isTextblock && type.length === 0 ? node : undefined;
}

// Whether a list of wrappers (`#in`) names wrapper types with attributes of theirs only, none of
// them one only the pages set (a list item continued from a page).
function isKnownWrapperList(value: unknown, schema: Schema): boolean {
  return (
    Array.isArray(value) &&
    value.every((wrapper: unknown) => {
      if (typeof wrapper !== 'object' || wrapper === null) return false;
      const { type, attrs } = wrapper as { type?: unknown; attrs?: unknown };
      const node = schema.nodes[String(type)];
      if (!node || !isWrapper(node) || typeof attrs !== 'object' || attrs === null) return false;
      const whole = wholeValuesOf(node.name);
      return Object.entries(attrs).every(
        ([key, held]: [string, unknown]) =>
          Object.hasOwn(node.spec.attrs ?? {}, key) &&
          (!(key in whole) || isWhole(held, whole[key])),
      );
    })
  );
}

// Whether an attribute is one of the flowing layout's: a marker's node type, or a block's wrappers.
const isLayoutAttr = (
  type: Y.Type,
  { key, value }: { key: string | number; value: unknown },
  schema: Schema,
) =>
  (key === TYPE_KEY && String(type.name) === MARKER) ||
  (key === IN_KEY && isKnownWrapperList(value, schema));

interface ShapeOptions {
  readonly schema: Schema;
  readonly root: Y.Type;
  /**
   * The live items the change inserted, by the shared type that holds them: a type the change did
   * not insert held its other items before, where an earlier change was checked, so only these are
   * read in it. A flow holds a whole container's text, which a change of one letter would otherwise
   * read whole (DOCE-COLLAB-6.10).
   */
  readonly fresh?: ReadonlyMap<Y.Type, readonly Y.Item[]>;
}

// Whether an inserted item is content a type may hold: text, a known format or a known type.
function isKnownItem(item: Y.Item, options: ShapeOptions): boolean {
  const { content } = item;
  if (content instanceof Y.ContentString) return true;
  if (content instanceof Y.ContentFormat)
    return (
      content.value === null || hasKnownFormats({ [content.key]: content.value }, options.schema)
    );
  return content instanceof Y.ContentType && hasKnownContent(content.type, options);
}

// Whether a type's attributes are each one its node type, the root's stored records or the flowing
// layout has.
function hasKnownAttrs(type: Y.Type, node: NodeType, options: ShapeOptions): boolean {
  if (!hasKnownSplit(type) || hasPageOnlyAttr(type, node.name)) return false;
  let known = true;
  // The root and a table keep a record by key (DOCE-COLLAB-6.9, DOCE-TABLES-1.8).
  const keyed = type === options.root || node.spec.tableRole === 'table';
  type.forEachAttr((value: unknown, key: string | number) => {
    // A record held whole is refused where it is kept by key.
    if (keyed && isWholeRecordAttr(key)) known = false;
    else if (
      !Object.hasOwn(node.spec.attrs ?? {}, key) &&
      !(keyed && isStoredKey(key, value)) &&
      !isLayoutAttr(type, { key, value }, options.schema)
    )
      known = false;
  });
  return known && hasKnownRecords(type, options.schema);
}

// Whether a type the change inserted, or the root, holds known content, read whole.
function hasKnownChildren(type: Y.Type, options: ShapeOptions): boolean {
  const value = type.toDelta() as unknown as AnyDelta;
  for (let op = value.children.start; op !== null; op = op.next) {
    if (!delta.$insertOp.check(op) && !delta.$textOp.check(op)) return false;
    if (!hasKnownFormats(op.format, options.schema)) return false;
    if (
      delta.$insertOp.check(op) &&
      op.insert.some(
        (child: unknown) => !(child instanceof Y.Type) || !hasKnownContent(child, options),
      )
    )
      return false;
  }
  return true;
}

function hasKnownContent(type: Y.Type, options: ShapeOptions): boolean {
  const node = nodeTypeOf(type, options);
  if (!node || !hasKnownAttrs(type, node, options)) return false;
  const { fresh } = options;
  if (fresh && type._item && !fresh.get(type._item.parent as Y.Type)?.includes(type._item))
    return (fresh.get(type) ?? []).every((item) => isKnownItem(item, options));
  return hasKnownChildren(type, options);
}

function hasKnownMetadata(scope: RoomScope): boolean {
  if (scope.meta.length !== 0 || scope.comments.length !== 0) return false;
  let known = true;
  scope.meta.forEachAttr((_value: unknown, key: string | number) => {
    if (key !== 'formatVersion' && key !== 'template') known = false;
  });
  if (!known) return false;
  const template: unknown = scope.meta.getAttr('template');
  if (template === null || template === undefined) return true;
  if (typeof template !== 'object' || Array.isArray(template)) return false;
  const pin = template as Record<string, unknown>;
  return (
    typeof pin.id === 'string' &&
    typeof pin.revision === 'string' &&
    Object.keys(pin).every((key) => key === 'id' || key === 'revision')
  );
}

const isCell = (type: Y.Type) => {
  const name = String(type.name);
  return name === 'table_cell' || name === 'table_header';
};

// Whether a table names its columns: it holds a key of its column record.
function namesColumns(table: Y.Type): boolean {
  for (const [key, item] of table._map)
    if (!item.deleted && keyedAttrOf(key)?.attr === COLUMNS_ATTR) return true;
  return false;
}

/**
 * Whether a cell the change added or moved to a column names a column its table holds, or held
 * until a change the writer had not seen took it out, as a row added while another writer deleted
 * a column holds a cell of it, which readers do not show (DOCE-TABLES-1.8). A cell of no column, of
 * a column the table never held, or of one this change takes out would be content no reader shows.
 */
function isPlacedCell(cell: Y.Type, transaction: Y.Transaction): boolean {
  const table = cell.parent?.parent;
  if (!(table instanceof Y.Type) || !namesColumns(table)) return true;
  const column: unknown = cell.getAttr(COLUMN_ATTR);
  if (typeof column !== 'string') return false;
  const key = table._map.get(`${COLUMNS_ATTR}.${column}`);
  if (!key) return false;
  const { insertSet, deleteSet } = transaction;
  return !key.deleted || !(insertSet.hasId(key.id) || deleteSet.hasId(key.id));
}

// The cells a change added to a row, or whose column it changed.
function placedCells(transaction: Y.Transaction): Y.Type[] {
  const cells: Y.Type[] = [];
  Y.iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (!(struct instanceof Y.Item) || struct.deleted) return;
    if (struct.content instanceof Y.ContentType && isCell(struct.content.type))
      cells.push(struct.content.type);
    else if (struct.parentSub === COLUMN_ATTR && isCell(struct.parent as Y.Type))
      cells.push(struct.parent as Y.Type);
  });
  return cells;
}

/** The schema must account for every stored path, including values its permissive reader ignores. */
export function hasGuardedShape(
  transaction: Y.Transaction,
  options: { scopes: readonly RoomScope[]; schema: Schema },
): boolean {
  if (!options.scopes.every(hasKnownMetadata)) return false;
  const fresh = new Map<Y.Type, Y.Item[]>();
  Y.iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    // An attribute is an item too; the type's attributes are read whole.
    if (!(struct instanceof Y.Item) || struct.deleted || struct.parentSub !== null) return;
    const parent = struct.parent as Y.Type;
    const items = fresh.get(parent);
    if (items) items.push(struct);
    else fresh.set(parent, [struct]);
  });
  for (const type of transaction.changed.keys()) {
    let root = type;
    while (root.parent) root = root.parent;
    const scope = options.scopes.find((candidate) => candidate.content === root);
    // A type the change deleted holds nothing any more: a deleted marker keeps no attribute.
    if (type._item?.deleted) continue;
    if (scope && !hasKnownContent(type, { schema: options.schema, root, fresh })) return false;
  }
  return placedCells(transaction).every((cell) => isPlacedCell(cell, transaction));
}
