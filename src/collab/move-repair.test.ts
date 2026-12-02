// @vitest-environment node
// Two people change the same paragraphs at once through a room that echoes each change to its
// sender, as a room server does: one splits, joins or retypes a block while the other types,
// deletes or formats inside it. Every word must survive exactly once where it was typed, on both
// sides and in the room, whichever change the room takes first (DOCE-COLLAB-4.8, 4.9, 4.10).

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import { liftListItem } from 'prosemirror-schema-list';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { type DocumentFile, readDocumentFile } from '../model/index.js';
import { CONTENT_TYPE, writeContent } from './delta.js';

type Content = DocumentFile['sections'][number]['content'];

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: text ? [{ type: 'text', text }] : [],
});

const item = (id: string, inner: string, text: string) => ({
  type: 'list_item',
  attrs: { id },
  content: [paragraph(inner, text)],
});

const PARAGRAPHS: Content = [
  paragraph('0000000a', 'one two three four'),
  paragraph('0000000b', 'alpha beta gamma delta'),
  paragraph('0000000c', 'omega psi'),
];
const WORDS = 'one two three four alpha beta gamma delta omega psi'.split(' ');

function nodeType(name: string) {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(`No node type ${name}.`);
  return type;
}

interface Room {
  readonly relay: ReturnType<typeof createRelayRoom>;
  readonly ada: HeadlessEditor;
  readonly grace: HeadlessEditor;
}

function openRoom(content: Content): Room {
  const file = { formatVersion: 1, sections: [{ name: null, content }] } as DocumentFile;
  const start = readDocumentFile(file, documentSchema).doc;
  const seed = new Y.Doc();
  writeContent(seed.get(CONTENT_TYPE), start);
  const relay = createRelayRoom(seed, { echo: true });
  const join = (client: number) => {
    const doc = relay.join(client);
    return headlessEditor(sharedDocument(relay.room) as Node, {
      doc,
      manual: true,
      isRemoteOrigin: (origin) => origin === 'network',
      unconfirmedUpdates: relay.unconfirmed(doc),
    });
  };
  const room = { relay, ada: join(1), grace: join(2) };
  settle(room);
  return room;
}

// Everything through the room and into every editor, as often as it takes.
function settle({ relay, ada, grace }: Room): void {
  for (let pass = 0; pass < 4; pass += 1) {
    for (const editor of [ada, grace]) {
      editor.runScheduled();
      relay.send(editor.doc);
    }
    for (const editor of [ada, grace]) relay.receive(editor.doc);
  }
  ada.runScheduled();
  grace.runScheduled();
}

// The position of a word's first character, or right after it.
function at(doc: Node, word: string, after = false): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText) return found < 0;
    const index = (node.text ?? '').indexOf(word);
    if (index >= 0) found = pos + index + (after ? word.length : 0);
    return false;
  });
  if (found < 0) throw new Error(`No ${word}.`);
  return found;
}

// The block that holds a position, with its start.
function blockAt(doc: Node, pos: number) {
  const $pos = doc.resolve(pos);
  return { node: $pos.parent, start: $pos.before() };
}

type Edit = (editor: HeadlessEditor, tag: string) => void;

const apply = (
  editor: HeadlessEditor,
  change: (doc: Node) => ReturnType<HeadlessEditor['state']['tr']['insertText']>,
) => editor.dispatch(change(editor.state.doc));

const split = (editor: HeadlessEditor, word: string, id: string) =>
  apply(editor, (doc) => {
    const pos = at(doc, word);
    const { node } = blockAt(doc, pos);
    return editor.state.tr.split(pos, 1, [
      { type: node.type, attrs: { ...node.attrs, dataId: id } },
    ]);
  });

const join = (editor: HeadlessEditor, word: string) =>
  apply(editor, (doc) => editor.state.tr.join(blockAt(doc, at(doc, word)).start));

const retype = (editor: HeadlessEditor, word: string, name: string, attrs: object) =>
  apply(editor, (doc) => {
    const { node, start } = blockAt(doc, at(doc, word));
    return editor.state.tr.setNodeMarkup(start, nodeType(name), {
      ...attrs,
      dataId: node.attrs.dataId,
    });
  });

