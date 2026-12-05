import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { STRUCTURE_EDITS } from '../../test/structure-edits.js';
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
  expectPresent(marks.insertion?.create({ dataId: id, dataAuthor: author, commentId }));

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

/**
 * The suggestions a fresh instance of the module reads from the whole document, which keeps
 * nothing from the versions before and leaves the tested instance's own versions as they are.
 */
async function readWhole(doc: ProseMirrorNode) {
  vi.resetModules();
  const fresh = await import('./suggestion-decisions.js');
  return fresh.listSuggestions(doc);
}
const suggested = (index: number) =>
  paragraph(`Part ${String(index)}`, inserted(`p${String(index)}`, `writer${String(index % 3)}`));

// Blocks with parts of suggestions spread through the document, one of them wrapped in a quote by
// the edits, so each edit keeps some parts before it and moves some after it.
function suggestedDocument() {
  const blocks = Array.from({ length: 40 }, (_, index) =>
    index % 4 === 3 ? suggested(index) : paragraph(`Block ${String(index)}`),
  );
  return documentSchema.node('doc', null, blocks);
}

describe('suggestion parts kept by node', () => {
  it('DOCE-COMMENTS-3.7 reads only the nodes a typed letter changed, and moves the parts after it', async () => {
    let state = EditorState.create({
      doc: documentOf(400, [
        paragraph('Ada wrote', inserted('a', 'Ada')),
        paragraph('Joined', inserted('c', 'Alan', 't1')),
        paragraph('Joined again', inserted('d', 'Grace', 't1')),
      ]),
    });
    listSuggestions(state.doc);
    read.nodes = 0;
    state = state.apply(state.tr.insertText('x', 100));
    const suggestions = listSuggestions(state.doc);
    // The changed paragraph and its one text node, not the document's 800.
    expect(read.nodes).toBe(2);
    expect(suggestions.map(({ id, author }) => [id, author])).toEqual([
      ['a', 'Ada'],
      ['c', 'Alan'],
      ['z', 'Edsger'],
    ]);
    expect(suggestions).toEqual(await readWhole(state.doc));
  });

  it('DOCE-COMMENTS-3.7 reads each version from the one before as the whole document reads', async () => {
    let state = EditorState.create({ doc: suggestedDocument() });
    const edits = [
      ...STRUCTURE_EDITS,
      (now: EditorState) => now.tr.insertText('typed ', 30),
      (now: EditorState) => now.tr.insert(1, documentSchema.text('New ', [inserted('g', 'Grace')])),
      (now: EditorState) => now.tr.delete(0, now.doc.child(0).nodeSize),
    ];
    listSuggestions(state.doc);
    for (const edit of edits) {
      state = state.apply(edit(state));
      // Read from the version before, then checked against a reading of the whole document.
      const kept = listSuggestions(state.doc);
      expect(kept).toEqual(await readWhole(state.doc));
    }
  });
});
