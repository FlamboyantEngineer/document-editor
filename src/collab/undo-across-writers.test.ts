// Each writer's undo in a room where another writer changed the same place since (DOCE-COLLAB-6.11):
// one writer acts at a time and everything is delivered in between, as two people take turns.

import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, UndoManager } from '@y/y';
import type { Node } from 'prosemirror-model';
import { TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import { insertTable } from '../engine/index.js';
import { redoCommand, undoCommand } from '../engine/undo-commands.js';
import type { DocumentFile } from '../model/index.js';
import { CONTENT_TYPE, writeContent } from './delta.js';
import { createRoomUndo } from './undo.js';
import { undoKeptCount } from './undo-kept.js';

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('a0000001', 'one two three four five six'),
        paragraph('a0000002', 'alpha beta gamma delta'),
        paragraph('a0000003', 'omega psi'),
      ],
    },
  ],
};

// A list item and its paragraph, with ids as every way into a room gives them.
const item = (id: string, text: string) => ({
  type: 'list_item',
  attrs: { id: `c${id.slice(1)}` },
  content: [paragraph(id, text)],
});

// A list after a paragraph, then a closing paragraph.
const LIST_FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('b0000001', 'intro text'),
        {
          type: 'bullet_list',
          attrs: { id: 'b0000010' },
          content: [
            {
              type: 'list_item',
              attrs: { id: 'c0000002' },
              content: [
                {
                  type: 'paragraph',
                  attrs: { id: 'b0000002' },
                  content: [
                    { type: 'text', text: 'first item' },
                    {
                      type: 'footnote',
                      attrs: { id: 'note-1' },
                      content: [{ type: 'text', text: 'A note.' }],
                    },
                  ],
                },
              ],
            },
            item('b0000003', 'second item'),
            item('b0000004', 'third item'),
          ],
        },
        paragraph('b0000005', 'closing text'),
      ],
    },
  ],
};

interface Writer extends HeadlessEditor {
  /** Presses a key as the editor's keymap takes it. */
  press(key: string): void;
  /** Types text as the editor's typing rules take it. */
  write(text: string): void;
  /** Puts the caret before `text`, or after it. */
  caret(text: string, after?: boolean): void;
  /** Selects `text`. */
  select(text: string): void;
  undo(): boolean;
  redo(): boolean;
}

function positionOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText) {
      const index = node.text?.indexOf(text) ?? -1;
      if (index >= 0) found = pos + index;
    }
    return true;
  });
  if (found < 0) throw new Error(`No text "${text}".`);
  return found;
}

function writer(start: Node, doc: Doc, name: string): Writer {
  const editing = createDocumentEditing(documentSchema, { history: false, author: () => name });
  const editor = headlessEditor(start, {
    doc,
    isRemoteOrigin: (origin) => origin === 'network',
    // The room's own grouping, so a word typed at once undoes as one.
    plugins: [...editing, createRoomUndo()],
  });
  const dispatch = (tr: Transaction) => editor.dispatch(tr);
  // Backspace at a block's start asks the view whether the caret is at the block's edge.
  Object.assign(editor.view, {
    endOfTextblock: (direction: string) =>
      direction === 'backward'
        ? editor.state.selection.$head.parentOffset === 0
        : editor.state.selection.$head.parentOffset ===
          editor.state.selection.$head.parent.content.size,
  });
  const setSelection = (from: number, to = from) =>
    dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
  return Object.assign(editor, {
    press(key: string) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      const handled = editor.state.plugins.some((plugin) =>
        plugin.props.handleKeyDown?.call(plugin, editor.view, event),
      );
      if (!handled) throw new Error(`${key} did nothing.`);
    },
    write(text: string) {
      for (const letter of text) {
        const { from, to } = editor.state.selection;
        const plain = () => editor.state.tr.insertText(letter, from, to);
        const ruled = editor.state.plugins.some((plugin) =>
          plugin.props.handleTextInput?.call(plugin, editor.view, from, to, letter, plain),
        );
        if (!ruled) dispatch(plain());
      }
    },
    caret(text: string, after = false) {
      setSelection(positionOf(editor.state.doc, text) + (after ? text.length : 0));
    },
    select(text: string) {
      const from = positionOf(editor.state.doc, text);
      setSelection(from, from + text.length);
    },
    undo: () => undoCommand(editor.state, dispatch, editor.view),
    redo: () => redoCommand(editor.state, dispatch, editor.view),
  });
}

