// Honest writers in a guarded room: edits their rights allow reach the room and leave everyone
// connected, and an edit the room's rules refuse is refused in the editor with a notice before it
// is sent (DOCE-COLLAB-7.2, DOCE-SUGGESTIONS-1.15).
import { toggleMark } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import {
  type GuardedWriter,
  guardedWriters,
  textAt,
  type WriterRights,
} from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  acceptSuggestion,
  listSuggestions,
  rejectSuggestion,
} from '../engine/suggestion-decisions.js';
import type { StoredNode } from '../model/index.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
// A writer who may edit but not accept or reject suggestions.
const EDITS_ONLY: WriterRights = { edit: true, suggest: true, comment: true, decide: false };

const plain = (id: string, text: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

// "one two three four" with "two" bold.
const withBold = (id: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [
    { type: 'text', text: 'one ' },
    { type: 'text', text: 'two', marks: [{ type: 'strong' }] },
    { type: 'text', text: ' three four' },
  ],
});

const content = (): StoredNode[] => [
  withBold('a0000001'),
  plain('a0000002', 'alpha beta gamma delta'),
];

const textOf = (doc: Node | null) => doc?.textContent ?? '';

const marksAt = (doc: Node, text: string) =>
  doc
    .nodeAt(textAt(doc, text))
    ?.marks.map(
      (mark) =>
        `${mark.type.name}${mark.attrs.dataAuthor ? `:${String(mark.attrs.dataAuthor)}` : ''}`,
    )
    .sort() ?? [];

const room = <Name extends string>(rights: Record<Name, WriterRights>) => {
  const opened = guardedWriters(content(), rights);
  opened.sync();
  return opened;
};

describe('DOCE-COLLAB-7.2 a suggester’s own text takes the formatting around it', () => {
  it('admits text typed inside and right after a bold word, which is bold', () => {
    const { writers, sync, refused, room: shared } = room({ ada: EDITOR, grace: SUGGESTER });
    const { grace } = writers;
    grace.select(textAt(grace.state.doc, 'two') + 1);
    grace.type('X');
    sync();
    grace.select(textAt(grace.state.doc, ' three'));
    grace.type('Y');
    sync();
    expect(refused).toEqual([]);
    expect(marksAt(expectPresent(shared()), 'X')).toEqual(['insertion:grace', 'strong']);
    expect(marksAt(expectPresent(shared()), 'Y')).toEqual(['insertion:grace', 'strong']);
    expect(writers.ada.state.doc.eq(grace.state.doc)).toBe(true);
  });

  it('admits Enter in a paragraph that holds a bold word, its copies bold as the original', () => {
    const { writers, sync, refused, room: shared } = room({ ada: EDITOR, grace: SUGGESTER });
    const { grace } = writers;
    grace.select(textAt(grace.state.doc, ' four'));
    grace.key('Enter');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared()))).toHaveLength(1);
    expect(writers.ada.state.doc.eq(grace.state.doc)).toBe(true);
  });

  it('admits formatting the writer’s own suggested text later, and taking it off again', () => {
    const { writers, sync, refused, room: shared } = room({ ada: EDITOR, grace: SUGGESTER });
    const { grace } = writers;
    grace.select(textAt(grace.state.doc, 'gamma'));
    grace.type('new ');
    sync();
    const at = textAt(grace.state.doc, 'new');
    grace.dispatch(grace.state.tr.addMark(at, at + 3, schema.mark('em')));
    sync();
    grace.dispatch(grace.state.tr.removeMark(at, at + 3, schema.mark('em')));
    grace.dispatch(grace.state.tr.addMark(at, at + 3, schema.mark('strong')));
    sync();
    expect(refused).toEqual([]);
    expect(marksAt(expectPresent(shared()), 'new')).toEqual(['insertion:grace', 'strong']);
  });
});

const list = (type: string, id: string, ...content: StoredNode[]): StoredNode => ({
  type,
  attrs: { id },
  content,
});

const item = (id: string, ...content: StoredNode[]): StoredNode => ({
  type: 'list_item',
  attrs: { id },
  content,
});

