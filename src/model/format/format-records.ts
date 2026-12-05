// The stored form of tracked formatting records (DOCE-SUGGESTIONS-4.4): the marks a format change
// replaced, and a block's type and attributes before its change, are stored by their stored names,
// as the rest of the document is.

import type { Mark, NodeType, Schema } from 'prosemirror-model';
import { type Fields, isFields, isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { STORED_MARK_TYPES, STORED_NODE_TYPES, type StoredMark } from './document-format.js';

type Attrs = Writable<Fields>;

/** A stored node or mark: a record that names its type. */
export type StoredTyped = Fields & { readonly type: string };

/** Whether a stored value is a record that names its type, as a node or a mark is stored. */
export const isStoredTyped = (value: unknown): value is StoredTyped =>
  isFields(value) && isString(value.type);

/** A node type and attributes in either form, stored or the schema's. */
interface NodeShape {
  readonly type: string;
  readonly attrs?: Attrs | undefined;
}

const SCHEMA_MARK_NAMES = new Map(
  Object.entries(STORED_MARK_TYPES).map(([name, mapping]) => [mapping.type, name]),
);

/**
 * A mark's attributes with the format records they hold in their stored form: the marks a format
 * change replaced, each as `writeMark` stores it, and the mark types it changes by their stored
 * names. A record that is not a list is left as it is.
 */
export function writeMarkRecords(
  attrs: Attrs,
  schema: Schema,
  writeMark: (mark: Mark) => StoredMark,
): void {
  const { before, changed } = attrs;
  if (before && Array.isArray(before)) {
    const marks: readonly unknown[] = before;
    attrs.before = marks.map((each) => {
      const type = isStoredTyped(each) ? schema.marks[each.type] : null;
      return type && isFields(each)
        ? writeMark(type.create(isFields(each.attrs) ? each.attrs : null))
        : each;
    });
  }
  if (changed && Array.isArray(changed)) {
    const names: readonly unknown[] = changed;
    attrs.changed = names.map((name) =>
      isString(name) ? (STORED_MARK_TYPES[name]?.type ?? name) : name,
    );
  }
}

/** A block's format record with its type and attributes converted by `convert`. */
export function convertBlockRecord(
  record: Fields,
  convert: (shape: NodeShape) => NodeShape | null,
): Fields {
  if (!isString(record.type)) return record;
  const shape = convert({ type: record.type, attrs: isFields(record.attrs) ? record.attrs : {} });
  return shape ? { ...record, type: shape.type, attrs: shape.attrs ?? {} } : record;
}

const SCHEMA_NODE_NAMES = new Map(
  Object.entries(STORED_NODE_TYPES).map(([name, mapping]) => [mapping.type, name]),
);

/** How `readFormatRecords` reads what a record holds. */
interface RecordReaders {
  /** A stored mark, or null for a value that is not a record naming its type. */
  readonly readMark: (stored: StoredTyped | null) => Mark | null;
  readonly readAttrs: (type: NodeType, stored: Attrs | undefined) => Attrs;
}

/** A stored node's or mark's attributes with the format records they hold read back. */
export function readFormatRecords(attrs: Attrs, schema: Schema, readers: RecordReaders): Attrs {
  const { before, changed, suggestionFormat } = attrs;
  // The stored marks a format change replaced, read back by `readMark`; unknown ones are left out.
  if (before) {
    const marks: readonly unknown[] = Array.isArray(before) ? before : [];
    attrs.before = marks.flatMap((stored) => {
      const mark = readers.readMark(isStoredTyped(stored) ? stored : null);
      return mark ? [{ type: mark.type.name, attrs: mark.attrs }] : [];
    });
  }
  // The stored mark types a format change changes, by the schema's names.
  if (changed && Array.isArray(changed)) {
    const names: readonly unknown[] = changed;
    attrs.changed = names.map((name) =>
      isString(name) ? (SCHEMA_MARK_NAMES.get(name) ?? name) : name,
    );
  }
  if (suggestionFormat && isFields(suggestionFormat)) {
    attrs.suggestionFormat = convertBlockRecord(suggestionFormat, (shape) => {
      const name = SCHEMA_NODE_NAMES.get(shape.type) ?? shape.type;
      const type = schema.nodes[name];
      return type ? { type: name, attrs: readers.readAttrs(type, shape.attrs) } : null;
    });
  }
  return attrs;
}
