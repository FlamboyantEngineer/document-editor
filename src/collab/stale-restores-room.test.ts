// A writer's plain insertion inside a run another writer takes off at the same moment, in a room
// with and without a guard, in either order: the run comes off all of it, nobody's text spreads
// a mark over the rest of the paragraph, and nobody is cut off (DOCE-COLLAB-4.14, DOCE-COLLAB-7.8).
// And a writer's format changes one after another keep the values the writer gave each, as does
// a run the writer keeps while deleting the text around it.
import { toggleMark } from 'prosemirror-commands';
import type { Mark, Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { acceptSuggestion, listSuggestions } from '../engine/suggestion-decisions.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTING: WriterRights = { ...EDITOR, decide: false, suggesting: true };
const SENTENCE = 'The system shall report each fault within one second.';
const ORDERS = ['paste', 'removal'] as const;

function mark(name: string, attrs?: Record<string, unknown>): Mark {
  const type = documentSchema.marks[name];
  if (!type) throw new Error(`No ${name} mark in the schema.`);
  return type.create(attrs);
}

// A document's text, each run of the named mark in brackets.
function marked(doc: Node | null, name: string): string {
  let text = '';
  doc?.descendants((node) => {
    if (node.isText) {
      const on = node.marks.some((each) => each.type.name === name);
      text += on ? `[${node.text ?? ''}]` : (node.text ?? '');
    }
    return true;
  });
  return text;
}

// Each text that carries the named mark, with the mark's attributes.
function runsOf(doc: Node | null, name: string): string[] {
  const runs: string[] = [];
  doc?.descendants((node) => {
    const on = node.isText ? node.marks.find((each) => each.type.name === name) : undefined;
    if (on) runs.push(`${node.text ?? ''} ${JSON.stringify(on.attrs)}`);
    return true;
  });
  return runs;
}

const plainInsert = (doc: Node, after: string, text: string) => {
  const at = textAt(doc, after) + after.length;
  return { at, node: documentSchema.text(text) };
};
const start = (content: Node[]) =>
  documentSchema.node('doc', null, [documentSchema.node('paragraph', null, content)]);

describe('a plain insertion inside a run another writer takes off, in a room without a guard', () => {
  for (const first of ORDERS) {
    it(`DOCE-COLLAB-4.14 DOCE-COLLAB-6.10 takes bold off the whole run when the ${first} reaches the room first`, () => {
      const room = editingRoom(
        start([
          documentSchema.text('The system shall report '),
          documentSchema.text('each fault', [mark('strong')]),
          documentSchema.text(' within one second.'),
        ]),
        first === 'paste' ? ['ada', 'linus'] : ['linus', 'ada'],
      );
      const [ada, linus] = first === 'paste' ? room.readers : [...room.readers].reverse();
      if (!ada || !linus) throw new Error('The room has no readers.');
      const { at, node } = plainInsert(ada.state.doc, 'ea', 'XY');
      ada.dispatch(ada.state.tr.insert(at, node));
      const from = textAt(linus.state.doc, 'each');
      linus.dispatch(linus.state.tr.removeMark(from, from + 'each fault'.length, mark('strong')));
      room.settle();
      expect(marked(room.shared(), 'strong')).toBe(
        'The system shall report eaXYch fault within one second.',
      );
      for (const reader of room.readers)
        expect(reader.state.doc.eq(expectPresent(room.shared()))).toBe(true);
    });

    it(`DOCE-COLLAB-4.14 DOCE-COLLAB-6.10 accepts the whole insertion when the ${first} reaches the room first`, () => {
      const insertion = mark('insertion', { dataId: 's0000001', dataAuthor: 'grace' });
      const room = editingRoom(
        start([
          documentSchema.text('The system shall report each fault '),
          documentSchema.text('promptly ', [insertion]),
          documentSchema.text('within one second.'),
        ]),
        first === 'paste' ? ['ada', 'linus'] : ['linus', 'ada'],
      );
      const [ada, linus] = first === 'paste' ? room.readers : [...room.readers].reverse();
      if (!ada || !linus) throw new Error('The room has no readers.');
      const { at, node } = plainInsert(ada.state.doc, 'prompt', 'XY');
      ada.dispatch(ada.state.tr.insert(at, node));
      runOn(linus, acceptSuggestion('s0000001'));
      room.settle();
      expect(marked(room.shared(), 'insertion')).toBe(
        'The system shall report each fault promptXYly within one second.',
      );
      for (const reader of room.readers)
        expect(reader.state.doc.eq(expectPresent(room.shared()))).toBe(true);
    });
  }
});

describe('a format change inside a run another writer takes off', () => {
  for (const first of ['part', 'whole'] as const)
    it(`DOCE-COLLAB-4.14 takes bold off the whole run when the ${first} removal reaches the room first`, () => {
      const room = editingRoom(
        documentSchema.node('doc', null, [
          documentSchema.node('paragraph', null, [
            documentSchema.text('The system shall report '),
            documentSchema.text('each fault', [mark('strong')]),
            documentSchema.text(' within one second.'),
          ]),
        ]),
        first === 'part' ? ['ada', 'linus'] : ['linus', 'ada'],
      );
      const [ada, linus] = first === 'part' ? room.readers : [...room.readers].reverse();
      if (!ada || !linus) throw new Error('The room has no readers.');
      const part = textAt(ada.state.doc, 'ch fault');
      ada.dispatch(ada.state.tr.removeMark(part, part + 2, mark('strong')));
      const from = textAt(linus.state.doc, 'each');
      linus.dispatch(linus.state.tr.removeMark(from, from + 'each fault'.length, mark('strong')));
      room.settle();
      expect(marked(room.shared(), 'strong')).toBe(
        'The system shall report each fault within one second.',
      );
      for (const reader of room.readers)
        expect(reader.state.doc.eq(expectPresent(room.shared()))).toBe(true);
    });

  for (const first of ['part', 'whole'] as const)
    it(`DOCE-COLLAB-7.8 admits a part of bold taken off while another editor takes off all, the ${first} removal first`, () => {
      const paragraph = [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: SENTENCE }],
        },
      ];
      const rights =
        first === 'part' ? { ada: EDITOR, linus: EDITOR } : { linus: EDITOR, ada: EDITOR };
      const { writers, sync, refused, room } = guardedWriters(paragraph, rights);
      const { ada, linus } = writers;
      sync();
      const from = textAt(linus.state.doc, 'each');
      const to = from + 'each fault'.length;
      linus.dispatch(linus.state.tr.addMark(from, to, mark('strong')));
      sync();
      const part = textAt(ada.state.doc, 'ch fault');
      ada.dispatch(ada.state.tr.removeMark(part, part + 2, mark('strong')));
      linus.dispatch(linus.state.tr.removeMark(from, to, mark('strong')));
      sync();
      expect(refused).toEqual([]);
      expect(marked(room(), 'strong')).toBe(SENTENCE);
      for (const writer of [ada, linus])
        expect(writer.state.doc.eq(expectPresent(room()))).toBe(true);
    });
});