describe('DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 an editor deleting across another writer’s suggestion', () => {
  it('admits a deletion from a paragraph into text another writer suggested deleting', () => {
    const { writers, sync, refused, room: shared } = room({ ada: EDITOR, grace: SUGGESTER });
    const { ada, grace } = writers;
    const gamma = textAt(grace.state.doc, 'gamma');
    grace.select(gamma, gamma + 'gamma delta'.length);
    grace.key('Backspace');
    sync();
    // From inside "three" to inside the struck "gamma": what is left of it moves to the first
    // paragraph, still struck, and no letter of "ee four" the room held is kept under it.
    ada.select(textAt(ada.state.doc, 'three') + 3, textAt(ada.state.doc, 'gamma') + 2);
    ada.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(textOf(shared())).toBe(textOf(ada.state.doc));
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', deleted: 'mma delta' },
    ]);
  });

  it('admits a deletion across a line break from one of a writer’s suggestions into another', () => {
    const opened = guardedWriters(
      [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'alpha beta' },
            { type: 'hard_break' },
            { type: 'text', text: 'gamma' },
          ],
        },
        plain('a0000002', 'delta epsilon'),
      ],
      { ada: EDITOR, grace: SUGGESTER },
    );
    opened.sync();
    const { writers, sync, refused, room: shared } = opened;
    const { ada, grace } = writers;
    grace.select(textAt(grace.state.doc, 'beta'));
    grace.type('GRACE ');
    grace.select(textAt(grace.state.doc, 'epsilon'));
    grace.type('MORE ');
    sync();
    // The "E" left of "GRACE" is not kept as the "E" of "MORE", which the deletion carries over.
    ada.select(textAt(ada.state.doc, 'GRACE') + 4, textAt(ada.state.doc, 'MORE') + 2);
    ada.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(textOf(shared())).toBe('alpha GRACRE epsilon');
  });

  it('admits a deletion that takes a list item with another writer’s suggestion into another list', () => {
    const opened = guardedWriters(
      [
        list(
          'bullet_list',
          'b0000001',
          item('b0000002', plain('b0000003', 'Prepare the beds')),
          item(
            'b0000004',
            plain('b0000005', 'Plant in order'),
            list('ordered_list', 'b0000006', item('b0000007', plain('b0000008', 'Lettuce'))),
          ),
        ),
        list(
          'ordered_list',
          'b0000009',
          item('b000000a', plain('b000000b', 'A list starting at seven')),
          item('b000000c', plain('b000000d', 'Eight')),
        ),
      ],
      { ada: EDITOR, grace: SUGGESTER },
    );
    opened.sync();
    const { writers, sync, refused, room: shared } = opened;
    const { ada, grace } = writers;
    const eight = textAt(grace.state.doc, 'Eight');
    grace.select(eight, eight + 'Eight'.length);
    grace.type('Nine');
    sync();
    // "Eight" now follows "Prepare  seven" in the first list: its paragraph is written there anew,
    // and no letter of "Plant in order" the room held is kept as its struck text.
    ada.select(textAt(ada.state.doc, 'the beds'), textAt(ada.state.doc, ' seven'));
    ada.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(textOf(shared())).toBe(textOf(ada.state.doc));
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', inserted: 'Nine', deleted: 'Eight' },
    ]);
  });
});

describe('DOCE-COLLAB-7.2 text typed right after another writer’s suggestion', () => {
  it('admits it from an editor, and the suggestion keeps its own text', () => {
    const {
      writers,
      sync,
      refused,
      room: shared,
    } = room({
      ada: EDITOR,
      max: EDITS_ONLY,
      grace: SUGGESTER,
    });
    const { grace, ada, max } = writers;
    grace.select(textAt(grace.state.doc, 'beta'));
    grace.type('GRACE ');
    sync();
    for (const writer of [ada, max]) {
      writer.select(textAt(writer.state.doc, 'beta'));
      writer.type('N');
      sync();
    }
    expect(refused).toEqual([]);
    const [suggestion] = listSuggestions(expectPresent(shared()));
    expect(suggestion).toMatchObject({ author: 'grace', inserted: 'GRACE ' });
    expect(textOf(shared())).toContain('alpha GRACE NNbeta');
  });

  it('DOCE-COLLAB-6.10 admits text another suggester types in a paragraph a writer suggested', () => {
    const { writers, sync, refused, room: shared } = room({ grace: SUGGESTER, lin: SUGGESTER });
    const { grace, lin } = writers;
    grace.select(textAt(grace.state.doc, 'delta') + 5);
    grace.key('Enter');
    sync();
    const end = lin.state.doc.resolve(textAt(lin.state.doc, 'delta') + 5).after();
    lin.select(end + 1);
    lin.type('LIN');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared())).map(({ author }) => author)).toEqual([
      'grace',
      'lin',
    ]);
    expect(textOf(shared())).toContain('deltaLIN');
  });
});

const ins = (id: string, author: string) => ({ type: 'insertion', attrs: { id, author } });

const withGraceInsertion = () => {
  const opened = room({ ada: EDITOR, max: EDITS_ONLY, grace: SUGGESTER });
  const { grace } = opened.writers;
  grace.select(textAt(grace.state.doc, 'beta'));
  grace.type('GRACE ');
  opened.sync();
  return opened;
};

const split = (id: string, kind: string, author?: string) => {
  const suggestion = { suggestionKind: kind, suggestionId: 'c9b81e74' };
  return author ? { id, author, ...suggestion } : { id, ...suggestion };
};

