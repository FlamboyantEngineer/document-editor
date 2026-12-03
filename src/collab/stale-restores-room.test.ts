// A writer's plain insertion inside a run another writer takes off at the same moment, in a room
// with and without a guard, in either order: the run comes off all of it, nobody's text spreads
// a mark over the rest of the paragraph, and nobody is cut off (DOCE-COLLAB-4.14, DOCE-COLLAB-7.8).
import type { Mark, Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { acceptSuggestion, listSuggestions } from '../engine/suggestion-decisions.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTING: WriterRights = { ...EDITOR, decide: false, suggesting: true };
const SENTENCE = 'The system shall report each fault within one second.';
const ORDERS = ['paste', 'removal'] as const;
const LAYOUTS = ['tree', 'flow'] as const;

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

const plainInsert = (doc: Node, after: string, text: string) => {
  const at = textAt(doc, after) + after.length;
  return { at, node: documentSchema.text(text) };
};

describe('a plain insertion inside a run another writer takes off, in a room without a guard', () => {
  const start = (content: Node[]) =>
    documentSchema.node('doc', null, [documentSchema.node('paragraph', null, content)]);

  for (const first of ORDERS) {
    it.each(LAYOUTS)(
      `DOCE-COLLAB-4.14 DOCE-COLLAB-6.10 takes bold off the whole run when the ${first} reaches the room first (%s layout)`,
      (layout) => {
        const room = editingRoom(
          start([
            documentSchema.text('The system shall report '),
            documentSchema.text('each fault', [mark('strong')]),
            documentSchema.text(' within one second.'),
          ]),
          first === 'paste' ? ['ada', 'linus'] : ['linus', 'ada'],
          layout,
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
          expect(reader.state.doc.eq(room.shared() as Node)).toBe(true);
      },
    );

    it.each(LAYOUTS)(
      `DOCE-COLLAB-4.14 DOCE-COLLAB-6.10 accepts the whole insertion when the ${first} reaches the room first (%s layout)`,
      (layout) => {
        const insertion = mark('insertion', { dataId: 's0000001', dataAuthor: 'grace' });
        const room = editingRoom(
          start([
            documentSchema.text('The system shall report each fault '),
            documentSchema.text('promptly ', [insertion]),
            documentSchema.text('within one second.'),
          ]),
          first === 'paste' ? ['ada', 'linus'] : ['linus', 'ada'],
          layout,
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
          expect(reader.state.doc.eq(room.shared() as Node)).toBe(true);
      },
    );
  }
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
          expect(writer.state.doc.eq(room() as Node)).toBe(true);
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
      for (const writer of [ada, linus]) expect(writer.state.doc.eq(room() as Node)).toBe(true);
    });
  }
});
