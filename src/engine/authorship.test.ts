import { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { decorationAttrs } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { STRUCTURE_EDITS } from '../../test/structure-edits.js';
import { readDocumentFile } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { stringOrNull } from './attr-values.js';
import {
  authorshipKey,
  createAuthorship,
  hasUnattributedText,
  isAuthorshipShown,
  listDocumentAuthors,
  showAuthorship,
} from './authorship.js';

const doc = () =>
  readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { author: 'ada' },
              content: [
                { type: 'text', text: 'Written by Ada, ' },
                {
                  type: 'text',
                  text: 'by the agent',
                  marks: [{ type: 'contributor', attrs: { author: 'agent' } }],
                },
                {
                  type: 'text',
                  text: ' and generated',
                  marks: [{ type: 'contributor', attrs: { author: 'agent', aiSession: 's1' } }],
                },
              ],
            },
          ],
        },
      ],
    },
    documentSchema,
  ).doc;

describe('authorship', () => {
  it('DOCE-COLLAB-3.1 tells who wrote what, and marks each writer and generated text while shown', () => {
    const authors = listDocumentAuthors(doc());
    expect(authors.map(({ id, characters }) => [id, characters])).toEqual([
      ['agent', 'by the agent and generated'.length],
      ['ada', 'Written by Ada, '.length],
    ]);
    expect(new Set(authors.map((author) => author.slot)).size).toBe(2);
    let state = EditorState.create({ doc: doc(), plugins: [createAuthorship()] });
    expect(isAuthorshipShown(state)).toBe(false);
    showAuthorship(true)(state, (tr) => (state = state.apply(tr)));
    expect(isAuthorshipShown(state)).toBe(true);
    const found = expectPresent(authorshipKey.getState(state));
    const marked = found.decorations.find().map(decorationAttrs);
    expect(marked).toHaveLength(3);
    // Only the text with the agent's session reads as generated.
    expect(marked.map((attrs) => attrs['data-author-source'] ?? null)).toEqual([
      null,
      null,
      'generated',
    ]);
    expect(showAuthorship(true)(state)).toBe(false);
  });
});

const suggested = (author: string) =>
  documentSchema.text('new', [
    documentSchema.mark('insertion', { dataId: `s-${author}`, dataAuthor: author }),
  ]);

// Writers' counts in one order, by writer.
const byWriter = ([a]: [string, number], [b]: [string, number]) => a.localeCompare(b);

const counted = (node: Node) => ({
  characters: listDocumentAuthors(node)
    .map(({ id, characters }) => [id, characters] as [string, number])
    .sort(byWriter),
  unknown: hasUnattributedText(node),
});

// What a count of every text run gives, writer by writer.
const whole = (node: Node) => {
  const characters = new Map<string, number>();
  let unknown = false;
  node.descendants((block) => {
    if (!block.isTextblock) return true;
    block.forEach((run) => {
      const mark = run.marks.find((each) => each.type.name === 'insertion');
      const author = stringOrNull(mark?.attrs.dataAuthor) ?? block.attrs.dataAuthor;
      if (isString(author) && author) {
        characters.set(author, (characters.get(author) ?? 0) + run.nodeSize);
      } else unknown = true;
    });
    return false;
  });
  return { characters: [...characters].sort(byWriter), unknown };
};

const total = (each: readonly { characters: number }[]) =>
  each.reduce((sum, author) => sum + author.characters, 0);

describe('writers kept by block', () => {
  it('DOCE-COLLAB-3.4 reads one block for a letter typed: the block it changed', () => {
    const content = Array.from({ length: 200 }, (_, index) => ({
      type: 'paragraph',
      attrs: { id: `p${String(index).padStart(7, '0')}`, author: index % 2 ? 'ada' : 'grace' },
      content: [{ type: 'text', text: `Line ${String(index)}` }],
    }));
    const { doc } = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content }] },
      documentSchema,
    );
    expect(listDocumentAuthors(doc).map((author) => author.id)).toEqual(['ada', 'grace']);
    const state = EditorState.create({ doc });
    const typed = state.apply(state.tr.insertText('x', 10)).doc;
    const walked = vi.spyOn(Node.prototype, 'forEach');
    const looked = vi.spyOn(WeakMap.prototype, 'get');
    const authors = listDocumentAuthors(typed);
    // Only the typed block is read; of the other blocks, none is looked up.
    expect(walked.mock.contexts.map((node) => expectInstance(node, Node).type.name)).toEqual([
      'paragraph',
    ]);
    const blocks = looked.mock.calls
      .map(([key]) => key)
      .filter((key): key is Node => key instanceof Node && key.type.name === 'paragraph');
    expect(blocks).toHaveLength(2);
    looked.mockRestore();
    walked.mockRestore();
    expect(total(authors)).toBe(total(listDocumentAuthors(doc)) + 1);
  });

  it('DOCE-COLLAB-3.4 counts from the version before as a whole count would, through text and structure edits', () => {
    const content = Array.from({ length: 30 }, (_, index) => ({
      type: 'paragraph',
      attrs: { id: `q${String(index).padStart(7, '0')}`, author: index % 3 ? 'ada' : null },
      content: [{ type: 'text', text: `Words ${String(index)}` }],
    }));
    const start = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content }] },
      documentSchema,
    ).doc;
    let state = EditorState.create({ doc: start });
    expect(counted(state.doc)).toEqual(whole(state.doc));
    const blockEnd = (index: number) => {
      let found = 0;
      let seen = 0;
      state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        if (seen === index) found = pos + node.nodeSize - 1;
        seen += 1;
        return false;
      });
      return found;
    };
    const edits = [
      () => state.tr.insertText('x', blockEnd(4)),
      () => state.tr.insert(blockEnd(7), suggested('grace')),
      () => state.tr.delete(blockEnd(2) - 3, blockEnd(5) - 2),
      () => state.tr.insert(blockEnd(0), suggested('lin')),
      () => state.tr.delete(blockEnd(0) - 3, blockEnd(0)),
      () => state.tr.delete(blockEnd(3) - 8, blockEnd(3)),
      () => state.tr.insertText('y', blockEnd(10)),
    ];
    for (const edit of edits) {
      state = state.apply(edit());
      expect(counted(state.doc)).toEqual(whole(state.doc));
    }
    for (const edit of STRUCTURE_EDITS) {
      state = state.apply(edit(state));
      expect(counted(state.doc)).toEqual(whole(state.doc));
    }
  });
});
