// Writers of every kind typing, pasting, dragging and formatting at another writer's pending
// suggestion in a guarded room: each change is admitted, or refused by the writer's editor with
// its reason, and nobody is cut off (DOCE-SUGGESTIONS-1.19, DOCE-COLLAB-7.10).
import { toggleMark, wrapIn } from 'prosemirror-commands';
import type { MarkType, Node as ProseMirrorNode } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { AllSelection, NodeSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { sweptDocument } from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';
import {
  type GuardedWriter,
  guardedWriters,
  guardedWritersOn,
  textAt,
  type WriterRights,
} from '../../test/guarded-writers.js';
import { inputActions } from '../../test/sweep-inputs.js';
import { clearFormatting, insertPageBreak, selectBody } from '../engine/editing-commands.js';
import { refreshReferences } from '../engine/references.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';
import { toggleHeaderLines } from '../engine/table-headers.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { requireDefined } from '../utils/value-guards.js';

installEditorDom();

// A document's text, all its blocks' run together.
const textOf = (doc: ProseMirrorNode): string => doc.textContent;

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = { ...EDITOR, edit: false, decide: false, suggesting: true };
const NO_DECIDE: WriterRights = { ...EDITOR, decide: false };

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});
const CONTENT = [
  paragraph('a0000001', 'Reports go to the desk every morning.'),
  paragraph('a0000002', 'The second paragraph stays.'),
];

const markOf = (writer: GuardedWriter, name: string): MarkType =>
  requireDefined(writer.state.schema.marks[name], name);

// A room in which Ada, who may decide, suggested "NEW " before "desk" and bold on "Reports", and
// `max` has `rights`.
function pending(rights: WriterRights) {
  const room = guardedWriters(CONTENT, { ada: { ...EDITOR, suggesting: true }, max: rights });
  room.sync();
  const { ada } = room.writers;
  ada.select(textAt(ada.state.doc, 'desk'));
  ada.type('NEW ');
  const reports = textAt(ada.state.doc, 'Reports');
  ada.select(reports, reports + 'Reports'.length);
  ada.run(toggleMark(markOf(ada, 'strong')));
  room.sync();
  return room;
}

// Runs one of what Max types, pastes, cuts or drags.
function input(writer: GuardedWriter, id: string): void {
  const action = inputActions(writer).find((each) => each.id === id);
  requireDefined(action, id).run();
}

// The outcome for Max: his editor's refusal, or `admitted` when the room holds what he holds.
function outcome(room: ReturnType<typeof pending>): string {
  room.sync();
  expect(room.refused).toEqual([]);
  const { max, ada } = room.writers;
  const refusal = max.refusal();
  if (refusal !== null) return refusal;
  expect(room.room()?.eq(max.state.doc)).toBe(true);
  expect(ada.state.doc.eq(max.state.doc)).toBe(true);
  return 'admitted';
}

const endOfBold = (writer: GuardedWriter) => textAt(writer.state.doc, ' go to');

describe('writing at another writer’s change of formatting', () => {
  it('DOCE-SUGGESTIONS-1.19 gives text typed at its end its formatting, in the room as in the editor', () => {
    const room = pending(SUGGESTER);
    const { max } = room.writers;
    max.select(endOfBold(max));
    max.type('Daily');
    expect(outcome(room)).toBe('admitted');
    const bold = listSuggestions(max.state.doc).find((each) => each.formatted);
    expect(bold?.inserted).toBe('');
    expect(textOf(max.state.doc)).toMatch(/ReportsDaily go to/);
  });

  it('DOCE-SUGGESTIONS-1.19 refuses paragraphs pasted at its end, and keeps Enter there', () => {
    for (const id of ['paste two paragraphs', 'paste lines of text', 'paste a code block']) {
      const room = pending(SUGGESTER);
      room.writers.max.select(endOfBold(room.writers.max));
      input(room.writers.max, id);
      expect(outcome(room), id).toBe('othersMove');
    }
    const room = pending(SUGGESTER);
    room.writers.max.select(endOfBold(room.writers.max));
    room.writers.max.key('Enter');
    expect(outcome(room)).toBe('admitted');
  });
});

