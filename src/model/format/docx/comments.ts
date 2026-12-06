// A document's comment threads as Word's comments: each comment of a thread is a comment around
// the thread's anchored text, the replies linked to the opening comment by its paragraph id, and a
// resolved thread's opening comment marked done. A thread the document does not anchor, or that the
// host does not pass, is left out. A footnote holds no comment of its own, as word processors do
// not all open one there: a thread on a footnote's text is around the footnote's reference.

import type { StoredNode } from '../document-format.js';
import { keepAcceptedContent, type SuggestionsMode } from '../left-out.js';
import { escapeXml, WORD_NAMESPACES, XML_DECLARATION } from './word-xml.js';

/** One comment of a thread, as the host's comment store keeps it. */
export interface WordCommentEntry {
  readonly author: string;
  readonly text: string;
  /** When it was posted: an ISO 8601 date and time. */
  readonly createdAt?: string | undefined;
  /** When a deleted reply was deleted; it is left out. */
  readonly deletedAt?: string | undefined;
}

/** A comment thread, as the host's comment store keeps it. */
export interface WordCommentThread {
  readonly id: string;
  /** Open, resolved, or deleted, which is left out. */
  readonly state: 'open' | 'resolved' | 'deleted';
  /** The opening comment, then the replies, oldest first. */
  readonly entries: readonly WordCommentEntry[];
}

/** How comments are written: the threads, and the name to show for an author's id. */
export interface WordCommentOptions {
  readonly threads?: readonly WordCommentThread[] | undefined;
  readonly authorName?: ((author: string) => string | null | undefined) | undefined;
}

interface Anchored {
  readonly thread: WordCommentThread;
  /** The ids of its comments, the opening one first. */
  readonly ids: readonly number[];
  /** The last node it marks, after which its range ends. */
  last: StoredNode;
}

/** The comments a document writes, by thread, and those whose range has started. */
export interface WordComments {
  readonly anchored: Map<string, Anchored>;
  readonly started: Set<string>;
  /** The threads on each footnote's kept text, which mark its reference. */
  readonly footnotes: Map<StoredNode, readonly string[]>;
  readonly authorName: (author: string) => string;
}

const markedThreads = (node: StoredNode) =>
  (node.marks ?? [])
    .filter((mark) => mark.type === 'comment')
    .map((mark) => mark.attrs?.thread)
    .filter((thread): thread is string => typeof thread === 'string' && thread !== '');

// The threads that mark a node: its own, and a footnote's those of its text.
const threadsOf = (comments: WordComments, node: StoredNode) => [
  ...new Set([...markedThreads(node), ...(comments.footnotes.get(node) ?? [])]),
];

// Each node a writer keeps, in document order, parents before their content; a footnote's content
// is its own.
function visit(
  content: readonly StoredNode[] | undefined,
  suggestions: SuggestionsMode,
  found: (node: StoredNode) => void,
) {
  for (const node of keepAcceptedContent(content, suggestions)) {
    found(node);
    if (node.type !== 'footnote') visit(node.content, suggestions, found);
  }
}

// The threads that mark a footnote's kept text, at any depth.
function noteThreads(note: StoredNode, suggestions: SuggestionsMode): string[] {
  const threads: string[] = [];
  const collect = (content: readonly StoredNode[] | undefined) => {
    for (const node of keepAcceptedContent(content, suggestions)) {
      threads.push(...markedThreads(node));
      collect(node.content);
    }
  };
  collect(note.content);
  return [...new Set(threads)];
}

/** No comments, as a footnote's text is written: its threads are around its reference. */
export function withoutComments(comments: WordComments): WordComments {
  return { ...comments, anchored: new Map(), started: new Set(), footnotes: new Map() };
}

