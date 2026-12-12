import {
  ContentFormat,
  ContentString,
  ContentType,
  Item,
  iterateStructsByIdSet,
  type Transaction,
  Type,
} from '@y/y';
import { $insertOp, $textOp } from 'lib0/delta';
import type { Attrs, NodeType, Schema } from 'prosemirror-model';
import { FRAGMENT_RULES } from '../model/pagination/fragments.js';
import { isAttributedBlockSuggestion } from '../model/suggestion-identity.js';
import { COLUMN_ATTR, COLUMNS_ATTR } from '../model/table-columns.js';
import { type Fields, isFields, isObject, isString } from '../utils/value-guards.js';
import { isWholeRecordAttr, keyedAttrOf } from './delta.js';
import { isGuardFormatRecord, isGuardProposalMark } from './guard-format.js';
import { placementKey, validPlacement } from './placement-plan.js';
import { HEADER_KEY, IN_KEY, isWrapper, MARKER, readRoomType, TYPE_KEY } from './room-layout.js';
import type { RoomScope } from './room-scope.js';

function hasKnownFormats(format: Fields | null | undefined, schema: Schema): boolean {
  if (format === null || format === undefined) return true;
  return Object.entries(format).every(([key, attrs]: [string, unknown]) => {
    const name = key.split('--')[0] ?? '';
    const type = schema.marks[name];
    if (!type || !isFields(attrs)) return false;
    if (Object.keys(attrs).some((attribute) => !Object.hasOwn(type.spec.attrs ?? {}, attribute)))
      return false;
    const mark = type.create(attrs);
    if (!isGuardProposalMark(mark, schema)) return false;
    const canonical = type.excludes(type) ? name : `${name}--${JSON.stringify(mark.attrs)}`;
    return key === canonical;
  });
}

// Whether a value is a suggested break's record, as `breakOf` reads one.
function isBreakRecord(value: unknown): value is Fields {
  if (!isFields(value)) return false;
  const { change, id, author, ...rest } = value;
  return (
    (change === 'insert' || change === 'delete') &&
    isString(id) &&
    id.length > 0 &&
    (author === null || (isString(author) && author.length > 0)) &&
    Object.keys(rest).length === 0
  );
}

// Whether a block's suggested break and suggested formatting, when it holds them, are records.
function hasKnownRecords(type: Type, schema: Schema): boolean {
  const pending: unknown = type.getAttr('suggestionBreak');
  const format: unknown = type.getAttr('suggestionFormat');
  return (
    (pending === undefined || pending === null || isBreakRecord(pending)) &&
    (format === undefined || format === null || isGuardFormatRecord(format, schema))
  );
}

// A block suggested whole names its suggestion as a stored document's reader requires
// (DOCE-FORMAT-1.4).
function hasKnownSplit(type: Type): boolean {
  const kind: unknown = type.getAttr('suggestionSplitKind');
  const id: unknown = type.getAttr('suggestionSplitId');
  const author: unknown = type.getAttr('dataAuthor');
  return isAttributedBlockSuggestion({
    suggestionSplitKind: kind,
    suggestionSplitId: id,
    dataAuthor: author,
  });
}

// What only the pages set, as each type's value when whole: the attributes its fragment rule gives
// back when the parts join (`FRAGMENT_RULES`), which part of a split block a node is, a list item
// continued from an earlier page, a continued container's placeholder, and a later part's caption
// text. A room holds the document whole, so each holds its whole value there; another would draw a
// block as a part of one, or a caption with text that is not its own.
const WHOLE_ANY: Readonly<Attrs> = {
  splitPartIndex: null,
  orphanedListContinuation: false,
  continuationPlaceholder: false,
};
const WHOLE_OWN = new Map<string, Readonly<Attrs>>([
  ['table_caption', { continuedText: null }],
  ['code_caption', { continuedText: null }],
]);

/** Each attribute only the pages set on a node type, with its value when the node is whole. */
export function wholeValuesOf(name: string): Readonly<Attrs> {
  return { ...WHOLE_ANY, ...FRAGMENT_RULES[name]?.whole, ...WHOLE_OWN.get(name) };
}

// Whether a stored value is the whole value: unset, the value itself, or null for false.
const isWhole = <V>(value: V, whole: V) =>
  value === undefined || value === whole || (value === null && whole === false);

function hasPageOnlyAttr(type: Type, name: string): boolean {
  return Object.entries(wholeValuesOf(name)).some(
    ([attr, whole]) => !isWhole(type.getAttr(attr), whole),
  );
}

// One key of a record attribute (`values.document.name`, `columns.<id>`), which holds a text.
const isStoredKey = (name: string | number, value: unknown): value is string =>
  isString(name) && keyedAttrOf(name) !== null && isString(value);