describe('replacing everything while suggesting beside another writer’s suggestions', () => {
  it('DOCE-SUGGESTIONS-1.19 admits typing, pasting and cutting over the whole body, and typing and pasting over an all-selection', () => {
    const selections = {
      body: (writer: GuardedWriter) => writer.run(selectBody),
      all: (writer: GuardedWriter) =>
        writer.raw(writer.state.tr.setSelection(new AllSelection(writer.state.doc))),
    };
    for (const [name, select] of Object.entries(selections))
      for (const id of ['type x', 'paste two paragraphs', 'cut']) {
        const room = pending(SUGGESTER);
        select(room.writers.max);
        input(room.writers.max, id);
        // Cutting the pages' structure itself is no suggestion (DOCE-SUGGESTIONS-1.5).
        const expected = name === 'all' && id === 'cut' ? 'block' : 'admitted';
        expect(outcome(room), `${name}: ${id}`).toBe(expected);
        // Ada's insertion stays hers and pending, struck as Max suggests.
        const hers = listSuggestions(room.writers.max.state.doc).find((each) =>
          each.inserted.includes('NEW'),
        );
        expect(hers?.author, `${name}: ${id}`).toBe('ada');
      }
  });
});

describe('a writer who may decide, editing directly at another writer’s insertion', () => {
  it('DOCE-SUGGESTIONS-1.19 puts paragraphs pasted inside it after it', () => {
    const room = pending(EDITOR);
    const { max } = room.writers;
    max.select(textAt(max.state.doc, 'EW '));
    input(max, 'paste two paragraphs');
    expect(outcome(room)).toBe('admitted');
    const hers = listSuggestions(max.state.doc).find((each) => each.inserted);
    expect(hers?.inserted).toBe('NEW ');
  });

  it('DOCE-SUGGESTIONS-1.19 refuses dragging part of it, or of a change of formatting, away', () => {
    for (const word of ['EW', 'epo']) {
      const room = pending(EDITOR);
      const { max } = room.writers;
      const at = textAt(max.state.doc, word);
      max.select(at, at + word.length);
      input(max, 'drag to the start');
      expect(outcome(room), word).toBe('othersMove');
    }
  });
});

describe('a writer who may edit but not decide, at another writer’s suggestion', () => {
  it('DOCE-SUGGESTIONS-1.19 refuses wrapping the paragraph holding it in a list or a quote', () => {
    const wraps = {
      list: (writer: GuardedWriter) =>
        wrapInList(requireDefined(writer.state.schema.nodes.bullet_list, 'bullet_list')),
      quote: (writer: GuardedWriter) =>
        wrapIn(requireDefined(writer.state.schema.nodes.blockquote, 'blockquote')),
    };
    for (const [name, wrap] of Object.entries(wraps)) {
      const room = pending(NO_DECIDE);
      const { max } = room.writers;
      max.select(textAt(max.state.doc, 'NEW'));
      max.run(wrap(max));
      expect(outcome(room), name).toBe('othersSuggestion');
    }
  });

  it('DOCE-SUGGESTIONS-1.19 refuses putting a table, a code block or a page break before it in its paragraph, and admits one after it', () => {
    const actions = {
      table: (writer: GuardedWriter) => input(writer, 'paste a table'),
      code: (writer: GuardedWriter) => input(writer, 'paste a code block'),
      'page break': (writer: GuardedWriter) => writer.run(insertPageBreak),
    } satisfies Record<string, (writer: GuardedWriter) => void>;
    for (const [name, act] of Object.entries(actions))
      for (const [where, expected] of [
        ['go to', 'othersSuggestion'],
        ['every', 'admitted'],
      ] as const) {
        const room = pending(NO_DECIDE);
        const { max } = room.writers;
        max.select(textAt(max.state.doc, where));
        act(max);
        expect(outcome(room), `${name} at ${where}`).toBe(expected);
      }
  });

  it('DOCE-SUGGESTIONS-1.19 admits typing and Enter in their own paragraph beside it', () => {
    const room = pending(NO_DECIDE);
    const { max } = room.writers;
    max.select(textAt(max.state.doc, 'stays'));
    max.type('still ');
    max.key('Enter');
    expect(outcome(room)).toBe('admitted');
  });
});

const cell = (type: string, id: string, text: string) => ({
  type,
  attrs: { id },
  content: [paragraph(`${id}p`, text)],
});
const TABLE = {
  type: 'table',
  attrs: { id: 'b0000001' },
  content: [
    { type: 'caption', attrs: { id: 'b0000002' }, content: [{ type: 'text', text: 'Hours' }] },
    {
      type: 'tableRow',
      attrs: { id: 'b0000003' },
      content: [cell('tableCell', 'b0000004', 'Morning'), cell('tableCell', 'b0000005', 'Late')],
    },
  ],
};
const HEADING = {
  type: 'heading',
  attrs: { id: 'a0000003', level: 2 },
  content: [{ type: 'text', text: 'Opening hours' }],
};

