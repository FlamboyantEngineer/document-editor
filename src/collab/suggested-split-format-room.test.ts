// A suggested paragraph break inside a block that carries another writer's pending block format
// change, through a guarded room: the new block takes the format from before that change, so the
// room admits it and the change stays the other writer's to decide (DOCE-SUGGESTIONS-1.4,
// DOCE-COLLAB-7.2).
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';
import type { StoredNode } from '../model/index.js';
import { isFields } from '../utils/value-guards.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const places = {
  'a paragraph': [paragraph('Before'), paragraph('Rainfall by month')],
  'a table cell’s paragraph': [
    paragraph('Before'),
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [paragraph('Rainfall by month')] },
            { type: 'tableCell', content: [paragraph('Other')] },
          ],
        },
      ],
    },
  ],
} satisfies Record<string, StoredNode[]>;

// The type and suggestion authors of each text block, in order.
function blocksOf(doc: Node | null | undefined) {
  const blocks: string[] = [];
  doc?.descendants((node) => {
    if (!node.isTextblock) return true;
    const format: unknown = node.attrs.suggestionFormat;
    const author = isFields(format) ? `+${String(format.author)}` : '';
    blocks.push(`${node.type.name}${author}:${node.textContent}`);
    return false;
  });
  return blocks;
}

describe('a suggested break inside another writer’s pending block format change', () => {
  for (const [where, content] of Object.entries(places)) {
    it(`DOCE-SUGGESTIONS-1.4 DOCE-COLLAB-7.2 gives the new block the format from before the change, in ${where}`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
      });
      const { lin, grace } = writers;
      sync();
      // Lin's typing rule suggests the paragraph becomes a heading.
      lin.select(textAt(lin.state.doc, 'Rainfall'));
      lin.typeWithRules('## ');
      sync();
      expect(blocksOf(room())).toContain('heading+lin:Rainfall by month');
      grace.select(textAt(grace.state.doc, 'Rainfall') + 'Rainfall'.length);
      grace.key('Enter');
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(blocksOf(shared)).toEqual(
        expect.arrayContaining(['heading+lin:Rainfall', 'paragraph: by month']),
      );
      expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual([
        'lin',
        'grace',
      ]);
      expect(blocksOf(shared)).toEqual(blocksOf(lin.state.doc));
      // She goes on typing in her new block, which holds her own suggestion.
      grace.type('NEW');
      sync();
      expect(refused).toEqual([]);
      expect(blocksOf(room())).toContain('paragraph:NEW by month');
    });
  }

  it('DOCE-SUGGESTIONS-2.2 rejecting the format change leaves the suggested break and its words', () => {
    const { writers, sync, refused, room } = guardedWriters(places['a paragraph'] ?? [], {
      lin: SUGGESTER,
      grace: SUGGESTER,
      ada: { edit: true, suggest: true, comment: true, decide: true },
    });
    const { lin, grace, ada } = writers;
    sync();
    lin.select(textAt(lin.state.doc, 'Rainfall'));
    lin.typeWithRules('## ');
    sync();
    grace.select(textAt(grace.state.doc, 'Rainfall') + 'Rainfall'.length);
    grace.key('Enter');
    sync();
    const format = listSuggestions(ada.state.doc).find(({ author }) => author === 'lin');
    if (!format) throw new Error('Lin’s format change is missing.');
    ada.run(rejectSuggestion(format.id));
    sync();
    expect(refused).toEqual([]);
    expect(blocksOf(room())).toEqual([
      'paragraph:Before',
      'paragraph:Rainfall',
      'paragraph: by month',
    ]);
  });
});
