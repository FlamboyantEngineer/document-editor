import { type Fields, isFields, isObject, isString } from '../../utils/value-guards.js';
// Footnote ids for a stored document read into the editor. The editor keeps a footnote's marker
// and its text together by id, so a footnote stored without one, as an import composes it, or with
// one an earlier footnote holds, is read with an id of its own: the first free one of the element
// id form, counting up, so the same file reads the same each time.

/** The footnote ids a read has given out, and those its stored document holds. */
export interface FootnoteIds {
  /** The id a footnote read with these attributes, its stored `footnoteId` among them, reads with. */
  take(read: Fields): string;
}

const footnoteIdOf = (node: Fields): string | undefined => {
  if (node.type !== 'footnote' || !isObject(node.attrs) || !('id' in node.attrs)) return undefined;
  return isString(node.attrs.id) ? node.attrs.id : undefined;
};

/** The footnote ids of a read of the stored `file`, or of stored content. */
export function createFootnoteIds(file: unknown, reservedIds?: Iterable<string>): FootnoteIds {
  // Every footnote id stored anywhere in `file`: in its nodes' content and a document's sections.
  const held = new Set<string>();
  const pending: unknown[] = [file];
  while (pending.length) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value;
      pending.push(...items);
    } else if (isFields(value)) {
      const id = footnoteIdOf(value);
      if (id !== undefined) held.add(id);
      pending.push(value.sections, value.content);
    }
  }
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