describe('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.15 another writer’s pending suggestion', () => {
  it('admits an editor who may decide typing inside it, which stays the suggester’s', () => {
    const { writers, sync, refused, room: shared } = withGraceInsertion();
    const { ada } = writers;
    ada.select(textAt(ada.state.doc, 'GRACE') + 2);
    ada.type('N');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', inserted: 'GRNACE ' },
    ]);
  });

  it('admits an editor who may decide deleting part of it, or bolding across it', () => {
    const { writers, sync, refused, room: shared } = withGraceInsertion();
    const { ada } = writers;
    const at = textAt(ada.state.doc, 'RAC');
    ada.select(at, at + 3);
    ada.key('Backspace');
    sync();
    ada.dispatch(ada.state.tr.addMark(0, ada.state.doc.content.size, schema.mark('em')));
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', inserted: 'GE ' },
    ]);
  });

  it('admits Enter inside it, the text and the break staying the suggester’s', () => {
    const { writers, sync, refused, room: shared } = withGraceInsertion();
    const { ada, grace } = writers;
    grace.select(textAt(grace.state.doc, ' delta'));
    grace.key('Enter');
    sync();
    ada.select(textAt(ada.state.doc, 'gamma'));
    ada.key('Enter');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared())).map((each) => each.author)).toEqual([
      'grace',
      'grace',
    ]);
  });

  it('admits an editor joining the copies of it a pending split made, then typing', () => {
    const del = { type: 'deletion', attrs: { id: 'c9b81e74', author: 'lin' } };
    const grace = ins('39e285f9', 'grace');
    const lin = ins('c9b81e74', 'lin');
    // Lin's pending split of the second paragraph inside Grace's "GRACE ", struck and copied.
    const opened = guardedWriters(
      [
        withBold('a0000001'),
        {
          type: 'paragraph',
          attrs: split('a0000002', 'deletion'),
          content: [
            { type: 'text', text: 'alpha ', marks: [del] },
            { type: 'text', text: 'GRACE ', marks: [grace, del] },
            { type: 'text', text: 'beta gamma delta', marks: [del] },
          ],
        },
        {
          type: 'paragraph',
          attrs: split('a0000003', 'insertion', 'lin'),
          content: [
            { type: 'text', text: 'alpha ', marks: [lin] },
            { type: 'text', text: 'GRA', marks: [grace, lin] },
          ],
        },
        {
          type: 'paragraph',
          attrs: split('a0000004', 'insertion', 'lin'),
          content: [
            { type: 'text', text: 'CE ', marks: [grace, lin] },
            { type: 'text', text: 'beta gamma delta', marks: [lin] },
          ],
        },
      ],
      { ada: EDITOR },
    );
    opened.sync();
    const { writers, sync, refused, room: shared } = opened;
    const { ada } = writers;
    // The start of the second copy: joining the copies moves its text into the first.
    ada.select(textAt(ada.state.doc, 'CE ', 1));
    ada.key('Backspace');
    sync();
    ada.type('N');
    sync();
    expect(refused).toEqual([]);
    expect(textOf(shared())).toContain('GRANCE');
  });

  it('refuses it in the editor of a writer who may not decide, sending nothing', () => {
    const { writers, sync, refused, room: shared } = withGraceInsertion();
    const { max } = writers;
    const before = max.state.doc;
    max.select(textAt(max.state.doc, 'GRACE') + 2);
    max.type('N');
    expect(max.refusal()).toBe('othersSuggestion');
    const at = textAt(max.state.doc, 'RAC');
    max.select(at, at + 3);
    max.key('Backspace');
    max.dispatch(max.state.tr.addMark(0, max.state.doc.content.size, schema.mark('em')));
    expect(max.refusal()).toBe('othersSuggestion');
    sync();
    expect(max.state.doc.eq(before)).toBe(true);
    expect(refused).toEqual([]);
    expect(expectPresent(shared()).eq(before)).toBe(true);
    // Beside the suggestion, the same writer edits as before.
    max.select(textAt(max.state.doc, 'gamma'));
    max.type('Z');
    sync();
    expect(max.refusal()).toBeNull();
    expect(textOf(shared())).toContain('Zgamma');
  });

  it('admits an editor who may decide typing in text another writer suggested formatting', () => {
    const {
      writers,
      sync,
      refused,
      room: shared,
    } = room({
      ada: EDITOR,
      max: EDITS_ONLY,
      grace: SUGGESTER,
    });
    const { ada, grace, max } = writers;
    const at = textAt(grace.state.doc, 'beta');
    grace.dispatch(grace.state.tr.addMark(at, at + 4, schema.mark('strong')));
    sync();
    ada.select(textAt(ada.state.doc, 'beta') + 2);
    ada.type('N');
    sync();
    max.select(textAt(max.state.doc, 'beN') + 3);
    max.type('Q');
    expect(max.refusal()).toBe('othersSuggestion');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', formatted: true },
    ]);
    expect(marksAt(expectPresent(shared()), 'N')).toContain('format_change:grace');
  });

  it('admits an editor suggesting Enter in a paragraph another writer suggested formatting', () => {
    const { writers, sync, refused } = room({
      lin: { ...EDITOR, suggesting: true },
      grace: SUGGESTER,
    });
    const { grace, lin } = writers;
    const at = textAt(grace.state.doc, 'three');
    grace.dispatch(grace.state.tr.addMark(at, at + 5, schema.mark('em')));
    sync();
    lin.select(textAt(lin.state.doc, 'four'));
    lin.key('Enter');
    sync();
    expect(refused).toEqual([]);
    expect(lin.state.doc.eq(grace.state.doc)).toBe(true);
  });
});
const long = (word: string) => `${word} ${'and so on '.repeat(40)}end.`;

