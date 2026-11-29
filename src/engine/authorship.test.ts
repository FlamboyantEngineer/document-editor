import { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import {
  createAuthorship,
  documentAuthors,
  isAuthorshipShown,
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
    const authors = documentAuthors(doc());
    expect(authors.map(({ id, characters }) => [id, characters])).toEqual([
      ['agent', 'by the agent and generated'.length],
      ['ada', 'Written by Ada, '.length],
    ]);
    expect(new Set(authors.map((author) => author.slot)).size).toBe(2);
    let state = EditorState.create({ doc: doc(), plugins: [createAuthorship()] });
    expect(isAuthorshipShown(state)).toBe(false);
    showAuthorship(true)(state, (tr) => (state = state.apply(tr)));
    expect(isAuthorshipShown(state)).toBe(true);
    type Found = { spec: unknown; type: { attrs: Record<string, string> } };
    const found = state.plugins[0]?.getState(state) as { decorations: { find: () => Found[] } };
    const marked = found.decorations.find().map((each) => each.type.attrs);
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

describe('writers kept by block', () => {
  it('DOCE-COLLAB-3.4 counts the writers again only in the block a letter changed and the nodes around it', () => {
    const content = Array.from({ length: 200 }, (_, index) => ({
      type: 'paragraph',
      attrs: { id: `p${String(index).padStart(7, '0')}`, author: index % 2 ? 'ada' : 'grace' },
      content: [{ type: 'text', text: `Line ${String(index)}` }],
    }));
    const { doc } = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content }] },
      documentSchema,
    );
    expect(documentAuthors(doc).map((author) => author.id)).toEqual(['ada', 'grace']);
    const state = EditorState.create({ doc });
    const typed = state.apply(state.tr.insertText('x', 10)).doc;
    const walked = vi.spyOn(Node.prototype, 'forEach');
    const authors = documentAuthors(typed);
    expect(walked.mock.contexts.map((node) => (node as Node).type.name)).toEqual([
      'doc',
      'page_section',
      'page',
      'page_content',
      'paragraph',
    ]);
    walked.mockRestore();
    const total = (each: readonly { characters: number }[]) =>
      each.reduce((sum, author) => sum + author.characters, 0);
    expect(total(authors)).toBe(total(documentAuthors(doc)) + 1);
  });
});