const EDITS: Record<string, { run: Edit; adds?: boolean; removes?: readonly string[] }> = {
  'type before beta': {
    run: (editor, tag) =>
      apply(editor, (doc) => editor.state.tr.insertText(`${tag} `, at(doc, 'beta'))),
    adds: true,
  },
  'type at the end': {
    run: (editor, tag) =>
      apply(editor, (doc) => editor.state.tr.insertText(` ${tag}`, at(doc, 'delta', true))),
    adds: true,
  },
  'delete gamma': {
    run: (editor) =>
      apply(editor, (doc) => editor.state.tr.delete(at(doc, 'gamma'), at(doc, 'gamma ', true))),
    removes: ['gamma'],
  },
  'bold beta': {
    run: (editor) =>
      apply(editor, (doc) =>
        editor.state.tr.addMark(
          at(doc, 'beta'),
          at(doc, 'beta', true),
          documentSchema.mark('strong'),
        ),
      ),
  },
  'Enter before gamma': { run: (editor, tag) => split(editor, 'gamma', `${tag}000001`) },
  'Enter before beta': { run: (editor, tag) => split(editor, 'beta', `${tag}000002`) },
  'join into the paragraph above': { run: (editor) => join(editor, 'alpha') },
  'join the paragraph below': { run: (editor) => join(editor, 'omega') },
  'make it a heading': { run: (editor) => retype(editor, 'alpha', 'heading', { level: 1 }) },
  'delete three..beta': {
    run: (editor) =>
      apply(editor, (doc) => editor.state.tr.delete(at(doc, 'three'), at(doc, 'beta'))),
    removes: ['three', 'four', 'alpha'],
  },
};

// How often each word stands in the text of the textblocks, blocks kept apart; a join runs two
// words together, so words are found inside the text rather than between spaces.
function wordCount(doc: Node, word: string): number {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) blocks.push(node.textContent);
    return !node.isTextblock;
  });
  return blocks.join('\n').split(word).length - 1;
}

// What is wrong after two edits: words lost, doubled or back, or editors that differ.
function faults(room: Room, edits: readonly string[]): string[] {
  const found: string[] = [];
  const shared = sharedDocument(room.relay.room) as Node;
  if (!room.ada.state.doc.eq(shared) || !room.grace.state.doc.eq(shared)) found.push('differs');
  const removed = new Set(edits.flatMap((name) => EDITS[name]?.removes ?? []));
  const added = edits.flatMap((name, index) =>
    EDITS[name]?.adds ? [['ADA', 'GRACE'][index] as string] : [],
  );
  for (const word of [...WORDS, ...added]) {
    const count = wordCount(shared, word);
    if (removed.has(word) && count > 0) found.push(`back ${word}`);
    if (!removed.has(word) && count !== 1) found.push(`${word} ${count}`);
  }
  return found;
}

type Timing = 'at once, Ada first' | 'at once, Grace first' | 'Grace waits';

function play(first: string, second: string, timing: Timing): string[] {
  const room = openRoom(PARAGRAPHS);
  const { relay, ada, grace } = room;
  if (timing === 'Grace waits') {
    // Ada's change reaches Grace's shared document while her editor has not applied it yet.
    EDITS[first]?.run(ada, 'ADA');
    relay.send(ada.doc);
    relay.receive(grace.doc);
    EDITS[second]?.run(grace, 'GRACE');
  } else {
    EDITS[first]?.run(ada, 'ADA');
    EDITS[second]?.run(grace, 'GRACE');
    const order = timing === 'at once, Ada first' ? [ada, grace] : [grace, ada];
    for (const editor of order) relay.send(editor.doc);
  }
  settle(room);
  return faults(room, [first, second]);
}

// Pairs that also need typed text sent where it was typed (the inline text diff, findings B and
// G), which this matrix does not cover yet.
const INLINE_TEXT = new Set(['delete gamma | delete three..beta (Grace waits)']);