describe('DOCE-COLLAB-7.2 a suggested join that takes in long paragraphs', () => {
  it('admits joining the next paragraph into the writer’s own pending join', () => {
    const opened = guardedWriters(
      [
        plain('b0000001', long('First')),
        plain('b0000002', long('Second')),
        plain('b0000003', long('Third')),
      ],
      { ada: EDITOR, grace: SUGGESTER },
    );
    opened.sync();
    const { grace } = opened.writers;
    grace.select(textAt(grace.state.doc, 'Second'));
    grace.key('Backspace');
    opened.sync();
    grace.select(textAt(grace.state.doc, 'Third'));
    grace.key('Backspace');
    opened.sync();
    expect(opened.refused).toEqual([]);
    expect(listSuggestions(expectPresent(opened.room()))).toMatchObject([
      { author: 'grace', inserted: '', deleted: '', breaks: ['delete', 'delete'] },
    ]);
  });
});

describe('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 a suggestion over a long paragraph', () => {
  const long = `${'and so on '.repeat(70)}end.`;

  it('admits typing over all of a long paragraph, and striking all of it', () => {
    const {
      writers,
      sync,
      refused,
      room: shared,
    } = guardedWriters([plain('c0000001', long), plain('c0000002', long)], {
      ada: EDITOR,
      grace: SUGGESTER,
    });
    sync();
    const { grace } = writers;
    const first = textAt(grace.state.doc, 'and so on');
    grace.select(first, first + long.length);
    grace.type('Short.');
    sync();
    const second = textAt(grace.state.doc, 'and so on', 1);
    grace.select(second, second + long.length);
    grace.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared())).map((each) => each.deleted)).toEqual([
      long,
      long,
    ]);
  });

  it('admits striking from one long paragraph into another, over the writer’s own text there', () => {
    const {
      writers,
      sync,
      refused,
      room: shared,
    } = guardedWriters(
      [plain('c0000001', long), plain('c0000002', long), plain('c0000003', long)],
      { ada: EDITOR, grace: SUGGESTER },
    );
    sync();
    const { grace } = writers;
    // Her own "a " at the start of the last paragraph, before its "and": the guard must read the
    // "a" she typed as going, not as the "a" of "and" kept.
    const last = textAt(grace.state.doc, 'and so on', 2);
    grace.select(last);
    grace.type('a ');
    sync();
    grace.select(textAt(grace.state.doc, 'and so on') + 352, last + 6);
    grace.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', inserted: '', breaks: ['delete', 'delete'] },
    ]);
  });
});

describe('DOCE-COLLAB-7.4 DOCE-SUGGESTIONS-2.11 typing in one’s own suggestion while it is rejected', () => {
  it('answers the suggester with a conflict, not a cut-off, and the room keeps none of it', () => {
    const {
      writers,
      sync,
      refused,
      conflicted,
      room: shared,
    } = room({
      ada: EDITOR,
      grace: SUGGESTER,
    });
    const { ada, grace } = writers;
    grace.select(textAt(grace.state.doc, 'gamma'));
    grace.type('promptly ');
    sync();
    const [suggestion] = listSuggestions(ada.state.doc);
    expect(suggestion).toMatchObject({ author: 'grace', inserted: 'promptly ' });
    grace.select(textAt(grace.state.doc, 'ly '));
    grace.type('LY ');
    ada.run(rejectSuggestion(String(suggestion?.id)));
    sync();
    expect(refused).toEqual([]);
    expect(conflicted).toEqual(['grace']);
    expect(textOf(shared())).toContain('alpha beta gamma delta');
    expect(textOf(shared())).not.toContain('LY');
  });
});

