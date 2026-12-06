// Whether a document's content differs from the content it was saved with, compared as stored: what
// the editor derives and does not store, such as heading levels, never makes a document dirty.
// Element ids and who wrote what are not content either: a change of ids or authorship alone
// leaves a document clean.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type {
  DocumentFile,
  StoredMark,
  StoredNode,
  StoredSection,
} from '../model/format/document-format.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import { elementIdKey } from './stored-elements.js';

type StoredAttrs = NonNullable<StoredNode['attrs']>;

// A run of text as content: its text and its marks as text.
interface ContentText {
  text: string;
  marks: string;
}

// A stored node as content, which two nodes compare by.
interface ContentNode {
  type: string;
  attrs: StoredAttrs | undefined;
  marks: ReturnType<typeof contentMarks>;
  text: string | undefined;
  content: (ContentNode | ContentText)[];
}

// The stored attributes that record an element's authorship rather than its content.
const AUTHORSHIP_ATTRS: ReadonlySet<string> = new Set(['author', 'aiSession']);

// Marks that record who wrote a text rather than what it says.
const AUTHORSHIP_MARKS: ReadonlySet<string> = new Set(['contributor']);

// Attributes without the ones that record identity and authorship: `idKey` holds the element id,
// which on a footnote is not `id`, its footnote id and so content.
function withoutIdentity(attrs: StoredAttrs | undefined, idKey = 'id'): StoredAttrs | undefined {
  if (!attrs) return undefined;
  const kept = Object.entries(attrs).filter(([key]) => key !== idKey && !AUTHORSHIP_ATTRS.has(key));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

const contentMarks = (marks: readonly StoredMark[] | undefined) =>
  (marks ?? [])
    .filter((mark) => !AUTHORSHIP_MARKS.has(mark.type))
    .map((mark) => ({ type: mark.type, attrs: withoutIdentity(mark.attrs) }));

// A stored node as content: without identity, and with texts that only authorship split joined.
function normalize(node: StoredNode): ContentNode {
  const content: ContentNode['content'] = [];
  let last: ContentText | undefined;
  for (const child of node.content ?? []) {
    if (child.type === 'text') {
      const marks = JSON.stringify(contentMarks(child.marks));
      if (last?.marks === marks) {
        last.text += child.text ?? '';
        continue;
      }
      last = { text: child.text ?? '', marks };
      content.push(last);
      continue;
    }
    last = undefined;
    content.push(normalize(child));
  }
  return {
    type: node.type,
    attrs: withoutIdentity(node.attrs, elementIdKey(node)),
    marks: contentMarks(node.marks),
    text: node.text,
    content,
  };
}

/** A stored node's content as text two nodes compare by, whatever their ids and writers. */
export const storedNodeKey = (node: StoredNode): string => JSON.stringify(normalize(node));

const sectionKey = ({ content, ...settings }: StoredSection) => ({
  settings: withoutIdentity(settings),
  content: content.map(normalize),
});

// Variable texts as text that does not depend on the order their keys were stored in.
const valuesKey = (values: DocumentFile['values']) =>
  values ? Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null;

/**
 * The content of a stored document as text two documents compare by: its sections, language, direction
 * and the texts its variables show (DOCE-FORMAT-1.7).
 */
export function storedContentKey(
  file: Pick<DocumentFile, 'sections' | 'language' | 'direction' | 'values'>,
): string {
  return JSON.stringify({
    language: file.language ?? null,
    direction: file.direction ?? null,
    values: valuesKey(file.values),
    sections: file.sections.map(sectionKey),
  });
}

/** The content of an editor document, as stored, as text two documents compare by. */
export function contentKey(doc: ProseMirrorNode): string {
  return storedContentKey(writeDocumentFile(doc));
}