/** The comments of the threads a document's content anchors. */
export function createWordComments(
  content: readonly StoredNode[],
  options: WordCommentOptions & { readonly suggestions: SuggestionsMode },
): WordComments {
  // A deleted thread, and a deleted reply, are records the store keeps, not comments to write.
  const records = new Map(
    (options.threads ?? []).flatMap((thread) =>
      thread.state === 'deleted'
        ? []
        : [
            [
              thread.id,
              { ...thread, entries: thread.entries.filter((each) => each.deletedAt === undefined) },
            ] as const,
          ],
    ),
  );
  const anchored = new Map<string, Anchored>();
  const footnotes = new Map<StoredNode, readonly string[]>();
  const comments: WordComments = {
    anchored,
    started: new Set(),
    footnotes,
    authorName: (author) => options.authorName?.(author) || author,
  };
  let next = 0;
  visit(content, options.suggestions, (node) => {
    if (node.type === 'footnote') footnotes.set(node, noteThreads(node, options.suggestions));
    for (const id of threadsOf(comments, node)) {
      const known = anchored.get(id);
      if (known) known.last = node;
      const thread = records.get(id);
      if (known || !thread?.entries.length) continue;
      const ids = thread.entries.map(() => next++);
      anchored.set(id, { thread, ids, last: node });
    }
  });
  return comments;
}

/** The range starts a node opens: of each thread it marks whose range has not started. */
export function commentStarts(comments: WordComments, node: StoredNode): string {
  return threadsOf(comments, node)
    .filter((id) => comments.anchored.has(id) && !comments.started.has(id))
    .map((id) => {
      comments.started.add(id);
      return (comments.anchored.get(id)?.ids ?? [])
        .map((comment) => `<w:commentRangeStart w:id="${String(comment)}"/>`)
        .join('');
    })
    .join('');
}

/** The range ends and comment references after a node: of each thread it is the last node of. */
export function commentEnds(comments: WordComments, node: StoredNode): string {
  return threadsOf(comments, node)
    .map((id) => comments.anchored.get(id))
    .filter((anchored): anchored is Anchored => anchored?.last === node)
    .map((anchored) =>
      anchored.ids
        .map(
          (comment) =>
            `<w:commentRangeEnd w:id="${String(comment)}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${String(comment)}"/></w:r>`,
        )
        .join(''),
    )
    .join('');
}

// A comment's paragraph id: eight hexadecimal digits below 80000000, from its id.
const paragraphId = (comment: number) => (comment + 1).toString(16).toUpperCase().padStart(8, '0');

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => word.charAt(0))
    .join('')
    .toUpperCase();

function commentOf(comments: WordComments, entry: WordCommentEntry, comment: number): string {
  const name = comments.authorName(entry.author);
  const date = entry.createdAt ? ` w:date="${escapeXml(entry.createdAt)}"` : '';
  const lines = entry.text
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
    .join('<w:br/>');
  return [
    `<w:comment w:id="${String(comment)}" w:author="${escapeXml(name)}"${date} w:initials="${escapeXml(initials(name))}">`,
    `<w:p w14:paraId="${paragraphId(comment)}" w14:textId="77777777"><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>`,
    '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>',
    `<w:r>${lines}</w:r></w:p></w:comment>`,
  ].join('');
}

function extendedOf({ thread, ids }: Anchored): string[] {
  const opening = ids[0] ?? 0;
  return ids.map((comment, index) => {
    const parent = index > 0 ? ` w15:paraIdParent="${paragraphId(opening)}"` : '';
    const done = index === 0 && thread.state === 'resolved' ? '1' : '0';
    return `<w15:commentEx w15:paraId="${paragraphId(comment)}"${parent} w15:done="${done}"/>`;
  });
}

/** The comments part and its extension with replies and resolution; null without comments. */
export function writeCommentParts(
  comments: WordComments,
): { comments: string; extended: string } | null {
  const anchored = [...comments.anchored.values()];
  if (!anchored.length) return null;
  const written = anchored.flatMap((entry) =>
    entry.thread.entries.map((comment, index) =>
      commentOf(comments, comment, entry.ids[index] ?? 0),
    ),
  );
  return {
    comments: `${XML_DECLARATION}<w:comments ${WORD_NAMESPACES}>${written.join('')}</w:comments>`,
    extended: `${XML_DECLARATION}<w15:commentsEx ${WORD_NAMESPACES}>${anchored.flatMap(extendedOf).join('')}</w15:commentsEx>`,
  };
}