describe('DOCE-COLLAB-7.4 DOCE-SUGGESTIONS-2.11 typing in one’s own suggestion while it is accepted', () => {
  // Grace types inside or at the end of her pending "promptly " while ada accepts it; ada's
  // acceptance reaches the room first, so grace's text arrives as plain text, which she may not
  // write: an honest change that no longer merges.
  it.each([
    ['inside it', 'mpt', 'MID'],
    ['at its end', 'ly ', 'LY '],
  ])('answers the suggester typing %s with a conflict, not a cut-off', (_where, at, typed) => {
    const {
      writers,
      sync,
      refused,
      conflicted,
      room: shared,
    } = room({
      ada: EDITOR,
      grace: SUGGESTER,
    });
    const { ada, grace } = writers;
    grace.select(textAt(grace.state.doc, 'gamma'));
    grace.type('promptly ');
    sync();
    const [suggestion] = listSuggestions(ada.state.doc);
    grace.select(textAt(grace.state.doc, at));
    grace.type(typed);
    ada.run(acceptSuggestion(String(suggestion?.id)));
    sync();
    expect(refused).toEqual([]);
    expect(conflicted).toEqual(['grace']);
    expect(textOf(shared())).toContain('alpha beta promptly gamma delta');
    expect(listSuggestions(expectPresent(shared()))).toEqual([]);
  });
});

// Lin suggests bold on a word; grace, who may only suggest, presses Enter right after it. A
// format change's end sticks to what follows it, which the Enter moves into a block of its own.
const enterAfter = (word: string) => {
  const opened = room({ lin: SUGGESTER, grace: SUGGESTER });
  const { lin, grace } = opened.writers;
  const from = textAt(lin.state.doc, word);
  lin.select(from, from + word.length);
  lin.run(toggleMark(expectPresent(schema.marks.strong)));
  opened.sync();
  grace.select(textAt(grace.state.doc, word) + word.length);
  grace.key('Enter');
  opened.sync();
  return opened;
};

describe('DOCE-COLLAB-7.2 Enter right after another writer’s pending format change', () => {
  it('admits the Enter where text follows the format change in its block', () => {
    const { refused, conflicted, room: shared } = enterAfter('beta');
    expect(refused).toEqual([]);
    expect(conflicted).toEqual([]);
    expect(marksAt(expectPresent(shared()), 'beta')).toEqual(['format_change:lin', 'strong']);
  });

  it('admits deleting the formatted word after an Enter at the end of the last block and typing there', () => {
    const { writers, sync, refused, conflicted, room: shared } = enterAfter('delta');
    const { grace } = writers;
    grace.type('more');
    sync();
    const at = textAt(grace.state.doc, 'delta');
    grace.select(at, at + 'delta'.length);
    grace.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(conflicted).toEqual([]);
    expect(marksAt(expectPresent(shared()), 'delta')).toEqual([
      'deletion:grace',
      'format_change:lin',
      'strong',
    ]);
    expect(textOf(shared())).toContain('more');
  });

  it('admits deleting the formatted word after an Enter at the end of the last block', () => {
    const { writers, sync, refused, conflicted, room: shared } = enterAfter('delta');
    const { grace } = writers;
    const at = textAt(grace.state.doc, 'delta');
    grace.select(at, at + 'delta'.length);
    grace.key('Backspace');
    sync();
    expect(refused).toEqual([]);
    expect(conflicted).toEqual([]);
    expect(marksAt(expectPresent(shared()), 'delta')).toEqual([
      'deletion:grace',
      'format_change:lin',
      'strong',
    ]);
  });
});

// Grace takes back "promptly", which she suggested, while lin suggests deleting it or ada accepts
// it; the other change reaches the room first, so grace's withdrawal would take lin's suggestion
// away, or delete accepted text, which she may not do: an honest change that no longer merges.
const withdrawn = (
  other: 'lin' | 'ada',
  meanwhile: (writers: Record<'lin' | 'ada', GuardedWriter>) => void,
) => {
  const opened = room({
    [other]: other === 'lin' ? SUGGESTER : EDITOR,
    grace: SUGGESTER,
  } as Record<'lin' | 'ada' | 'grace', WriterRights>);
  const { grace } = opened.writers;
  grace.select(textAt(grace.state.doc, 'gamma'));
  grace.type('promptly ');
  opened.sync();
  meanwhile(opened.writers);
  const at = textAt(grace.state.doc, 'promptly');
  grace.select(at, at + 'promptly'.length);
  grace.key('Backspace');
  opened.sync();
  return opened;
};

describe('DOCE-COLLAB-7.4 withdrawing one’s own text while another writer’s change reaches it first', () => {
  it('answers the suggester with a conflict when another suggests deleting it meanwhile', () => {
    const {
      refused,
      conflicted,
      room: shared,
    } = withdrawn('lin', ({ lin }) => {
      const at = textAt(lin.state.doc, 'promptly');
      lin.select(at, at + 'promptly'.length);
      lin.key('Backspace');
    });
    expect(refused).toEqual([]);
    expect(conflicted).toEqual(['grace']);
    const kept = expectPresent(shared());
    expect(textOf(kept)).toContain('alpha beta promptly gamma delta');
    expect(marksAt(kept, 'promptly')).toEqual(['deletion:lin', 'insertion:grace']);
  });

  it('answers the suggester with a conflict when an editor accepts it meanwhile', () => {
    const {
      refused,
      conflicted,
      room: shared,
    } = withdrawn('ada', ({ ada }) => {
      const [suggestion] = listSuggestions(ada.state.doc);
      ada.run(acceptSuggestion(String(suggestion?.id)));
    });
    expect(refused).toEqual([]);
    expect(conflicted).toEqual(['grace']);
    expect(textOf(shared())).toContain('alpha beta promptly gamma delta');
    expect(listSuggestions(expectPresent(shared()))).toEqual([]);
  });
});