describe('a plain insertion inside a run another writer takes off, in a guarded room', () => {
  const paragraph = [
    { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: SENTENCE }] },
  ];

  for (const first of ORDERS) {
    for (const paster of ['an editor', 'a suggester'] as const) {
      it(`DOCE-COLLAB-7.8 admits ${paster}'s paste into a suggestion accepted at once, the ${first} first`, () => {
        const ada = paster === 'an editor' ? EDITOR : SUGGESTING;
        // The room takes the writers' changes in the order of their names here.
        const rights =
          first === 'paste'
            ? { ada, grace: SUGGESTING, linus: EDITOR }
            : { linus: EDITOR, grace: SUGGESTING, ada };
        const { writers, sync, refused, room } = guardedWriters(paragraph, rights);
        sync();
        writers.grace.select(textAt(writers.grace.state.doc, 'within'));
        writers.grace.type('promptly ');
        sync();
        const id = listSuggestions(writers.linus.state.doc)[0]?.id ?? '';
        const { at, node } = plainInsert(writers.ada.state.doc, 'prompt', 'XY');
        writers.ada.dispatch(writers.ada.state.tr.insert(at, node));
        writers.linus.run(acceptSuggestion(id));
        sync();
        expect(refused).toEqual([]);
        expect(marked(room(), 'insertion')).toBe(
          paster === 'an editor'
            ? 'The system shall report each fault promptXYly within one second.'
            : 'The system shall report each fault prompt[XY]ly within one second.',
        );
        for (const writer of Object.values(writers))
          expect(writer.state.doc.eq(expectPresent(room()))).toBe(true);
      });
    }

    it(`DOCE-COLLAB-7.8 admits a paste into bold another editor takes off at once, the ${first} first`, () => {
      const rights =
        first === 'paste' ? { ada: EDITOR, linus: EDITOR } : { linus: EDITOR, ada: EDITOR };
      const { writers, sync, refused, room } = guardedWriters(paragraph, rights);
      const { ada, linus } = writers;
      sync();
      const from = textAt(linus.state.doc, 'each');
      const to = from + 'each fault'.length;
      linus.dispatch(linus.state.tr.addMark(from, to, mark('strong')));
      sync();
      const { at, node } = plainInsert(ada.state.doc, 'ea', 'XY');
      ada.dispatch(ada.state.tr.insert(at, node));
      linus.dispatch(linus.state.tr.removeMark(from, to, mark('strong')));
      sync();
      expect(refused).toEqual([]);
      expect(marked(room(), 'strong')).toBe(
        'The system shall report eaXYch fault within one second.',
      );
      for (const writer of [ada, linus])
        expect(writer.state.doc.eq(expectPresent(room()))).toBe(true);
    });
  }
});

