// Stored-file readers that walk a stored document's own JSON, with no schema and no editor: an
// element by its id, the citations and embeds it holds and the text each comment thread is
// anchored to.

import { stringOrNull } from '../engine/attr-values.js';
import type { DocumentFile, StoredMark, StoredNode, StoredSection } from '../model/index.js';
import { EMBED_NODE } from '../model/schema/embed-nodes.js';
import { stableKey } from '../utils/stable-key.js';
import { nextPath, storedElementId, storedMarkRuns, walkStoredFile } from './stored-walk.js';

/** A stored element and where it is. */
export interface StoredElement {
  readonly node: StoredNode;
  /** Where it is, such as `sections[0].content[2]`. */
  readonly path: string;
  readonly section: StoredSection;
  /** The id of the element holding it, or null at a section's top. */
  readonly parentId: string | null;
}

/** A citation: a run of text a reference mark covers. */
export interface StoredCitation {
  /** The cited element's id for an internal reference, the host's id of the target otherwise. */
  readonly target: string | null;
  /** The kind of reference, such as `internal-heading` (the default) or a host's own kind. */
  readonly referenceType: string;
  /** Whether the reference was marked broken: its target is gone. */
  readonly broken: boolean;
  /** The citing text. */
  readonly text: string;
  /** Where its first node is. */
  readonly path: string;
  /** The id of the element holding it. */
  readonly parentId: string | null;
  /** The mark's stored attributes, such as the recorded data of a target outside the document. */
  readonly attrs: Readonly<NonNullable<StoredMark['attrs']>>;
}

/** An embed of a stored document: content the host keeps elsewhere, shown in the document. */
export interface StoredEmbed {
  /** The embed's element id. */
  readonly id: string | null;
  /** The host's kind of content. */
  readonly kind: string;
  /** The host's id of the content within its kind. */
  readonly source: string;
  /** The host's id of the state of the content the embed shows, or null when it records none. */
  readonly snapshot: string | null;
  readonly label: string;
  /** Where it is. */
  readonly path: string;
  /** The id of the element holding it, or null at a section's top. */
  readonly parentId: string | null;
}

/** A stored mark type that ties text to a comment thread. */
export type ThreadMarkType = 'comment' | 'insertion' | 'deletion' | 'formatChange';

/** The text a comment thread is anchored to in a stored document. */
export interface StoredThreadAnchor {
  readonly thread: string;
  /** The comment's state, `open` unless its anchor says `resolved` or `deleted`. */
  readonly state: 'open' | 'resolved' | 'deleted';
  /** The marks that tie it to the text: a comment's anchor, or the suggestions it discusses. */
  readonly marks: readonly ThreadMarkType[];
  /** The anchored text, its runs joined by spaces. */
  readonly text: string;
  /** The ids of the elements holding its runs, in reading order, each once. */
  readonly elementIds: readonly string[];
}

const THREAD_MARKS: readonly ThreadMarkType[] = [
  'comment',
  'insertion',
  'deletion',
  'formatChange',
];

/** The element of a stored document with an id, and where it is; null when none has it. */
export function findStoredElement(file: DocumentFile, id: string): StoredElement | null {
  let found: StoredElement | null = null;
  walkStoredFile(file, ({ node, path, section, parentId }) => {
    if (found) return false;
    if (storedElementId(node) === id) found = { node, path, section, parentId };
    return undefined;
  });
  return found;
}

/** The citations of a stored document in reading order, footnotes' where they are cited. */
export function listStoredCitations(file: DocumentFile): StoredCitation[] {
  return storedMarkRuns(file, 'reference').map(({ mark, text, path, parentId }) => {
    const attrs = mark.attrs ?? {};
    return {
      target: stringOrNull(attrs.target),
      referenceType: stringOrNull(attrs.referenceType) ?? 'internal-heading',
      broken: attrs.broken === true,
      text,
      path,
      parentId,
      attrs,
    };
  });
}

/** The embeds of a stored document in reading order. */
export function listStoredEmbeds(file: DocumentFile): StoredEmbed[] {
  const embeds: StoredEmbed[] = [];
  walkStoredFile(file, ({ node, path, parentId }) => {
    if (node.type !== EMBED_NODE) return undefined;
    const attrs = node.attrs ?? {};
    embeds.push({
      id: storedElementId(node),
      kind: stringOrNull(attrs.kind) ?? '',
      source: stringOrNull(attrs.source) ?? '',
      snapshot: stringOrNull(attrs.snapshot),
      label: stringOrNull(attrs.label) ?? '',
      path,
      parentId,
    });
    // An embed holds no other embed.
    return false;
  });
  return embeds;
}

interface ThreadQuote {
  state: StoredThreadAnchor['state'];
  marks: Set<ThreadMarkType>;
  ids: Set<string>;
  text: string;
  /** The next sibling and the marks whose ranges can continue there. */
  next: string;
  keys: Set<string>;
}

// The thread quotes covering one node, each with all its marks at that node.
function coveringThreads(
  marks: NonNullable<StoredNode['marks']>,
  found: Map<string, ThreadQuote>,
  parentId: string | null,
): Map<ThreadQuote, Set<string>> {
  const here = new Map<ThreadQuote, Set<string>>();
  for (const type of THREAD_MARKS) {
    for (const mark of marks) {
      const thread = mark.type === type ? stringOrNull(mark.attrs?.thread) : null;
      if (!thread) continue;
      const entry: ThreadQuote = found.get(thread) ?? {
        state: 'open',
        marks: new Set(),
        ids: new Set(),
        text: '',
        next: '',
        keys: new Set(),
      };
      entry.marks.add(type);
      const state = mark.attrs?.state;
      if (type === 'comment' && (state === 'resolved' || state === 'deleted')) entry.state = state;
      if (parentId) entry.ids.add(parentId);
      found.set(thread, entry);
      const keys = here.get(entry) ?? new Set<string>();
      keys.add(stableKey(mark));
      here.set(entry, keys);
    }
  }
  return here;
}

/**
 * The comment threads a stored document's text is anchored to, in the order they start: one per
 * thread, with every run its comment anchor and the suggestions it discusses mark.
 */
export function listStoredThreadAnchors(file: DocumentFile): StoredThreadAnchor[] {
  const found = new Map<string, ThreadQuote>();
  walkStoredFile(file, ({ node, path, parentId }) => {
    if (!node.marks?.length) return undefined;
    for (const [entry, keys] of coveringThreads(node.marks, found, parentId)) {
      const joined = entry.next === path && [...keys].some((key) => entry.keys.has(key));
      if (entry.next && !joined) entry.text += ' ';
      entry.text += node.text ?? '';
      entry.next = nextPath(path);
      entry.keys = keys;
    }
    return undefined;
  });
  return [...found].map(([thread, { state, marks, text, ids }]) => ({
    thread,
    state,
    marks: THREAD_MARKS.filter((type) => marks.has(type)),
    text,
    elementIds: [...ids],
  }));
}