// Ada sends the paragraph as it was before her deletion, Grace's whole deletion with it.
const paragraph = (doc: Node) => {
  const $alpha = doc.resolve(textAt(doc, 'alpha'));
  return { from: $alpha.start(), to: $alpha.end() };
};

// An editor deletes "gamma", which Grace suggests deleting, directly, a decision; ada writes text
// back under the deletion, as undoing that does.
const restoredUnder = (text: string) => {
  const opened = room({ ada: EDITOR, grace: SUGGESTER });
  const { ada, grace } = opened.writers;
  const beta = textAt(grace.state.doc, 'beta');
  grace.select(beta, beta + 'beta gamma'.length);
  grace.key('Backspace');
  opened.sync();
  const gamma = textAt(ada.state.doc, 'gamma');
  const struck = ada.state.doc.nodeAt(gamma)?.marks ?? [];
  ada.raw(ada.state.tr.delete(gamma, gamma + 'gamma'.length));
  opened.sync();
  ada.raw(ada.state.tr.insert(gamma, schema.text(text, struck)));
  opened.sync();
  return opened;
};

// Grace suggests deleting "beta gamma" while ada types "NEW " inside it; neither has the other's
// change. The shared text carries a format to all it holds between the format's ends, so ada's
// text would take Grace's deletion.
const typedInside = <Name extends 'ada' | 'grace'>(first: Name) => {
  const rights =
    first === 'ada' ? { ada: EDITOR, grace: SUGGESTER } : { grace: SUGGESTER, ada: EDITOR };
  const opened = room(rights as Record<'ada' | 'grace', WriterRights>);
  const { ada, grace } = opened.writers;
  const beta = textAt(grace.state.doc, 'beta');
  grace.select(beta, beta + 'beta gamma'.length);
  grace.key('Backspace');
  ada.select(textAt(ada.state.doc, 'gamma'));
  ada.type('NEW ');
  opened.sync();
  return opened;
};