const give = (
  reader: { state: { doc: Node; tr: Transaction }; dispatch(tr: Transaction): void },
  word: string,
  name: string,
  attrs: Record<string, unknown>,
) => {
  const from = textAt(reader.state.doc, word);
  reader.dispatch(reader.state.tr.addMark(from, from + word.length, mark(name, attrs)));
};

describe("a writer's format changes one after another", () => {
  const MARKS = [
    [
      'link',
      { href: 'https://a.example', dataId: 'l0000001' },
      { href: 'https://b.example', dataId: 'l0000002' },
    ],
    ['reference', { targetId: 't0000001' }, { targetId: 't0000002' }],
    ['contributor', { dataAuthor: 'grace' }, { dataAuthor: 'ada' }],
    ['code', { dataId: 'c0000001' }, { dataId: 'c0000002' }],
  ] as const;
  const PLACES = [
    ['three', 'in the same paragraph'],
    ['beta', 'in the next paragraph'],
  ] as const;
  const start = () =>
    documentSchema.node('doc', null, [
      documentSchema.node('paragraph', null, [documentSchema.text('one two three')]),
      documentSchema.node('paragraph', null, [documentSchema.text('alpha beta gamma')]),
    ]);

  for (const [name, first, second] of MARKS)
    for (const [word, place] of PLACES)
      it(`DOCE-COLLAB-4.14 keeps both ${name} marks a writer gives ${place}, each sent on its own`, () => {
        const room = editingRoom(start(), ['ada', 'linus']);
        const [ada] = room.readers;
        if (!ada) throw new Error('The room has no readers.');
        give(ada, 'two', name, first);
        room.settle();
        give(ada, word, name, second);
        const meant = runsOf(ada.state.doc, name);
        room.settle();
        expect(meant).toHaveLength(2);
        expect(runsOf(room.shared(), name)).toEqual(meant);
        for (const reader of room.readers) expect(runsOf(reader.state.doc, name)).toEqual(meant);
      });

  for (const [word, place] of PLACES)
    it(`DOCE-COLLAB-7.8 admits both links an editor gives ${place}, each sent on its own, in a guarded room`, () => {
      const paragraphs = [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'one two three' }],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000002' },
          content: [{ type: 'text', text: 'alpha beta gamma' }],
        },
      ];
      const { writers, sync, refused, room } = guardedWriters(paragraphs, {
        ada: EDITOR,
        linus: EDITOR,
      });
      sync();
      give(writers.ada, 'two', 'link', MARKS[0][1]);
      sync();
      give(writers.ada, word, 'link', MARKS[0][2]);
      const meant = runsOf(writers.ada.state.doc, 'link');
      sync();
      expect(refused).toEqual([]);
      expect(meant).toHaveLength(2);
      expect(runsOf(room(), 'link')).toEqual(meant);
      for (const writer of Object.values(writers))
        expect(runsOf(writer.state.doc, 'link')).toEqual(meant);
    });
});

describe('a writer deleting the text around a run they formatted, as an editor writes it piece by piece', () => {
  it('DOCE-COLLAB-4.14 DOCE-COLLAB-7.8 admits a suggester deleting her own insertions around her italic deleted word', () => {
    const { writers, sync, refused, conflicted, room } = guardedWriters(
      [{ type: 'paragraph', content: [{ type: 'text', text: 'Report 3 faults.' }] }],
      { grace: { ...SUGGESTING, edit: false }, ada: EDITOR },
    );
    const { grace, ada } = writers;
    sync();
    // Grace suggests "AB" before "3" and "CD" after it, suggests italic over "B3C", then suggests
    // deleting "3": "3" carries the deletion and the format change, "B" and "C" her insertion.
    grace.select(textAt(grace.state.doc, '3'));
    grace.type('AB');
    sync();
    grace.select(textAt(grace.state.doc, '3') + 1);
    grace.type('CD');
    sync();
    const b = textAt(grace.state.doc, 'B');
    grace.select(b, b + 3);
    grace.run(toggleMark(mark('em').type));
    sync();
    const three = textAt(grace.state.doc, '3');
    grace.select(three, three + 1);
    grace.key('Backspace');
    sync();
    // She takes back her insertions around it: only her struck, italic "3" stays.
    const a = textAt(grace.state.doc, 'A');
    grace.select(a, a + 5);
    grace.key('Backspace');
    const meant = marked(grace.state.doc, 'em');
    sync();
    expect(meant).toBe('Report [3] faults.');
    expect(refused).toEqual([]);
    expect(conflicted).toEqual([]);
    expect(marked(room(), 'em')).toBe(meant);
    expect(marked(ada.state.doc, 'em')).toBe(meant);
  });
});