const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

/** Ada and Grace in one room, their changes delivered on `sync`. */
async function room(file = FILE) {
  const start = readFixture(file);
  const seed = new Doc();
  writeContent(seed.get(CONTENT_TYPE), start);
  const relay = createRelayRoom(seed);
  const ada = writer(start, relay.join(1), 'ada');
  const grace = writer(start, relay.join(2), 'grace');
  const sync = async () => {
    for (let round = 0; round < 4; round += 1) {
      relay.deliver(() => Number.POSITIVE_INFINITY);
      await settle();
    }
    expect(ada.state.doc.eq(grace.state.doc)).toBe(true);
    expect(sharedDocument(relay.room)?.eq(ada.state.doc)).toBe(true);
  };
  await sync();
  return { ada, grace, sync };
}

// The document's blocks as "type: text", one per text block.
function blocks(editor: HeadlessEditor): string[] {
  const found: string[] = [];
  editor.state.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    found.push(`${node.type.name}: ${node.textContent}`);
    return false;
  });
  return found;
}

function footnotes(editor: HeadlessEditor): number {
  let found = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'footnote_reference') found += 1;
  });
  return found;
}

const count = (editor: HeadlessEditor, text: string) =>
  editor.state.doc.textContent.split(text).length - 1;

// Grace selects from the start of one text to the end of another and presses Backspace.
function deleteAcross(grace: Writer, from: string, to: string) {
  const start = positionOf(grace.state.doc, from);
  const end = positionOf(grace.state.doc, to) + to.length;
  grace.dispatch(grace.state.tr.setSelection(TextSelection.create(grace.state.doc, start, end)));
  grace.press('Backspace');
}