describe('DOCE-COLLAB-4.15 DOCE-COLLAB-7.4 typing inside a deletion suggested at the same moment', () => {
  it('keeps the text outside the deletion when the editor’s change reaches the room first', () => {
    const { writers, refused, conflicted, room: shared } = typedInside('ada');
    expect(refused).toEqual([]);
    expect(conflicted).toEqual([]);
    expect(textOf(shared())).toContain('alpha beta NEW gamma delta');
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', deleted: 'beta gamma' },
    ]);
    expect(writers.ada.state.doc.eq(expectPresent(shared()))).toBe(true);
    expect(writers.grace.state.doc.eq(expectPresent(shared()))).toBe(true);
  });

  // Her own admitted change took that part of Grace's suggestion away, so bringing it back as it
  // was is a restoration (DOCE-COLLAB-7.7). The restored text takes the deletion from Grace's
  // markers, so Grace's editor takes the deletion off it as off text typed inside it.
  it('admits an editor bringing back text she deleted from under the deletion, as it was', () => {
    const opened = restoredUnder('gamma');
    expect(opened.refused).toEqual([]);
    expect(opened.conflicted).toEqual([]);
    expect(textOf(opened.room())).toContain('alpha beta gamma delta');
    expect(listSuggestions(expectPresent(opened.room()))).toMatchObject([
      { author: 'grace', deleted: 'beta ' },
    ]);
    expect(opened.writers.ada.state.doc.eq(expectPresent(opened.room()))).toBe(true);
  });

  // Grace changes her suggestion after ada took part of it: the form ada's change took is no longer
  // hers to bring back, which would put back in Grace's name a deletion Grace withdrew.
  it('refuses bringing back the form an editor took once its writer has changed it', () => {
    const opened = room({ ada: EDITOR, grace: SUGGESTER });
    const { ada, grace } = opened.writers;
    const beta = textAt(grace.state.doc, 'beta');
    grace.select(beta, beta + 'beta gamma delta'.length);
    grace.key('Backspace');
    opened.sync();
    const taken = ada.state.doc;
    const gamma = textAt(ada.state.doc, 'gamma');
    ada.raw(ada.state.tr.delete(gamma, gamma + 'gamma'.length));
    opened.sync();
    const delta = textAt(grace.state.doc, 'delta');
    grace.raw(grace.state.tr.removeMark(delta, delta + 'delta'.length, schema.marks.deletion));
    opened.sync();
    expect(listSuggestions(expectPresent(opened.room()))).toMatchObject([
      { author: 'grace', deleted: 'beta  ' },
    ]);
    const was = paragraph(taken);
    const now = paragraph(ada.state.doc);
    ada.raw(ada.state.tr.replace(now.from, now.to, taken.slice(was.from, was.to)));
    opened.sync();
    expect(opened.refused.concat(opened.conflicted)).toEqual(['ada']);
    expect(listSuggestions(expectPresent(opened.room()))).toMatchObject([
      { author: 'grace', deleted: 'beta  ' },
    ]);
  });

  // Other text written under the deletion is no restoration: the room answers it as typing it
  // cannot tell from text typed unseen, a conflict, not a cut-off, after which the editor's reload
  // writes the text again as typed.
  it('answers an editor writing other text under the deletion with a conflict', () => {
    const opened = restoredUnder('GAMMA');
    expect(opened.refused).toEqual([]);
    expect(opened.conflicted).toEqual(['ada']);
    expect(listSuggestions(expectPresent(opened.room()))).toMatchObject([
      { author: 'grace', deleted: 'beta ' },
    ]);
  });

  // Typing over a selection that reaches into the deletion, as a redo of typing over that text does
  // once Grace has struck it, writes the typed text under her deletion too.
  it('answers an editor typing over struck text with a conflict, not a cut-off', () => {
    const opened = room({ ada: EDITOR, grace: SUGGESTER });
    const { ada, grace } = opened.writers;
    const beta = textAt(grace.state.doc, 'beta');
    grace.select(beta, beta + 'beta gamma'.length);
    grace.key('Backspace');
    opened.sync();
    const alpha = textAt(ada.state.doc, 'alpha');
    const struck = ada.state.doc.nodeAt(textAt(ada.state.doc, 'beta'))?.marks ?? [];
    const end = textAt(ada.state.doc, 'beta') + 'beta'.length;
    ada.raw(ada.state.tr.replaceWith(alpha, end, schema.text('NEWER WORDS', struck)));
    opened.sync();
    expect(opened.refused).toEqual([]);
    expect(opened.conflicted).toEqual(['ada']);
    expect(textOf(opened.room())).toContain('alpha beta gamma delta');
  });

  it('answers the editor with a conflict, not a cut-off, when the deletion reaches the room first', () => {
    const { refused, conflicted, room: shared } = typedInside('grace');
    expect(refused).toEqual([]);
    expect(conflicted).toEqual(['ada']);
    expect(listSuggestions(expectPresent(shared()))).toMatchObject([
      { author: 'grace', deleted: 'beta gamma' },
    ]);
  });
});

describe('DOCE-COLLAB-4.15 an editor joining paragraphs a pending deletion crosses', () => {
  // Grace suggests deleting "three" to "gamma", across both paragraphs; ada, who may edit and
  // decide, then joins the paragraphs: the text under the deletion it already had, which her editor
  // shall not take for text typed inside it.
  it.each(['Delete at the end of the first', 'Backspace at the start of the second'])(
    'keeps the moved text under the deletion when ada presses %s',
    (how) => {
      const opened = room({ ada: EDITOR, grace: SUGGESTER });
      const { ada, grace } = opened.writers;
      const three = textAt(grace.state.doc, 'three');
      grace.select(three, textAt(grace.state.doc, 'gamma') + 'gamma'.length);
      grace.key('Backspace');
      opened.sync();
      if (how.startsWith('Delete')) {
        ada.select(textAt(ada.state.doc, 'four') + 'four'.length);
        ada.key('Delete');
      } else {
        ada.select(textAt(ada.state.doc, 'alpha'));
        ada.key('Backspace');
      }
      opened.sync();
      const shared = expectPresent(opened.room());
      expect(opened.refused).toEqual([]);
      expect(opened.conflicted).toEqual([]);
      expect(shared.childCount).toBe(1);
      for (const word of ['three', 'alpha', 'gamma'])
        expect(marksAt(shared, word)).toContain('deletion:grace');
      expect(marksAt(shared, 'delta')).not.toContain('deletion:grace');
      expect(ada.state.doc.eq(shared)).toBe(true);
      expect(grace.state.doc.eq(shared)).toBe(true);
    },
  );
});

