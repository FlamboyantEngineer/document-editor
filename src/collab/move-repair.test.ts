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
import { suggestTransaction } from '../engine/suggestions.js';
import { type DocumentFile, readDocumentFile } from '../model/index.js';
import { CONTENT_TYPE, readContent, writeContent } from './delta.js';
import type { GuardPermissions } from './guard-comments.js';
import { openRoomChangeGuard } from './room-change-guard.js';
import type { RoomLayout } from './room-layout.js';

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
  readonly layout?: RoomLayout | undefined;
  readonly relay: ReturnType<typeof createRelayRoom>;
  readonly ada: HeadlessEditor;
  readonly grace: HeadlessEditor;
}

function openRoom(content: Content, layout?: RoomLayout): Room {
  const file = { formatVersion: 1, sections: [{ name: null, content }] } as DocumentFile;
  const start = readDocumentFile(file, documentSchema).doc;
  const seed = new Y.Doc();
  writeContent(seed.get(CONTENT_TYPE), start, layout);
  const relay = createRelayRoom(seed, { echo: true });
  const join = (client: number) => {
    const doc = relay.join(client);
    return headlessEditor(sharedDocument(relay.room, layout) as Node, {
      doc,
      layout,
      manual: true,
      isRemoteOrigin: (origin) => origin === 'network',
      unconfirmedUpdates: relay.unconfirmed(doc),
    });
  };
  const room = { layout, relay, ada: join(1), grace: join(2) };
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
  const shared = sharedDocument(room.relay.room, room.layout) as Node;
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

function play(
  [first, second]: readonly [string, string],
  timing: Timing,
  layout?: RoomLayout,
): string[] {
  const room = openRoom(PARAGRAPHS, layout);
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

// Every pair of edits, at every timing, and what is wrong after each.
function matrixFaults(layout?: RoomLayout): string[] {
  const names = Object.keys(EDITS);
  const timings: Timing[] = ['at once, Ada first', 'at once, Grace first', 'Grace waits'];
  const failures: string[] = [];
  for (const timing of timings) {
    for (const first of names) {
      for (const second of names) {
        const pair = `${first} | ${second} (${timing})`;
        const found = play([first, second], timing, layout);
        if (found.length > 0) failures.push(`${pair}: ${found.join(', ')}`);
      }
    }
  }
  return failures;
}

describe('changes that move text, made at once (DOCE-COLLAB-4.8, DOCE-COLLAB-4.9)', () => {
  it('keeps every word once, where it was typed, for every pair of edits and timing', () => {
    expect(matrixFaults()).toEqual([]);
  });

  it('DOCE-COLLAB-6.10 keeps them on the flowing layout, which repairs nothing', () => {
    const room = openRoom(PARAGRAPHS, 'flow').relay.room.get(CONTENT_TYPE);
    expect(JSON.stringify(room.toDelta({ deep: true }))).toContain('¶');
    expect(matrixFaults('flow')).toEqual([]);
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

  // Each writer acts after the other's change reached them: the editors and the room must hold
  // what the last writer's editor showed.
  const textsOf = (doc: Node) => {
    const texts: string[] = [];
    doc.descendants((node) => {
      if (node.isTextblock) texts.push(node.textContent);
      return !node.isTextblock;
    });
    return texts;
  };
  const replaceText = (editor: HeadlessEditor, text: string, typed: string) =>
    apply(editor, (doc) => editor.state.tr.insertText(typed, at(doc, text), at(doc, text, true)));

  it.each([
    ['the paragraph’s other words by the deleted word', 'omega psi', 'psi', 'omega ', 'psi'],
    [
      'the paragraph’s text by text holding the deleted word',
      'pay 10 now',
      '10 ',
      'pay now',
      'send 10 today',
    ],
    ['a space by a word sharing letters with the deleted one', 'Wa40Q ', 'Wa40Q', ' ', 'Za45Y'],
    [
      'the paragraph’s text by its old text',
      'one two three four',
      'three ',
      'one two four',
      'one two three four',
    ],
    [
      'the paragraph’s text by its old text, a part of it deleted',
      'alpha beta gamma delta',
      'beta gamma ',
      'alpha delta',
      'alpha beta gamma delta',
    ],
  ])(
    'keeps typing that replaces %s, after another writer deleted it',
    (_name, text, word, old, typed) => {
      const room = openRoom([paragraph('0000000a', 'intro'), paragraph('0000000b', text)]);
      replaceText(room.grace, word, '');
      settle(room);
      replaceText(room.ada, old, typed);
      const shown = textsOf(room.ada.state.doc);
      settle(room);
      expect(textsOf(sharedDocument(room.relay.room) as Node)).toEqual(shown);
      const shared = sharedDocument(room.relay.room) as Node;
      expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
    },
  );

  it('keeps text a writer joins over a paragraph where another writer deleted similar letters', () => {
    const room = openRoom([
      paragraph('0000000a', 'one two'),
      paragraph('0000000b', 'Wl45Q '),
      paragraph('0000000c', 'Zl44Y end'),
    ]);
    replaceText(room.grace, 'Wl45Q', '');
    settle(room);
    apply(room.ada, (doc) => room.ada.state.tr.delete(at(doc, 'two'), at(doc, 'Zl44Y')));
    settle(room);
    const shared = sharedDocument(room.relay.room) as Node;
    expect(textsOf(shared)).toEqual(['one Zl44Y end']);
    expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
  });

  // The limit of the tree layout that the flowing layout removes (DOCE-COLLAB-6.10): the deleted
  // word typed again in one insert with a change that copies the text around it, as a paste does.
  // These fail on the tree layout and pass on the flowing one, which copies nothing.
  const PASTES: [string, string, (editor: HeadlessEditor) => void][] = [
    [
      'turning the paragraph into a heading',
      'three ',
      (editor) =>
        apply(editor, (doc) => {
          const { node, start } = blockAt(doc, at(doc, 'one'));
          return editor.state.tr
            .setNodeMarkup(start, nodeType('heading'), { level: 1, dataId: node.attrs.dataId })
            .insertText('three ', at(doc, 'four'));
        }),
    ],
    [
      'typing over a selection across paragraphs',
      'beta ',
      (editor) =>
        apply(editor, (doc) =>
          editor.state.tr.insertText('beta ', at(doc, 'four'), at(doc, 'gamma')),
        ),
    ],
  ];
  const pasteAgain = (
    layout: RoomLayout,
    word: string,
    paste: (editor: HeadlessEditor) => void,
  ) => {
    const room = openRoom(
      [
        paragraph('0000000a', 'intro'),
        paragraph('0000000b', 'one two three four'),
        paragraph('0000000c', 'alpha beta gamma delta'),
      ],
      layout,
    );
    replaceText(room.grace, word, '');
    settle(room);
    paste(room.ada);
    const shown = textsOf(room.ada.state.doc);
    settle(room);
    const shared = readContent(documentSchema, room.relay.room.get(CONTENT_TYPE), layout) as Node;
    expect(textsOf(shared)).toEqual(shown);
    expect(room.ada.state.doc.eq(shared) && room.grace.state.doc.eq(shared)).toBe(true);
  };
  it.fails.each(PASTES)(
    'keeps a deleted word pasted again while %s (tree layout limit)',
    (_name, word, paste) => pasteAgain('tree', word, paste),
  );
  it.each(PASTES)(
    'DOCE-COLLAB-6.10 keeps a deleted word pasted again while %s on the flowing layout',
    (_name, word, paste) => pasteAgain('flow', word, paste),
  );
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

  it.each(['tree', 'flow'] as const)(
    'DOCE-COLLAB-4.10 DOCE-COLLAB-6.10 deletes a table both writers emptied of rows, with its figure, so editors and room agree (%s layout)',
    (layout) => {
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
        const room = openRoom(table, layout);
        deleteRow(room.ada, 'First');
        deleteRow(room.grace, 'Second');
        const order = first === 'ada' ? [room.ada, room.grace] : [room.grace, room.ada];
        for (const editor of order) room.relay.send(editor.doc);
        settle(room);
        const shared = sharedDocument(room.relay.room, layout) as Node;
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
    },
  );
});

describe('repairs by what the reader may do (DOCE-COLLAB-4.9, 4.10, 4.11)', () => {
  const EDITOR: GuardPermissions = { edit: true, suggest: true, comment: true, decide: true };
  const SUGGESTER: GuardPermissions = { edit: false, suggest: true, comment: true, decide: false };

  // A room whose guard judges every writer's change by their rights, with Ada and Grace who may
  // edit, or Grace who may only suggest, and Carol who may only suggest and changes nothing.
  function guardedRoom(content: Content, grace: GuardPermissions) {
    const file = { formatVersion: 1, sections: [{ name: null, content }] } as DocumentFile;
    const start = readDocumentFile(file, documentSchema).doc;
    const seed = new Y.Doc();
    writeContent(seed.get(CONTENT_TYPE), start);
    const relay = createRelayRoom(seed, { echo: true });
    const rights = new Map<string, GuardPermissions>([
      ['1', EDITOR],
      ['2', grace],
      ['3', SUGGESTER],
    ]);
    const guard = openRoomChangeGuard(relay.room, {
      schema: documentSchema,
      permissions: (actor) => rights.get(actor.id) ?? SUGGESTER,
    });
    const refused: string[] = [];
    relay.room.on('afterTransaction', (transaction: Y.Transaction) => {
      const from = (transaction.origin as { doc?: Y.Doc } | null)?.doc;
      if (!from) return;
      const id = String(from.clientID);
      const answer = guard.check({ actor: { id }, capabilities: new Set(), transaction });
      if (answer !== true) refused.push(`${id}: ${String(answer)}`);
    });
    const join = (client: number) => {
      const doc = relay.join(client);
      const permissions = rights.get(String(client)) ?? SUGGESTER;
      return headlessEditor(sharedDocument(relay.room) as Node, {
        doc,
        manual: true,
        isRemoteOrigin: (origin) => origin === 'network',
        unconfirmedUpdates: relay.unconfirmed(doc),
        mayEdit: () => permissions.edit,
      });
    };
    const editors = { ada: join(1), grace: join(2), carol: join(3) };
    let sent = 0;
    editors.carol.doc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin !== 'network') sent += 1;
    });
    const settleAll = () => {
      for (let pass = 0; pass < 4; pass += 1) {
        for (const editor of Object.values(editors)) {
          editor.runScheduled();
          relay.send(editor.doc);
        }
        for (const editor of Object.values(editors)) relay.receive(editor.doc);
      }
      for (const editor of Object.values(editors)) editor.runScheduled();
    };
    settleAll();
    return { relay, ...editors, refused, settleAll, carolSent: () => sent };
  }

  const agree = (room: ReturnType<typeof guardedRoom>) => {
    const shared = sharedDocument(room.relay.room) as Node;
    for (const editor of [room.ada, room.grace, room.carol])
      expect(editor.state.doc.eq(shared)).toBe(true);
    return shared;
  };

  it('admits a suggester’s typing put back into the block another writer joined', () => {
    const room = guardedRoom(PARAGRAPHS, SUGGESTER);
    const { relay, ada, grace } = room;
    // Grace suggests a word in the second paragraph; Ada joins it to the first before the room
    // has Grace's word, so Grace's editor puts the word back into the joined paragraph.
    apply(grace, (doc) => {
      const typed = grace.state.tr.insertText('GRACE ', at(doc, 'beta'));
      const proposal = suggestTransaction(typed, grace.state, {
        author: '2',
        newId: () => 'b0000001',
      });
      if (!proposal) throw new Error('No suggestion.');
      return proposal;
    });
    EDITS['join into the paragraph above']?.run(ada, 'ADA');
    relay.send(ada.doc);
    relay.receive(grace.doc);
    room.settleAll();
    const shared = agree(room);
    expect(room.refused).toEqual([]);
    expect(wordCount(shared, 'GRACE')).toBe(1);
    for (const word of WORDS) expect(wordCount(shared, word)).toBe(1);
    expect(room.carolSent()).toBe(0);
  });

  it('admits the repair of a list two writers emptied, sent with the change that emptied it', () => {
    const room = guardedRoom(LIST, EDITOR);
    // Grace is offline: she lifts her item out while Ada lifts hers, then takes Ada's change and
    // sends hers, with her editor's repair, as one update on reconnecting.
    liftItem(room.ada, 'Log');
    liftItem(room.grace, 'Raise');
    room.relay.send(room.ada.doc);
    room.relay.receive(room.grace.doc);
    room.relay.receive(room.carol.doc);
    room.grace.runScheduled();
    room.carol.runScheduled();
    room.relay.sendMerged(room.grace.doc);
    room.settleAll();
    const shared = agree(room);
    expect(() => shared.check()).not.toThrow();
    expect(room.refused).toEqual([]);
    expect(room.carolSent()).toBe(0);
  });

  it('leaves the id of a block two writers made at once to those who may edit', () => {
    const room = guardedRoom(PARAGRAPHS, EDITOR);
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
    room.settleAll();
    agree(room);
    expect(room.carolSent()).toBe(0);
  });
});
