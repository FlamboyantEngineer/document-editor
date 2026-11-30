import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import type * as SuggestedFormatting from './suggested-formatting.js';
import { listSuggestions } from './suggestion-decisions.js';

// Counts the nodes whose own parts are read: each is asked for its suggested formatting once.
const read = vi.hoisted(() => ({ nodes: 0 }));
vi.mock('./suggested-formatting.js', async (importOriginal) => {
  const original = await importOriginal<typeof SuggestedFormatting>();
  return {
    ...original,
    formatPartsOf: (...args: Parameters<typeof original.formatPartsOf>) => {
      read.nodes += 1;
      return original.formatPartsOf(...args);
    },
  };
});

const { marks } = documentSchema;

const inserted = (id: string, author: string | null, commentId: string | null = null) =>
  marks.insertion?.create({ dataId: id, dataAuthor: author, commentId }) as Mark;

const paragraph = (words: string, mark?: Mark) =>
  documentSchema.node('paragraph', null, documentSchema.text(words, mark ? [mark] : []));

function documentOf(blocks: number, suggested: readonly ProseMirrorNode[]) {
  const plain = Array.from({ length: blocks }, (_, index) => paragraph(`Block ${index}`));
  return documentSchema.node('doc', null, [
    ...suggested,
    ...plain,
    paragraph('Last', inserted('z', 'Edsger')),
  ]);
}

/** The suggestions as a fresh document of the same content reads them. */
const readAfresh = (doc: ProseMirrorNode) =>
  listSuggestions(documentSchema.nodeFromJSON(doc.toJSON()));

describe('suggestion parts kept by node', () => {
  it('DOCE-COMMENTS-3.7 reads only the nodes a typed letter changed, and moves the parts after it', () => {
    let state = EditorState.create({
      doc: documentOf(400, [
        paragraph('Ada wrote', inserted('a', 'Ada')),
        paragraph('Joined', inserted('c', 'Alan', 't1')),
        paragraph('Joined again', inserted('d', 'Grace', 't1')),
      ]),
    });
    expect(listSuggestions(state.doc)).toEqual(readAfresh(state.doc));
    read.nodes = 0;
    state = state.apply(state.tr.insertText('x', 100));
    const suggestions = listSuggestions(state.doc);
    // The changed paragraph and its one text node, not the document's 800.
    expect(read.nodes).toBe(2);
    expect(suggestions).toEqual(readAfresh(state.doc));
    expect(suggestions.map(({ id, author }) => [id, author])).toEqual([
      ['a', 'Ada'],
      ['c', 'Alan'],
      ['z', 'Edsger'],
    ]);
    // A part typed into the first block, and the block taken away.
    state = state.apply(state.tr.insert(1, documentSchema.text('New ', [inserted('g', 'Grace')])));
    expect(listSuggestions(state.doc)).toEqual(readAfresh(state.doc));
    state = state.apply(state.tr.delete(0, state.doc.child(0).nodeSize));
    expect(listSuggestions(state.doc)).toEqual(readAfresh(state.doc));
    expect(listSuggestions(state.doc).map(({ id }) => id)).toEqual(['c', 'z']);
  });
});