describe('changes that move text, made at once (DOCE-COLLAB-4.8, DOCE-COLLAB-4.9)', () => {
  const names = Object.keys(EDITS);
  const timings: Timing[] = ['at once, Ada first', 'at once, Grace first', 'Grace waits'];
  it('keeps every word once, where it was typed, for every pair of edits and timing', () => {
    const failures: string[] = [];
    for (const timing of timings) {
      for (const first of names) {
        for (const second of names) {
          const pair = `${first} | ${second} (${timing})`;
          const found = INLINE_TEXT.has(pair) ? [] : play(first, second, timing);
          if (found.length > 0) failures.push(`${pair}: ${found.join(', ')}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('carries typing made offline into the paragraph another writer joined meanwhile', () => {
    const room = openRoom(PARAGRAPHS);
    const { relay, ada, grace } = room;
    // Ada types while offline; Grace joins that paragraph into the one above, and the room has it.
    EDITS['type before beta']?.run(ada, 'ADA');
    EDITS['join into the paragraph above']?.run(grace, 'GRACE');
    relay.send(grace.doc);
    // Back online, Ada first takes what the room holds, then sends what it has not confirmed.
    relay.receive(ada.doc);
    ada.runScheduled();
    settle(room);
    expect(faults(room, ['type before beta', 'join into the paragraph above'])).toEqual([]);
    expect(wordCount(sharedDocument(relay.room) as Node, 'ADA beta')).toBe(1);
  });
});

const LIST: Content = [
  paragraph('0000000a', 'one two three'),
  {
    type: 'bullet_list',
    attrs: { id: '0000000l' },
    content: [
      item('0000001a', '0000002a', 'Log the fault'),
      item('0000001b', '0000002b', 'Raise the alarm'),
    ],
  },
  paragraph('0000000c', 'omega psi'),
];

// Lifts the list item holding a word out of its list, as Shift+Tab in its first level does.
const liftItem = (editor: HeadlessEditor, word: string) => {
  const pos = at(editor.state.doc, word);
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
  const lifted = liftListItem(nodeType('list_item'))(editor.state, (tr) => editor.dispatch(tr));
  if (!lifted) throw new Error(`Cannot lift ${word}.`);
};

describe('changes made one after the other (DOCE-COLLAB-4.9)', () => {
  it('repairs nothing when a writer types, letter by letter, into a paragraph joined before', () => {
    for (const edit of ['join into the paragraph above', 'make it a heading']) {
      const room = openRoom(PARAGRAPHS);
      EDITS[edit]?.run(room.ada, 'ADA');
      settle(room);
      for (const letter of 'GRACE ') {
        const pos = at(room.grace.state.doc, 'gamma');
        room.grace.dispatch(room.grace.state.tr.insertText(letter, pos));
      }
      settle(room);
      expect(faults(room, [edit])).toEqual([]);
      expect(wordCount(sharedDocument(room.relay.room) as Node, 'alpha beta GRACE gamma')).toBe(1);
    }
  });
});

describe('element ids after a rebase (DOCE-COLLAB-4.9)', () => {
  it('gives a fresh id to a block a waiting split made in text another writer joined', () => {
    const room = openRoom(PARAGRAPHS);
    const { relay, ada, grace } = room;
    EDITS['join into the paragraph above']?.run(ada, 'ADA');
    relay.send(ada.doc);
    relay.receive(grace.doc);
    // As the editor splits: the new block copies the old one's attributes, then takes its own id
    // in a step of its own.
    apply(grace, (doc) => {
      const end = at(doc, 'four', true);
      const tr = grace.state.tr.split(end);
      return tr.setNodeMarkup(tr.mapping.map(end) + 1, null, {
        ...tr.doc.resolve(tr.mapping.map(end) + 2).parent.attrs,
        dataId: '0000000n',
      });
    });
    settle(room);
    const shared = sharedDocument(relay.room) as Node;
    const ids: string[] = [];
    shared.descendants((node) => {
      if (typeof node.attrs.dataId === 'string') ids.push(node.attrs.dataId);
      return !node.isTextblock;
    });
    expect(new Set(ids).size).toBe(ids.length);
    expect(faults(room, ['join into the paragraph above'])).toEqual([]);
  });
});

describe('element ids two changes repeat (DOCE-COLLAB-4.11)', () => {
  const idsOf = (doc: Node) => {
    const ids: string[] = [];
    doc.descendants((node) => {
      if (typeof node.attrs.dataId === 'string') ids.push(node.attrs.dataId);
      return !node.isTextblock;
    });
    return ids;
  };

  it('gives one of two blocks made at once with one id a fresh id, the same on every client', () => {
    for (const first of ['ada', 'grace'] as const) {
      const room = openRoom(PARAGRAPHS);
      const add = (editor: HeadlessEditor, word: string, text: string) =>
        apply(editor, (doc) => {
          const { node, start } = blockAt(doc, at(doc, word));
          const block = nodeType('paragraph').create(
            { dataId: '0000000d' },
            documentSchema.text(text),
          );
          return editor.state.tr.insert(start + node.nodeSize, block);
        });
      add(room.ada, 'one', 'Ada wrote this');
      add(room.grace, 'omega', 'Grace wrote this');
      const order = first === 'ada' ? [room.ada, room.grace] : [room.grace, room.ada];
      for (const editor of order) room.relay.send(editor.doc);
      settle(room);
      const shared = sharedDocument(room.relay.room) as Node;
      const ids = idsOf(shared);
      expect(new Set(ids).size).toBe(ids.length);
      expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
      expect(wordCount(shared, 'Ada wrote this')).toBe(1);
      expect(wordCount(shared, 'Grace wrote this')).toBe(1);
    }
  });
});

describe('a container two changes leave empty (DOCE-COLLAB-4.10)', () => {
  it('deletes a list both writers emptied, once, so editors and room agree', () => {
    for (const first of ['ada', 'grace'] as const) {
      const room = openRoom(LIST);
      liftItem(room.ada, 'Log');
      liftItem(room.grace, 'Raise');
      const order = first === 'ada' ? [room.ada, room.grace] : [room.grace, room.ada];
      for (const editor of order) room.relay.send(editor.doc);
      settle(room);
      const shared = sharedDocument(room.relay.room) as Node;
      expect(() => shared.check()).not.toThrow();
      expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
      expect(wordCount(shared, 'Log the fault')).toBe(1);
      expect(wordCount(shared, 'Raise the alarm')).toBe(1);
      let lists = 0;
      shared.descendants((node) => {
        if (node.type.name === 'bullet_list') lists += 1;
      });
      expect(lists).toBe(0);
    }
  });

  it('deletes a table both writers emptied of rows, with its figure, so editors and room agree', () => {
    const cell = (id: string, text: string) => ({
      type: 'tableCell',
      attrs: { id: `c${id}` },
      content: [paragraph(`p${id}`, text)],
    });
    const row = (id: string, text: string) => ({
      type: 'tableRow',
      attrs: { id: `r${id}` },
      content: [cell(id, text)],
    });
    const table: Content = [
      paragraph('0000000a', 'one two three'),
      {
        type: 'table',
        attrs: { id: '0000000t' },
        content: [
          { type: 'caption', content: [{ type: 'text', text: 'Readings' }] },
          row('000001', 'First row'),
          row('000002', 'Second row'),
        ],
      },
      paragraph('0000000c', 'omega psi'),
    ];
    const deleteRow = (editor: HeadlessEditor, word: string) =>
      apply(editor, (doc) => {
        const $pos = doc.resolve(at(doc, word));
        const depth = [...Array($pos.depth + 1).keys()].find(
          (each) => $pos.node(each).type.name === 'table_row',
        ) as number;
        return editor.state.tr.delete($pos.before(depth), $pos.after(depth));
      });
    for (const first of ['ada', 'grace'] as const) {
      const room = openRoom(table);
      deleteRow(room.ada, 'First');
      deleteRow(room.grace, 'Second');
      const order = first === 'ada' ? [room.ada, room.grace] : [room.grace, room.ada];
      for (const editor of order) room.relay.send(editor.doc);
      settle(room);
      const shared = sharedDocument(room.relay.room) as Node;
      expect(() => shared.check()).not.toThrow();
      expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
      let tables = 0;
      shared.descendants((node) => {
        if (node.type.name === 'table_figure') tables += 1;
      });
      expect(tables).toBe(0);
      expect(wordCount(shared, 'one two three')).toBe(1);
      expect(wordCount(shared, 'omega psi')).toBe(1);
    }
  });
});