describe('DOCE-COLLAB-4.15 an editor joining paragraphs a deletion suggested at the same moment crosses', () => {
  // Grace strikes "four" to "beta" across both paragraphs while ada, who has not seen it, joins
  // them, and ada's join reaches the room first: she struck "alpha beta" and keeps it struck, while
  // "gamma delta", which she never struck, is not.
  it('keeps the struck words struck and leaves the rest plain', () => {
    const opened = room({ ada: EDITOR, grace: SUGGESTER });
    const { ada, grace } = opened.writers;
    grace.select(textAt(grace.state.doc, 'four'), textAt(grace.state.doc, 'beta') + 'beta'.length);
    grace.key('Backspace');
    ada.select(textAt(ada.state.doc, 'four') + 'four'.length);
    ada.key('Delete');
    opened.sync();
    const shared = expectPresent(opened.room());
    expect(opened.refused).toEqual([]);
    expect(shared.childCount).toBe(1);
    for (const word of ['four', 'alpha', 'beta'])
      expect(marksAt(shared, word)).toContain('deletion:grace');
    for (const word of ['gamma', 'delta'])
      expect(marksAt(shared, word)).not.toContain('deletion:grace');
    expect(ada.state.doc.eq(shared)).toBe(true);
    expect(grace.state.doc.eq(shared)).toBe(true);
  });
});

const seeded = () => {
  const opened = guardedWriters(
    [
      {
        type: 'paragraph',
        attrs: { id: 'a0000001' },
        content: [{ type: 'text', text: 'alpha beta gamma' }],
      },
    ],
    { ada: EDITOR, grace: SUGGESTER },
  );
  opened.sync();
  return opened;
};

const plainAt = (writer: GuardedWriter, pos: number, text: string) =>
  writer.raw(writer.state.tr.insertText(text, pos));

describe('DOCE-COLLAB-7.4 what stays refused beside text another writer’s change took away', () => {
  it('cuts off plain text a suggester types beside another writer’s deleted text', () => {
    const { writers, sync, refused, conflicted, room } = seeded();
    const { ada, grace } = writers;
    ada.select(textAt(ada.state.doc, 'gamma'));
    ada.type('plain ');
    sync();
    // Ada deletes her own text while grace types plain text inside it.
    const at = textAt(ada.state.doc, 'plain');
    ada.dispatch(ada.state.tr.delete(at, at + 6));
    plainAt(grace, textAt(grace.state.doc, 'plain') + 2, 'X');
    sync();
    expect(refused).toEqual(['grace']);
    expect(conflicted).toEqual([]);
    expect(room()?.textContent).not.toContain('X');
  });

  it('cuts off plain text a suggester types inside her own pending insertion', () => {
    const { writers, sync, refused, conflicted, room } = seeded();
    const { grace } = writers;
    grace.select(textAt(grace.state.doc, 'gamma'));
    grace.type('mine ');
    sync();
    const at = textAt(grace.state.doc, 'mine') + 2;
    grace.raw(grace.state.tr.insert(at, schema.text('X')));
    sync();
    expect(refused).toEqual(['grace']);
    expect(conflicted).toEqual([]);
    expect(room()?.textContent).not.toContain('X');
  });

  it('cuts off a suggester’s change that also takes away text the room holds', () => {
    const { writers, sync, refused, conflicted, room } = seeded();
    const { ada, grace } = writers;
    grace.select(textAt(grace.state.doc, 'gamma'));
    grace.type('mine ');
    sync();
    const [suggestion] = listSuggestions(ada.state.doc);
    ada.run(rejectSuggestion(String(suggestion?.id)));
    // Beside her own text the rejection takes away, and deleting "alpha", which the room holds.
    const alpha = textAt(grace.state.doc, 'alpha');
    grace.raw(
      grace.state.tr.insertText('LY', textAt(grace.state.doc, 'mine') + 2).delete(alpha, alpha + 5),
    );
    sync();
    expect(refused).toEqual(['grace']);
    expect(conflicted).toEqual([]);
    expect(room()?.textContent).toContain('alpha beta gamma');
  });
});

describe('DOCE-COLLAB-6.6 a deletion over two writers’ like insertions side by side', () => {
  it('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 reads each writer’s space as theirs when one strikes both', () => {
    // Lin and Grace each suggest a space between "one" and "two"; Grace deletes both, which
    // withdraws hers and strikes Lin's: read the other way round, it would take Lin's insertion off
    // Lin's space and lay one in Lin's name on Grace's.
    const opened = guardedWriters([plain('a0000001', 'onetwo')], {
      lin: SUGGESTER,
      grace: SUGGESTER,
    });
    const { lin, grace } = opened.writers;
    opened.sync();
    lin.select(textAt(lin.state.doc, 'two'));
    lin.type(' ');
    opened.sync();
    grace.select(textAt(grace.state.doc, 'two') - 1);
    grace.type(' ');
    opened.sync();
    const at = textAt(grace.state.doc, 'two');
    grace.select(at - 2, at);
    grace.key('Backspace');
    opened.sync();
    expect(opened.refused).toEqual([]);
    const shared = opened.room();
    expect(shared?.textContent).toBe('one two');
    expect(
      shared &&
        listSuggestions(shared)
          .map(({ author }) => author)
          .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['grace', 'lin']);
  });
});
