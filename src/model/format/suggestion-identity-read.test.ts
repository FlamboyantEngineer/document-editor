// A stored suggestion must name its writer and have an id, as a room's write guard requires: the
// reader refuses one that does not under the default policy, leaves it out under `drop` and keeps
// it, listed, under `keep` (DOCE-FORMAT-1.4, DOCE-FORMAT-1.5).

import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { createDocumentSchema } from '../schema/document-schema.js';
import type { DocumentFile, StoredNode } from './document-format.js';
import { isDocumentFormatError, readDocumentFile } from './document-format-convert.js';

const schema = createDocumentSchema();

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});
const marked = (attrs: Readonly<Record<string, string>>): DocumentFile =>
  fileOf({
    type: 'paragraph',
    content: [{ type: 'text', text: 'suggested', marks: [{ type: 'insertion', attrs }] }],
  });
const suggestedBlock = (attrs: Record<string, string>): DocumentFile =>
  fileOf({ type: 'paragraph', attrs, content: [{ type: 'text', text: 'New' }] });

const suggestionMarks = (doc: Node) => {
  const names: string[] = [];
  doc.descendants((node) => {
    for (const mark of node.marks) names.push(mark.type.name);
    return true;
  });
  return names;
};
const paragraphOf = (doc: Node): Node | undefined => {
  const found: Node[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'paragraph') found.push(node);
    return found.length === 0;
  });
  return found[0];
};
// The message of the error a strict read throws, or null when it reads.
const readFailure = (file: DocumentFile): string | null => {
  try {
    readDocumentFile(file, schema);
  } catch (error) {
    return isDocumentFormatError(error) ? error.message : `not a format error: ${String(error)}`;
  }
  return null;
};

describe('DOCE-FORMAT-1.4 DOCE-FORMAT-1.5 suggestions without a writer or an id', () => {
  it.each([
    ['no author', marked({ thread: 't-1' })],
    ['no id', marked({ author: 'p-01' })],
    ['a block with no author', suggestedBlock({ suggestionKind: 'insertion', suggestionId: 's' })],
  ])('refuses a suggestion with %s under the default policy', (_case, file) => {
    expect(readFailure(file)).toMatch(/: a suggestion must name its author and have an id$/);
  });

  it('reads a suggestion that names its author and its thread or id', () => {
    const named: Readonly<Record<string, string>>[] = [
      { thread: 't-1', author: 'p-01' },
      { id: 'abcd0001', author: 'p-01' },
    ];
    for (const attrs of named) {
      const { doc, problems } = readDocumentFile(marked(attrs), schema);
      expect(problems).toEqual([]);
      expect(suggestionMarks(doc)).toEqual(['insertion']);
    }
    const block = suggestedBlock({ suggestionKind: 'deletion', suggestionId: 's' });
    expect(paragraphOf(readDocumentFile(block, schema).doc)?.attrs).toMatchObject({
      suggestionSplitKind: 'deletion',
    });
  });

  it('leaves the suggestion out under drop, its text kept', () => {
    const { doc, problems } = readDocumentFile(marked({ thread: 't-1' }), schema, {
      unknown: 'drop',
    });
    expect(suggestionMarks(doc)).toEqual([]);
    expect(doc.textBetween(0, doc.content.size)).toBe('suggested');
    expect(problems).toEqual([
      {
        path: 'sections[0].content[0].content[0].marks[0]',
        message: 'a suggestion must name its author and have an id',
        kept: false,
      },
    ]);
    const block = suggestedBlock({ suggestionKind: 'insertion', suggestionId: 's' });
    const read = readDocumentFile(block, schema, { unknown: 'drop' });
    expect(paragraphOf(read.doc)?.attrs).toMatchObject({ suggestionSplitKind: null });
    expect(read.problems.map((problem) => problem.kept)).toEqual([false]);
  });

  it('keeps the suggestion, listed, under keep', () => {
    const { doc, problems } = readDocumentFile(marked({ thread: 't-1' }), schema, {
      unknown: 'keep',
    });
    expect(suggestionMarks(doc)).toEqual(['insertion']);
    expect(problems.map(({ message, kept }) => ({ message, kept }))).toEqual([
      { message: 'a suggestion must name its author and have an id', kept: true },
    ]);
  });
});
