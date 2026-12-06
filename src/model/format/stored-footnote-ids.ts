import { type Fields, isString } from '../../utils/value-guards.js';
import type { DocumentFile, StoredNode } from './document-format.js';
// Footnote ids for a stored document read into the editor. The editor keeps a footnote's marker
// and its text together by id, so a footnote stored without one, as an import composes it, or with
// one an earlier footnote holds, is read with an id of its own: the first free one of the element
// id form, counting up, so the same file reads the same each time.

/** The footnote ids a read has given out, and those its stored document holds. */
export interface FootnoteIds {
  /** The id a footnote read with these attributes, its stored `footnoteId` among them, reads with. */
  take(read: Fields): string;
}

// Each stored node of some content, depth first.
function* storedNodes(content: readonly StoredNode[]): Generator<StoredNode> {
  for (const node of content) {
    yield node;
    if (node.content) yield* storedNodes(node.content);
  }
}

const footnoteIdOf = ({ type, attrs }: StoredNode): string | undefined => {
  const id = type === 'footnote' ? attrs?.id : undefined;
  return isString(id) ? id : undefined;
};

/** The footnote ids of a read of the stored `file`, or of stored content. */
export function createFootnoteIds(
  file: DocumentFile | readonly StoredNode[],
  reservedIds?: Iterable<string>,
): FootnoteIds {
  // Every footnote id stored anywhere in `file`: in its nodes' content and a document's sections.
  const held = new Set<string>();
  const contents = 'sections' in file ? file.sections.map(({ content }) => content) : [file];
  for (const content of contents)
    for (const node of storedNodes(content)) {
      const id = footnoteIdOf(node);
      if (id !== undefined) held.add(id);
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