// A room holding a heading and a table in which Ada suggested "early " before "Morning" and bold
// on "Late", and `max` has `rights`.
function pendingInTable(rights: WriterRights) {
  const room = guardedWriters([HEADING, TABLE], {
    ada: { ...EDITOR, suggesting: true },
    max: rights,
  });
  room.sync();
  const { ada } = room.writers;
  ada.select(textAt(ada.state.doc, 'Morning'));
  ada.type('early ');
  const late = textAt(ada.state.doc, 'Late');
  ada.select(late, late + 'Late'.length);
  ada.run(toggleMark(markOf(ada, 'strong')));
  room.sync();
  return room;
}

describe('the guard’s readings of changes beside another writer’s suggestions', () => {
  it('DOCE-COLLAB-7.10 reads cells that become header cells as the same cells', () => {
    const room = pendingInTable(NO_DECIDE);
    const { max } = room.writers;
    max.select(textAt(max.state.doc, 'Late'));
    max.run(toggleHeaderLines('row'));
    expect(outcome(room)).toBe('admitted');
    expect(max.state.doc.toString()).toContain('table_header');
  });

  it('DOCE-COLLAB-7.10 reads a heading Clear formatting makes a paragraph, beside the table it formats, in its place', () => {
    const room = pendingInTable({ ...EDITOR, suggesting: true });
    const { max } = room.writers;
    max.run(selectBody);
    max.run(clearFormatting);
    expect(outcome(room)).toBe('admitted');
  });
});

// Where the footnote mark inside a block of `container` is.
function markIn(writer: GuardedWriter, container: string): number {
  let found = -1;
  writer.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.type.name !== 'footnote_reference') return true;
    const $pos = writer.state.doc.resolve(pos);
    const path = Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.node(depth).type.name);
    if (path.includes(container)) found = pos;
    return false;
  });
  return found;
}

describe('a footnote mark copied and pasted while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.19 suggests the pasted mark and its text in a list item, a cell and a quote', () => {
    for (const container of ['list_item', 'table_cell', 'blockquote']) {
      const room = guardedWritersOn(sweptDocument('footnotes-in-structures'), {
        max: SUGGESTER,
        ada: EDITOR,
      });
      room.sync();
      const { max } = room.writers;
      const pos = markIn(max, container);
      expect(pos, container).toBeGreaterThan(0);
      max.raw(max.state.tr.setSelection(NodeSelection.create(max.state.doc, pos)));
      input(max, 'copy and paste in place');
      room.sync();
      expect(room.refused, container).toEqual([]);
      expect(max.refusal(), container).toBeNull();
      expect(room.room()?.eq(max.state.doc), container).toBe(true);
    }
  });
});

describe('references updated beside another writer’s suggestion', () => {
  it('DOCE-SUGGESTIONS-1.19 leaves a reference part of whose text is suggested deleted as it reads', () => {
    const room = guardedWritersOn(sweptDocument('cross-references'), {
      ada: { ...EDITOR, suggesting: true },
      max: EDITOR,
    });
    room.sync();
    const { ada, max } = room.writers;
    const at = textAt(ada.state.doc, 'the heading');
    ada.select(at - 1, at + 2);
    ada.key('Delete');
    room.sync();
    const before = max.state.doc;
    max.run(refreshReferences(BASE_TEMPLATE));
    room.sync();
    expect(room.refused).toEqual([]);
    expect(room.room()?.eq(max.state.doc)).toBe(true);
    expect(textOf(max.state.doc)).toMatch(/the heading/);
    expect(textOf(before)).toMatch(/the heading/);
  });
});

describe('paragraphs pasted into an equation while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.5 refuses them, as typing there is, since its source takes no suggestion marks', () => {
    const room = guardedWriters(
      [
        { type: 'mathBlock', attrs: { id: 'e0000001', source: '' } },
        paragraph('a0000001', 'After.'),
      ],
      { max: SUGGESTER, ada: EDITOR },
    );
    room.sync();
    const { max } = room.writers;
    let inside = -1;
    max.state.doc.descendants((node, pos) => {
      if (node.type.name === 'math_display') inside = pos + 1;
      return inside < 0;
    });
    max.select(inside);
    input(max, 'paste two paragraphs');
    expect(outcome(room)).toBe('unmarked');
  });
});