// The node type a shared type holds: the top node at the root, a marker's by its `#type` (a
// textblock), or the one it is named for (DOCE-COLLAB-6.10).
function nodeTypeOf(type: Type, { schema, root }: { schema: Schema; root: Type }) {
  if (type === root) return schema.topNodeType;
  // A header cell is a plain cell with `#header` (DOCE-TABLES-1.8): its own name is refused.
  if (String(type.name) !== MARKER) return readRoomType(schema, String(type.name), false);
  const node = schema.nodes[String(type.getAttr(TYPE_KEY))];
  return node?.isTextblock && type.length === 0 ? node : undefined;
}

// Whether a list of wrappers (`#in`) names wrapper types with attributes of theirs only, none of
// them one only the pages set (a list item continued from a page).
function isKnownWrapperList(value: unknown, schema: Schema): value is readonly Fields[] {
  return (
    Array.isArray(value) &&
    value.every((wrapper) => {
      if (!isFields(wrapper)) return false;
      const { type, attrs } = wrapper;
      const node = schema.nodes[String(type)];
      if (!node || !isWrapper(node) || !isObject(attrs)) return false;
      const whole = wholeValuesOf(node.name);
      return Object.entries(attrs).every(
        ([key, held]: [string, unknown]) =>
          Object.hasOwn(node.spec.attrs ?? {}, key) &&
          (!(key in whole) || isWhole(held, whole[key])),
      );
    })
  );
}

// Whether a shared type is a table cell, a header cell among them.
const isCell = (type: Type) => String(type.name) === 'table_cell';

// Whether an attribute is one of the room's layout: a marker's node type, a block's wrappers, or a
// cell's header flag.
const isLayoutAttr = (
  type: Type,
  { key, value }: { key: string | number; value: unknown },
  schema: Schema,
) =>
  (key === TYPE_KEY && String(type.name) === MARKER) ||
  (key === IN_KEY && isKnownWrapperList(value, schema)) ||
  (key === HEADER_KEY && value === true && isCell(type));

interface ShapeOptions {
  readonly schema: Schema;
  readonly root: Type;
  /**
   * The live items the change inserted, by the shared type that holds them: a type the change did
   * not insert held its other items before, where an earlier change was checked, so only these are
   * read in it. A flow holds a whole container's text, which a change of one letter would otherwise
   * read whole (DOCE-COLLAB-6.10).
   */
  readonly fresh?: ReadonlyMap<Type, readonly Item[]>;
  /** Told of each type whose own attributes, node type or formats are refused, innermost first. */
  readonly refused?: ((type: Type) => void) | undefined;
}

// Whether an inserted item is content a type may hold: text, a known format or a known type.
function isKnownItem(item: Item, options: ShapeOptions): boolean {
  const { content } = item;
  if (content instanceof ContentString) return true;
  if (content instanceof ContentFormat)
    return (
      content.value === null || hasKnownFormats({ [content.key]: content.value }, options.schema)
    );
  return content instanceof ContentType && hasKnownContent(content.type, options);
}