describe('undo after another writer changed the same place', () => {
  it('DOCE-COLLAB-6.11 takes back typing in a paragraph another writer split since (U1)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('five');
    ada.write('NEW ');
    await sync();
    grace.caret('three');
    grace.press('Enter');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada).slice(0, 2)).toEqual([
      'paragraph: one two ',
      'paragraph: three four five six',
    ]);
  });

  it('DOCE-COLLAB-4.3 takes a peer update delivered during an undo replayed as steps', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('five');
    ada.write('NEW ');
    await sync();
    grace.caret('three');
    grace.press('Enter');
    await sync();
    grace.caret('six');
    grace.write('GRACE ');
    const incoming = encodeStateAsUpdate(grace.doc, encodeStateVector(ada.doc));
    ada.doc.on('update', (_update, origin) => {
      if (origin instanceof UndoManager) applyUpdate(ada.doc, incoming, 'network');
    });

    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada).slice(0, 2)).toEqual([
      'paragraph: one two ',
      'paragraph: three four five GRACE six',
    ]);
  });

  it('DOCE-COLLAB-6.11 takes back typing in a paragraph another writer made a heading since (U2)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('five');
    ada.write('NEW ');
    await sync();
    grace.caret('one');
    grace.write('# ');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada)[0]).toBe('heading: one two three four five six');
  });

  it('DOCE-COLLAB-6.11 brings a deleted word back where its paragraph now is (U3)', async () => {
    const { ada, grace, sync } = await room();
    ada.select('five ');
    ada.press('Backspace');
    await sync();
    grace.caret('three');
    grace.press('Enter');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada).slice(0, 2)).toEqual([
      'paragraph: one two ',
      'paragraph: three four five six',
    ]);
  });

  it('DOCE-COLLAB-6.11 joins the paragraphs back and keeps what another writer typed in the new one (U4)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('four');
    ada.press('Enter');
    await sync();
    grace.caret('six');
    grace.write('GRACE ');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada)[0]).toBe('paragraph: one two three four five GRACE six');
  });

  it('DOCE-COLLAB-6.11 keeps an inserted table that another writer has written in since (U5)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('omega');
    expect(insertTable({ rows: 2, columns: 2 })(ada.state, ada.dispatch, ada.view)).toBe(true);
    await sync();
    let cell = -1;
    grace.state.doc.descendants((node, pos) => {
      if (cell < 0 && node.type.name === 'table_cell') cell = pos + 2;
    });
    grace.dispatch(grace.state.tr.insertText('GRACE', cell));
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(count(ada, 'GRACE')).toBe(1);
    expect(blocks(ada)).toContain('paragraph: GRACE');
    // The undo used its step and says why it changed nothing.
    expect(undoKeptCount(ada.state)).toBe(1);
    expect(ada.undo()).toBe(false);
  });

  it('DOCE-COLLAB-6.11 splits a joined paragraph again with another writer’s word in place (U6)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('alpha');
    ada.press('Backspace');
    await sync();
    grace.caret('gamma');
    grace.write('GRACE ');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada).slice(0, 2)).toEqual([
      'paragraph: one two three four five six',
      'paragraph: alpha beta GRACE gamma delta',
    ]);
  });

  it('DOCE-COLLAB-6.11 keeps another writer’s word through every undo of a typed paragraph (U7)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('six', true);
    ada.press('Enter');
    ada.write('Fresh words here');
    await sync();
    grace.caret('words');
    grace.write('GRACE ');
    await sync();
    while (ada.undo()) await sync();
    await sync();
    expect(count(ada, 'Fresh')).toBe(0);
    expect(count(ada, 'GRACE')).toBe(1);
    expect(count(ada, 'alpha beta gamma delta')).toBe(1);
  });

  it('DOCE-COLLAB-6.11 takes back the writer’s own paragraph break and keeps another writer’s (U10)', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('three');
    ada.press('Enter');
    await sync();
    grace.caret('five');
    grace.press('Enter');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(blocks(ada).slice(0, 3)).toEqual([
      'paragraph: one two three four ',
      'paragraph: five six',
      'paragraph: alpha beta gamma delta',
    ]);
  });

  it.each([
    ['heading', '# '],
    ['list', '- '],
  ])(
    'DOCE-COLLAB-6.11 takes back a %s typing rule and keeps what another writer typed (U11, U12)',
    async (_kind, rule) => {
      const { ada, grace, sync } = await room();
      ada.caret('one');
      ada.write(rule);
      await sync();
      grace.caret('five');
      grace.write('GRACE ');
      await sync();
      expect(ada.undo()).toBe(true);
      await sync();
      expect(blocks(ada)[0]).toMatch(/^paragraph: .*one two three four GRACE five six$/);
    },
  );

  it('DOCE-COLLAB-6.11 redoes an undo the other writer did not touch back to the same document', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('four');
    ada.press('Enter');
    await sync();
    grace.caret('six');
    grace.write('GRACE ');
    await sync();
    const before = ada.state.doc;
    expect(ada.undo()).toBe(true);
    await sync();
    expect(ada.redo()).toBe(true);
    await sync();
    expect(ada.state.doc.eq(before)).toBe(true);
  });

  it.each([
    ['heading', '#'],
    ['list', '-'],
  ])(
    'DOCE-COLLAB-6.11 takes back a %s rule typed slowly, then its mark, keeping another writer’s word (R7)',
    async (_kind, mark) => {
      const { ada, grace, sync } = await room();
      ada.caret('one');
      ada.write(mark);
      await sync();
      // A pause past the room's grouping, so its undo keeps the mark and the rule apart.
      await new Promise((resolve) => {
        setTimeout(resolve, 600);
      });
      ada.write(' ');
      await sync();
      grace.caret('five');
      grace.write('GRACE ');
      await sync();
      expect(ada.undo()).toBe(true);
      await sync();
      expect(blocks(ada)[0]).toBe(`paragraph: ${mark}one two three four GRACE five six`);
      expect(ada.undo()).toBe(true);
      await sync();
      expect(blocks(ada)[0]).toBe('paragraph: one two three four GRACE five six');
    },
  );

  it.each(['- ', '# ', '> '])(
    'DOCE-COLLAB-6.11 redoes the typing rule %s without doubling a paragraph another writer typed in since',
    async (rule) => {
      const { ada, grace, sync } = await room();
      ada.caret('one');
      ada.write(rule);
      await sync();
      expect(ada.undo()).toBe(true);
      await sync();
      grace.caret('five');
      grace.write('GRACE ');
      await sync();
      expect(ada.redo()).toBe(true);
      await sync();
      expect(count(ada, 'one two three four')).toBe(1);
      expect(count(ada, 'GRACE')).toBeLessThanOrEqual(1);
    },
  );

  it.each(['- ', '# ', '> '])(
    'DOCE-COLLAB-6.11 keeps the block another writer made of a paragraph break with %s, and says so',
    async (mark) => {
      const { ada, grace, sync } = await room();
      ada.caret('three');
      ada.press('Enter');
      await sync();
      grace.caret('three');
      grace.write(mark);
      grace.caret('five');
      grace.write('GRACE ');
      await sync();
      const before = ada.state.doc;
      expect(ada.undo()).toBe(true);
      await sync();
      // Joining would take in the block Grace made and leave it empty, or move its text.
      expect(ada.state.doc.eq(before)).toBe(true);
      expect(undoKeptCount(ada.state)).toBe(1);
      expect(ada.undo()).toBe(false);
    },
  );

  it('DOCE-COLLAB-6.11 answers false when everything it would take back is already gone', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('five');
    ada.write('WORD ');
    await sync();
    grace.select('WORD ');
    grace.press('Backspace');
    await sync();
    const before = ada.state.doc;
    expect(ada.undo()).toBe(false);
    expect(ada.state.doc.eq(before)).toBe(true);
  });

  it('DOCE-COLLAB-6.11 keeps a list item lifted out of a list another writer deleted since, with its footnote (R12)', async () => {
    const { ada, grace, sync } = await room(LIST_FILE);
    ada.caret('first item');
    ada.press('Backspace');
    await sync();
    expect(blocks(ada)[1]).toBe('paragraph: first item');
    expect(footnotes(ada)).toBe(1);
    // Grace deletes the rest of the list, so the list the item came out of is gone.
    const from = positionOf(grace.state.doc, 'second item') - 3;
    const to = positionOf(grace.state.doc, 'third item') + 'third item'.length + 3;
    grace.dispatch(grace.state.tr.delete(from, to));
    await sync();
    const before = ada.state.doc;
    expect(ada.undo()).toBe(true);
    await sync();
    // The paragraph stays with its text and its footnote marker, and the undo says why.
    expect(ada.state.doc.eq(before)).toBe(true);
    expect(blocks(ada)).toEqual([
      'paragraph: intro text',
      'paragraph: first item',
      'paragraph: closing text',
      'footnote_entry: A note.',
    ]);
    expect(footnotes(ada)).toBe(1);
    expect(undoKeptCount(ada.state)).toBe(1);
    expect(ada.undo()).toBe(false);
  });

  it('DOCE-COLLAB-6.11 leaves no empty list item when the item a join took in lost its first paragraph (R14)', async () => {
    const { ada, grace, sync } = await room(LIST_FILE);
    ada.caret('second item');
    ada.press('Backspace');
    await sync();
    expect(blocks(ada).slice(1, 3)).toEqual(['paragraph: first item', 'paragraph: second item']);
    // Grace deletes from the paragraph above to the end of the item the join took in.
    const end = grace.state.doc.resolve(positionOf(grace.state.doc, 'first item')).end();
    const start = positionOf(grace.state.doc, 'text');
    grace.dispatch(grace.state.tr.setSelection(TextSelection.create(grace.state.doc, start, end)));
    grace.press('Backspace');
    await sync();
    const before = ada.state.doc;
    expect(ada.undo()).toBe(true);
    await sync();
    expect(() => ada.state.doc.check()).not.toThrow();
    expect(ada.state.doc.eq(before)).toBe(true);
    expect(count(ada, 'second item')).toBe(1);
    expect(undoKeptCount(ada.state)).toBe(1);
  });

  it.each([
    ['text', 'second'],
    ['first', 'item'],
    ['item', 'third'],
  ])(
    'DOCE-COLLAB-6.11 writes back no words another writer deleted across a joined list item, from "%s" to "%s" (R15)',
    async (from, to) => {
      const { ada, grace, sync } = await room(LIST_FILE);
      ada.caret('second item');
      ada.press('Backspace');
      await sync();
      deleteAcross(grace, from, to);
      await sync();
      const text = ada.state.doc.textContent;
      expect(ada.undo()).toBe(true);
      await sync();
      expect(() => ada.state.doc.check()).not.toThrow();
      // The undo takes nothing back that Grace deleted: the text is as she left it.
      const after = ada.state.doc.textContent;
      expect(after).toBe(text);
    },
  );

  it('DOCE-COLLAB-6.11 splits a joined list item again where another writer deleted up to the join', async () => {
    const { ada, grace, sync } = await room(LIST_FILE);
    ada.caret('third item');
    ada.press('Backspace');
    await sync();
    deleteAcross(grace, 'first', 'second item');
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    expect(() => ada.state.doc.check()).not.toThrow();
    let items = 0;
    ada.state.doc.descendants((node) => {
      if (node.type.name === 'list_item') items += 1;
    });
    expect(items).toBe(2);
    expect(count(ada, 'third item')).toBe(1);
    expect(count(ada, 'second')).toBe(0);
  });

  it.each([
    ['two', 'beta', 'paragraph: one gamma delta'],
    ['one', 'alpha', 'paragraph: gamma delta'],
    ['four', 'delta', 'paragraph: one two '],
  ])(
    'DOCE-COLLAB-6.11 redoes a deletion without writing back what another writer deleted from %s to %s since its undo (seed 295)',
    async (from, to, first) => {
      const { ada, grace, sync } = await room();
      const start = positionOf(ada.state.doc, 'three');
      const end = positionOf(ada.state.doc, 'gamma');
      ada.dispatch(ada.state.tr.setSelection(TextSelection.create(ada.state.doc, start, end)));
      ada.press('Backspace');
      await sync();
      expect(ada.undo()).toBe(true);
      await sync();
      deleteAcross(grace, from, to);
      await sync();
      expect(ada.redo()).toBe(true);
      await sync();
      expect(blocks(ada)).toEqual([first, 'paragraph: omega psi']);
    },
  );

  it.each([
    ['four', 'paragraph: one two NEWWORD gamma delta'],
    ['alpha', 'paragraph: one two NEWWORD gamma delta'],
  ])(
    'DOCE-COLLAB-6.11 redoes a deletion across paragraphs and keeps a word another writer typed before “%s” since its undo',
    async (before, first) => {
      const { ada, grace, sync } = await room();
      const start = positionOf(ada.state.doc, 'three');
      const end = positionOf(ada.state.doc, 'gamma');
      ada.dispatch(ada.state.tr.setSelection(TextSelection.create(ada.state.doc, start, end)));
      ada.press('Backspace');
      await sync();
      expect(ada.undo()).toBe(true);
      await sync();
      grace.caret(before);
      grace.write('NEWWORD ');
      await sync();
      expect(ada.redo()).toBe(true);
      await sync();
      expect(blocks(ada)).toEqual([first, 'paragraph: omega psi']);
    },
  );
});
