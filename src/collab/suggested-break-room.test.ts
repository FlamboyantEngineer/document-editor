// Suggested paragraph breaks through a guarded room: a writer who may only suggest presses Enter
// inside another writer's pending insertion or deletion, which the room admits, each word once
// (DOCE-SUGGESTIONS-1.4, DOCE-COLLAB-7.2).
import { toggleMark } from 'prosemirror-commands';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { breakRecord, setBreak } from '../engine/suggested-breaks.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';
import { insertTable } from '../engine/tables.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const content = [
  {
    type: 'paragraph',
    attrs: { id: 'a0000001' },
    content: [{ type: 'text', text: 'one two three four' }],
  },
];

const bold: Command = (state, dispatch) => {
  const strong = documentSchema.marks.strong;
  return strong ? toggleMark(strong)(state, dispatch) : false;
};

describe('a suggested break inside another writer’s suggestion, in a guarded room', () => {
  for (const kind of ['insertion', 'deletion'] as const) {
    it(`DOCE-SUGGESTIONS-1.4 DOCE-COLLAB-7.2 admits a suggester’s Enter inside another writer’s ${kind}`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
      });
      const { lin, grace } = writers;
      sync();
      if (kind === 'insertion') {
        lin.select(textAt(lin.state.doc, 'three'));
        lin.type('LL ');
      } else {
        const from = textAt(lin.state.doc, 'three');
        lin.select(from, from + 'three'.length);
        lin.key('Backspace');
      }
      sync();
      const inside = textAt(grace.state.doc, kind === 'insertion' ? 'LL' : 'three') + 1;
      grace.select(inside);
      grace.key('Enter');
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      if (!shared) throw new Error('The room is empty.');
      expect(shared.textBetween(0, shared.content.size, '|')).toBe(
        kind === 'insertion' ? 'one two L|L three four' : 'one two t|hree four',
      );
      expect(listSuggestions(shared).map(({ author }) => author)).toEqual(['lin', 'grace']);
      // Backspace takes her own break back out of lin's suggestion, which reads as before.
      grace.select(inside + 2);
      grace.key('Backspace');
      sync();
      expect(refused).toEqual([]);
      const back = room();
      expect(back?.textBetween(0, back.content.size, '|')).toBe(
        kind === 'insertion' ? 'one two LL three four' : 'one two three four',
      );
      expect(back && listSuggestions(back).map(({ author }) => author)).toEqual(['lin']);
    });

    it(`DOCE-SUGGESTIONS-2.2 DOCE-COLLAB-7.2 admits a reader’s decision on a break inside another writer’s ${kind}`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
        ada: { edit: false, suggest: false, comment: true, decide: true },
      });
      const { lin, grace, ada } = writers;
      sync();
      if (kind === 'insertion') {
        lin.select(textAt(lin.state.doc, 'three'));
        lin.type('LL ');
      } else {
        const from = textAt(lin.state.doc, 'three');
        lin.select(from, from + 'three'.length);
        lin.key('Backspace');
      }
      sync();
      grace.select(textAt(grace.state.doc, kind === 'insertion' ? 'LL' : 'three') + 1);
      grace.key('Enter');
      sync();
      const split = listSuggestions(ada.state.doc).find(({ author }) => author === 'grace');
      ada.run(rejectSuggestion(split?.id ?? ''));
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['lin']);
    });
  }

  it('DOCE-SUGGESTIONS-1.14 DOCE-COLLAB-6.6 admits a deletion across a list that takes back the writer’s own break before it', () => {
    const paragraph = (id: string, text: string, type = 'paragraph') => ({
      type,
      attrs: { id, ...(type === 'heading' ? { level: 1 } : {}) },
      content: [{ type: 'text', text }],
    });
    const { writers, sync, refused, room } = guardedWriters(
      [
        paragraph('a0000001', 'one two', 'heading'),
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [paragraph('a0000002', 'three')] }],
        },
        paragraph('a0000003', 'five six'),
      ],
      { grace: SUGGESTER },
    );
    const { grace } = writers;
    sync();
    grace.select(textAt(grace.state.doc, ' two'));
    grace.key('Enter');
    sync();
    // From inside the heading's first part, past her own break and the list, into the paragraph.
    grace.select(textAt(grace.state.doc, 'ne'), textAt(grace.state.doc, 'ive'));
    grace.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    const shared = room();
    expect(shared?.textBetween(0, shared.content.size, '|')).toBe('one two|three|five six');
    expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['grace']);
  });

  for (const change of ['join', 'split'] as const) {
    it(`DOCE-COLLAB-7.2 refuses a ${change} without a record that rides along with a suggested break`, () => {
      const lin = { type: 'insertion', attrs: { id: 'c0000042', author: 'lin' } };
      const block = (id: string, text: string) => ({
        type: 'paragraph',
        attrs: { id },
        content: [{ type: 'text', text, marks: [lin] }],
      });
      const { writers, sync, refused, room } = guardedWriters(
        [block('a0000001', 'LL'), block('a0000002', 'MM'), block('a0000003', 'NN')],
        {
          lin: SUGGESTER,
          grace: { edit: true, suggest: true, comment: true, decide: false, suggesting: true },
        },
      );
      const { grace } = writers;
      sync();
      // In one change, Grace suggests a break inside lin's insertion and joins or splits two of its
      // paragraphs with no record, so its words read the same once the breaks are left out.
      const tr = grace.state.tr.split(textAt(grace.state.doc, 'NN') + 1);
      const parted = tr.doc.resolve(textAt(tr.doc, 'N', 1)).before();
      tr.setNodeAttribute(parted, 'id', 'b0000001');
      setBreak(tr, parted, breakRecord('insert', 's0000001', 'grace'));
      if (change === 'join') tr.join(textAt(tr.doc, 'MM') - 1);
      else {
        tr.split(textAt(tr.doc, 'MM') + 1);
        tr.setNodeAttribute(tr.doc.resolve(textAt(tr.doc, 'M', 1)).before(), 'id', 'b0000002');
      }
      grace.raw(tr);
      expect(grace.state.doc.textBetween(0, grace.state.doc.content.size, '|')).toBe(
        change === 'join' ? 'LLMM|N|N' : 'LL|M|M|N|N',
      );
      sync();
      expect(refused).toEqual(['grace']);
      const shared = room();
      expect(shared?.textBetween(0, shared.content.size, '|')).toBe('LL|MM|NN');
    });
  }

  it('DOCE-COLLAB-7.2 refuses a join without a record inside another writer’s suggestion whose ends stay', () => {
    const lin = { type: 'insertion', attrs: { id: 'c0000042', author: 'lin' } };
    const { writers, sync, refused, room } = guardedWriters(
      [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'one ' },
            { type: 'text', text: 'LL', marks: [lin] },
          ],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000002' },
          content: [
            { type: 'text', text: 'MM', marks: [lin] },
            { type: 'text', text: ' two' },
          ],
        },
      ],
      {
        lin: SUGGESTER,
        grace: { edit: true, suggest: true, comment: true, decide: false, suggesting: true },
      },
    );
    const { grace } = writers;
    sync();
    // In one change, Grace suggests a break inside lin's insertion and joins its two paragraphs
    // with no record, the suggestion's first and last letters where they were.
    const tr = grace.state.tr.split(textAt(grace.state.doc, 'LL') + 1);
    const parted = tr.doc.resolve(textAt(tr.doc, 'L', 1)).before();
    tr.setNodeAttribute(parted, 'id', 'b0000001');
    setBreak(tr, parted, breakRecord('insert', 's0000001', 'grace'));
    grace.raw(tr.join(textAt(tr.doc, 'MM') - 1));
    expect(grace.state.doc.textBetween(0, grace.state.doc.content.size, '|')).toBe('one L|LMM two');
    sync();
    expect(refused).toEqual(['grace']);
    const shared = room();
    expect(shared?.textBetween(0, shared.content.size, '|')).toBe('one LL|MM two');
  });

  for (const where of ['at the end of', 'inside'] as const) {
    it(`DOCE-COLLAB-7.2 admits a suggester’s typing ${where} another writer’s pending format change`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
      });
      const { lin, grace } = writers;
      sync();
      const from = textAt(lin.state.doc, 'two');
      lin.select(from, from + 'two three'.length);
      lin.run(bold);
      sync();
      // Grace's typed text takes lin's format change with her own insertion: lin's suggestion
      // holds its blocks as before.
      const at = textAt(grace.state.doc, 'two') + (where === 'inside' ? 'tw'.length : 'two'.length);
      grace.select(at);
      grace.type('NEW ');
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared?.textContent).toBe(
        where === 'inside' ? 'one twNEW o three four' : 'one twoNEW  three four',
      );
    });
  }

  it('DOCE-COLLAB-7.2 admits a suggester’s typing inside another writer’s insertion under their format change', () => {
    const { writers, sync, refused, room } = guardedWriters(content, {
      lin: SUGGESTER,
      grace: SUGGESTER,
    });
    const { lin, grace } = writers;
    sync();
    lin.select(textAt(lin.state.doc, 'three'));
    lin.type('LL ');
    const from = textAt(lin.state.doc, 'LL');
    lin.select(from, from + 'LL three'.length);
    lin.run(bold);
    sync();
    grace.select(textAt(grace.state.doc, 'LL') + 1);
    grace.type('NEW');
    sync();
    expect(refused).toEqual([]);
    expect(room()?.textContent).toBe('one two LNEWL three four');
  });

  it('DOCE-COLLAB-7.2 admits a suggester’s table inside another writer’s pending format change', () => {
    const { writers, sync, refused, room } = guardedWriters(content, {
      lin: SUGGESTER,
      grace: SUGGESTER,
    });
    const { lin, grace } = writers;
    sync();
    const from = textAt(lin.state.doc, 'two');
    lin.select(from, from + 'two three'.length);
    lin.run(bold);
    sync();
    grace.select(textAt(grace.state.doc, 'two') + 'tw'.length);
    grace.run(insertTable({ rows: 1, columns: 2 }));
    sync();
    expect(refused).toEqual([]);
    let tables = 0;
    room()?.descendants((node) => {
      if (node.type.name === 'table') tables += 1;
      return true;
    });
    expect(tables).toBe(1);
  });
});