// Whether a type's attributes are each one its node type, the root's stored records or the flowing
// layout has.
function hasKnownAttrs(type: Type, node: NodeType, options: ShapeOptions): boolean {
  if (!hasKnownSplit(type) || hasPageOnlyAttr(type, node.name)) return false;
  let known = true;
  // The root and a table keep a record by key (DOCE-COLLAB-6.9, DOCE-TABLES-1.8).
  const keyed = type === options.root || node.spec.tableRole === 'table';
  type.forEachAttr((value, key: string | number) => {
    // A record held whole is refused where it is kept by key.
    if (type === options.root && placementKey(key)) {
      if (!validPlacement(key, value)) known = false;
    } else if (keyed && isWholeRecordAttr(key)) known = false;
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
function hasKnownChildren(type: Type, options: ShapeOptions): boolean {
  const value = type.toDelta();
  for (let op = value.children.start; op !== null; op = op.next) {
    if (
      (!$insertOp.check(op) && !$textOp.check(op)) ||
      !hasKnownFormats(op.format, options.schema)
    ) {
      options.refused?.(type);
      return false;
    }
    if (
      $insertOp.check(op) &&
      op.insert.some((child) => !(child instanceof Type) || !hasKnownContent(child, options))
    )
      return false;
  }
  return true;
}

function hasKnownContent(type: Type, options: ShapeOptions): boolean {
  const node = nodeTypeOf(type, options);
  if (!node || !hasKnownAttrs(type, node, options)) {
    options.refused?.(type);
    return false;
  }
  const { fresh } = options;
  if (
    fresh &&
    type._item &&
    (!(type._item.parent instanceof Type) || !fresh.get(type._item.parent)?.includes(type._item))
  )
    return (fresh.get(type) ?? []).every((item) => isKnownItem(item, options));
  return hasKnownChildren(type, options);
}

function hasKnownMetadata(scope: RoomScope): boolean {
  if (scope.meta.length !== 0 || scope.comments.length !== 0) return false;
  let known = true;
  scope.meta.forEachAttr((_value, key: string | number) => {
    if (key !== 'formatVersion' && key !== 'template') known = false;
  });
  if (!known) return false;
  const template: unknown = scope.meta.getAttr('template');
  if (template === null || template === undefined) return true;
  if (!isFields(template)) return false;
  const pin = template;
  // A pin without a revision names the template's latest (DOCE-TEMPLATES-11.1).
  const { revision } = pin;
  return (
    isString(pin.id) &&
    (revision === undefined || revision === null || isString(revision)) &&
    Object.keys(pin).every((key) => key === 'id' || key === 'revision')
  );
}

// Whether a table names its columns: it holds a key of its column record.
function namesColumns(table: Type): boolean {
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
function isPlacedCell(cell: Type, transaction: Transaction): boolean {
  const table = cell.parent?.parent;
  if (!(table instanceof Type) || !namesColumns(table)) return true;
  const column: unknown = cell.getAttr(COLUMN_ATTR);
  if (!isString(column)) return false;
  const key = table._map.get(`${COLUMNS_ATTR}.${column}`);
  if (!key) return false;
  const { insertSet, deleteSet } = transaction;
  return !key.deleted || !(insertSet.hasId(key.id) || deleteSet.hasId(key.id));
}

// The cells a change added to a row, or whose column it changed.
function placedCells(transaction: Transaction): Type[] {
  const cells: Type[] = [];
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (!(struct instanceof Item) || struct.deleted) return;
    if (struct.content instanceof ContentType && isCell(struct.content.type))
      cells.push(struct.content.type);
    else if (
      struct.parentSub === COLUMN_ATTR &&
      struct.parent instanceof Type &&
      isCell(struct.parent)
    )
      cells.push(struct.parent);
  });
  return cells;
}

/** The schema must account for every stored path, including values its permissive reader ignores. */
export function hasGuardedShape(
  transaction: Transaction,
  options: { scopes: readonly RoomScope[]; schema: Schema },
): boolean {
  if (!options.scopes.every(hasKnownMetadata)) return false;
  const fresh = new Map<Type, Item[]>();
  // An item without a type to hold it cannot be read: the change is refused.
  let unplaced = false;
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    // An attribute is an item too; the type's attributes are read whole.
    if (!(struct instanceof Item) || struct.deleted || struct.parentSub !== null) return;
    if (!(struct.parent instanceof Type)) {
      unplaced = true;
      return;
    }
    const items = fresh.get(struct.parent);
    if (items) items.push(struct);
    else fresh.set(struct.parent, [struct]);
  });
  if (unplaced) return false;
  for (const type of transaction.changed.keys()) {
    if (!(type instanceof Type)) continue;
    let root = type;
    while (root.parent instanceof Type) root = root.parent;
    const scope = options.scopes.find((candidate) => candidate.content === root);
    // A type the change deleted holds nothing any more: a deleted marker keeps no attribute.
    if (type._item instanceof Item && type._item.deleted) continue;
    if (scope && !hasKnownContent(type, { schema: options.schema, root, fresh })) return false;
  }
  return placedCells(transaction).every((cell) => isPlacedCell(cell, transaction));
}

// How a refused shared type is named: its node type and element id.
function nameOf(type: Type): string {
  const name = String(type.name) === MARKER ? String(type.getAttr(TYPE_KEY)) : String(type.name);
  const id: unknown = type.getAttr('dataId');
  return isString(id) ? `${name} ${id}` : name;
}

/**
 * What a room's write guard would refuse in a scope as it stands, read whole, or null when it
 * refuses nothing: a seed's check, so a room never holds what refuses its honest writers'
 * changes (DOCE-COLLAB-6.2).
 */
export function guardedShapeFault(scope: RoomScope, schema: Schema): string | null {
  if (!hasKnownMetadata(scope))
    return 'its meta, which holds only the format version and a template pin';
  let refused: Type | null = null;
  const options = { schema, root: scope.content, refused: (type: Type) => (refused ??= type) };
  if (hasKnownContent(scope.content, options)) return null;
  const found: Type | null = refused;
  return found ? `its ${nameOf(found)}` : 'its content';
}
