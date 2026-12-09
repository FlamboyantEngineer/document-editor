import { type Fields, isFields, isString } from '../../utils/value-guards.js';
// Footnote ids for a stored document read into the editor. The editor keeps a footnote's marker
// and its text together by id, so a footnote stored without one, as an import composes it, or with
// one an earlier footnote holds, is read with an id of its own: the first free one of the element
// id form, counting up, so the same file reads the same each time.

/** The footnote ids a read has given out, and those its stored document holds. */
export interface FootnoteIds {
  /** The id a footnote read with these attributes, its stored `footnoteId` among them, reads with. */
  take(read: Fields): string;
}

// Each footnote id stored in some records and their content, depth first: a document's sections,
// a section's content, a node's. Values of any other shape hold none, so a misshapen file is read
// as far as it goes.
function collectFootnoteIds(records: readonly Fields[], held: Set<string>): void {
  for (const record of records) {
    const id = isFields(record.attrs) ? record.attrs.id : undefined;
    if (record.type === 'footnote' && isString(id)) held.add(id);
    const content: unknown = record.content;
    if (Array.isArray(content)) {
      const children: readonly unknown[] = content;
      collectFootnoteIds(children.filter(isFields), held);
    }
  }
}

/**
 * The footnote ids of a read of stored records, such as a document's sections or a holder of
 * stored content, whatever the shape of what they hold.
 */
export function createFootnoteIds(
  records: readonly Fields[],
  reservedIds?: Iterable<string>,
): FootnoteIds {
  // Every footnote id stored anywhere in `records`.
  const held = new Set<string>();
  collectFootnoteIds(records, held);
  let given: Set<string>;
  let next = 0;
  const fresh = () => {
    let id: string;
    do {
      next += 1;
      id = next.toString(16).padStart(8, '0');
    } while (held.has(id) || given.has(id));
    return id;
  };
  return {
    take({ footnoteId: stored }) {
      given ??= new Set(reservedIds);
      const id = isString(stored) && stored && !given.has(stored) ? stored : fresh();
      given.add(id);
      return id;
    },
  };
}
