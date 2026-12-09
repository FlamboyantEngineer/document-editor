import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, Type, UndoManager } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import type { Node } from 'prosemirror-model';
import { Plugin, TextSelection, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
  undoManagerOf,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { addCommentAnchor, listCommentAnchors } from '../engine/comments.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import { selectBody } from '../engine/editing-commands.js';
import { renumberFootnotes } from '../engine/footnote-numbers.js';
import { insertFootnote } from '../engine/footnotes.js';
import { createSectionTextSelection } from '../engine/section-text-selection.js';
import { isRemoteTransaction, isSystemChange, markDerived } from '../engine/transaction-kind.js';
import { BASE_TEMPLATE, type DocumentFile } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import type { AnyDelta } from './delta.js';
import { toRelativeJSON } from './relative-positions.js';
import { getRoomSync, readRoomSyncChange } from './sync.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'heading',
          attrs: { level: 1, id: 'a0000001' },
          content: [{ type: 'text', text: 'Title' }],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000002' },
          content: [{ type: 'text', text: 'First paragraph.' }],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000003' },
          content: [
            { type: 'text', text: 'Second ' },
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' paragraph.' },
          ],
        },
      ],
    },
  ],
};

const start = (): Node => readFixture(FILE);

// A ProseMirror node's text, not a DOM node's.
const textOf = (node: Node): string => node.textContent;

function markType(name: string) {
  const type = documentSchema.marks[name];
  if (!type) throw new Error(`No mark type ${name}.`);
  return type;
}

function textblocks(doc: Node): { node: Node; from: number; to: number }[] {
  const found: { node: Node; from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) found.push({ node, from: pos + 1, to: pos + node.nodeSize - 1 });
    return !node.isTextblock;
  });
  return found;
}

function block(doc: Node, n: number) {
  const found = textblocks(doc)[n];
  if (!found) throw new Error(`No textblock ${String(n)}.`);
  return found;
}

const typeAtEnd = (editor: HeadlessEditor, n: number, text: string) => {
  editor.dispatch(editor.state.tr.insertText(text, block(editor.state.doc, n).to));
};

/** Two editors on two Yjs documents that exchange updates when `sync` runs. */
function pair(options: { manual?: boolean } = {}, content = start()) {
  const a = headlessEditor(content, options);
  const docB = new Doc();
  applyUpdate(docB, encodeStateAsUpdate(a.doc));
  const b = headlessEditor(content, { ...options, doc: docB });
  const sync = () => {
    applyUpdate(b.doc, encodeStateAsUpdate(a.doc, encodeStateVector(b.doc)), 'network');
    applyUpdate(a.doc, encodeStateAsUpdate(b.doc, encodeStateVector(a.doc)), 'network');
  };
  return { a, b, sync };
}

const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

function expectConverged(...editors: HeadlessEditor[]) {
  const [first] = editors;
  if (!first) return;
  for (const editor of editors) {
    expect(editor.state.doc.toJSON()).toEqual(first.state.doc.toJSON());
    expect(sharedDocument(editor.doc)?.toJSON()).toEqual(editor.state.doc.toJSON());
  }
}

const template = () => BASE_TEMPLATE;

describe('collab sync', () => {
  it('DOCE-COLLAB-4.1 sends typing, splits, marks and attributes both ways', async () => {
    const { a, b, sync } = pair();
    typeAtEnd(a, 1, ' Typed by A.');
    sync();
    await settle();
    expect(textOf(b.state.doc)).toMatch(/Typed by A\./);
    b.dispatch(b.state.tr.split(block(b.state.doc, 1).to - 3));
    const title = block(b.state.doc, 0);
    b.dispatch(b.state.tr.addMark(title.from, title.from + 3, markType('em').create()));
    b.dispatch(b.state.tr.setNodeAttribute(title.from - 1, 'level', 2));
    sync();
    await settle();
    // The split, made with no element ids plugin, kept its block's id on both halves: the reader
    // gives the second half a fresh one (DOCE-COLLAB-4.11), which takes one more exchange back.
    sync();
    await settle();
    expectConverged(a, b);
    expect(block(a.state.doc, 0).node.attrs.level).toBe(2);
    expect(textblocks(a.state.doc)).toHaveLength(4);
  });

  it('DOCE-COLLAB-4.1 DOCE-COLLAB-4.11 converges five writers typing, splitting and marking at once', async () => {
    const first = headlessEditor(start());
    const editors = [first];
    for (let index = 1; index < 5; index += 1) {
      const doc = new Doc();
      applyUpdate(doc, encodeStateAsUpdate(first.doc));
      editors.push(headlessEditor(start(), { doc }));
    }
    const syncAll = () => {
      for (const from of editors) {
        for (const to of editors) {
          if (from === to) continue;
          const update = encodeStateAsUpdate(from.doc, encodeStateVector(to.doc));
          applyUpdate(to.doc, update, 'network');
        }
      }
    };
    for (let round = 0; round < 3; round += 1) {
      editors.forEach((editor, index) => {
        const n = (index + round) % 3;
        typeAtEnd(editor, n, ` w${String(index)}r${String(round)}`);
        if (index === round) {
          // Inside the second block, however short earlier splits left it.
          const { from, to } = block(editor.state.doc, 1);
          editor.dispatch(editor.state.tr.split(Math.min(from + 2 + index, to)));
        }
        if (index === 4) {
          const { from } = block(editor.state.doc, 0);
          editor.dispatch(editor.state.tr.addMark(from, from + 2, markType('em').create()));
        }
      });
      syncAll();
      await settle();
    }
    expectConverged(...editors);
    const text = textOf(first.state.doc);
    for (let index = 0; index < 5; index += 1) {
      for (let round = 0; round < 3; round += 1)
        expect(text).toContain(`w${String(index)}r${String(round)}`);
    }
  });

  it('DOCE-COLLAB-4.1 keeps the local selection on its text when a shared change lands', async () => {
    const { a, b, sync } = pair();
    const caret = block(a.state.doc, 2).to;
    a.dispatch(a.state.tr.setSelection(TextSelection.create(a.state.doc, caret)));
    b.dispatch(b.state.tr.insertText('Before. ', block(b.state.doc, 1).from));
    sync();
    await settle();
    expect(a.state.selection.head).toBe(caret + 'Before. '.length);
  });

  it('DOCE-COLLAB-4.1 binds one view at a time, so a second view replays nothing twice', async () => {
    const { a, b, sync } = pair();
    const dispatched: Transaction[] = [];
    // A second view of the same state, as a hidden measuring view is: binding its plugin views.
    const hidden = new EditorView(null, {
      state: b.state,
      dispatchTransaction: (tr) => dispatched.push(tr),
    });
    typeAtEnd(a, 1, ' once');
    sync();
    await settle();
    expect(dispatched).toEqual([]);
    expect(textOf(block(b.state.doc, 1).node)).toBe('First paragraph. once');
    expectConverged(a, b);
    hidden.destroy();
  });

  it('DOCE-COLLAB-4.2 takes the shared document’s content over the editor’s when it joins', async () => {
    const a = headlessEditor(start());
    typeAtEnd(a, 1, ' Shared.');
    const docB = new Doc();
    applyUpdate(docB, encodeStateAsUpdate(a.doc));
    const b = headlessEditor(start(), { doc: docB });
    await settle();
    expect(textOf(b.state.doc)).toMatch(/Shared\./);
    expect(isRemoteTransaction(b.dispatched[0] ?? b.state.tr)).toBe(true);
    expectConverged(a, b);
  });

  it('DOCE-COLLAB-4.2 sends nothing when it joins a room and nobody edits', async () => {
    const plugins = createDocumentEditing(documentSchema, { template, history: false });
    const a = headlessEditor(start(), { plugins });
    const docB = new Doc();
    applyUpdate(docB, encodeStateAsUpdate(a.doc));
    const sent: Uint8Array[] = [];
    docB.on('update', (update: Uint8Array, origin) => {
      if (origin !== 'network') sent.push(update);
    });
    const b = headlessEditor(start(), { doc: docB, plugins });
    await settle();
    await settle();
    expect(sent).toEqual([]);
    expectConverged(a, b);
  });

  it('DOCE-COLLAB-4.2 DOCE-FOOTNOTES-2.2 sends nothing back for another writer’s footnote, in any layout', async () => {
    const plugins = createDocumentEditing(documentSchema, { template, history: false });
    const a = headlessEditor(start(), { plugins });
    const docB = new Doc();
    applyUpdate(docB, encodeStateAsUpdate(a.doc));
    const b = headlessEditor(start(), { doc: docB, plugins });
    // The second writer's layout numbers footnotes in each section, the first's through the document.
    b.dispatch(renumberFootnotes(b.state.tr, 'section'));
    await settle();
    const sent: Uint8Array[] = [];
    docB.on('update', (update: Uint8Array, origin) => {
      if (origin !== 'network') sent.push(update);
    });
    const at = block(a.state.doc, 1).to;
    a.dispatch(a.state.tr.setSelection(TextSelection.create(a.state.doc, at)));
    expect(insertFootnote({ newId: () => 'f0000001' })(a.state, a.dispatch)).toBe(true);
    applyUpdate(b.doc, encodeStateAsUpdate(a.doc, encodeStateVector(b.doc)), 'network');
    await settle();
    await settle();
    expect(sent).toEqual([]);
    expectConverged(a, b);
    expect(JSON.stringify(sharedDocument(b.doc)?.toJSON())).not.toMatch(/footnoteNumber/);
  });

  it('DOCE-COLLAB-4.2 seeds an empty shared document with the editor’s document, ids given first', async () => {
    const editor = headlessEditor(
      readFixture({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'No id.' }] }],
          },
        ],
      }),
    );
    const seeded = sharedDocument(editor.doc);
    const ids: unknown[] = [];
    seeded?.descendants((node) => {
      if (node.isTextblock) ids.push(node.attrs.dataId);
    });
    expect(ids.every((id) => isString(id) && /^[a-f0-9]{8}$/.test(id))).toBe(true);
    await settle();
    expect(isSystemChange(editor.dispatched[0] ?? editor.state.tr)).toBe(true);
    expect(editor.state.doc.toJSON()).toEqual(seeded?.toJSON());
  });

  it('DOCE-COLLAB-4.3 marks shared changes remote, out of the history, with their origins', async () => {
    const { a, b, sync } = pair();
    typeAtEnd(a, 1, ' A');
    sync();
    await settle();
    const [tr] = b.dispatched.slice(-1);
    expect(tr && isRemoteTransaction(tr)).toBe(true);
    expect(tr?.getMeta('addToHistory')).toBe(false);
    expect(tr && readRoomSyncChange(tr)).toEqual({ kind: 'remote', origins: ['network'] });
    expect(readRoomSyncChange(a.state.tr)).toBeNull();
  });

  it.each(['restored', Symbol('restored')])(
    'DOCE-COLLAB-4.3 brings a host update with origin %s as a system change',
    async (origin) => {
      const { a, b } = pair();
      const host = headlessEditor(start(), {
        doc: a.doc,
        isRemoteOrigin: (from) => from === 'network',
      });
      typeAtEnd(b, 1, ' restored');
      applyUpdate(a.doc, encodeStateAsUpdate(b.doc, encodeStateVector(a.doc)), origin);
      await settle();
      const tr = host.dispatched.at(-1);
      expect(tr && readRoomSyncChange(tr)).toEqual({ kind: 'system', origins: [origin] });
      expect(tr && isSystemChange(tr)).toBe(true);
      expect(tr && isRemoteTransaction(tr)).toBe(false);
    },
  );

  it('DOCE-COLLAB-4.3 brings the editor’s own undo at once, as an undo', () => {
    const editor = headlessEditor(start());
    const undo = undoManagerOf(editor);
    typeAtEnd(editor, 2, ' mine');
    undo.undo();
    const tr = editor.dispatched.at(-1);
    expect(tr && readRoomSyncChange(tr)?.kind).toBe('undo');
    expect(tr && isRemoteTransaction(tr)).toBe(false);
    expect(textOf(editor.state.doc)).not.toMatch(/ mine/);
  });

  it('DOCE-COLLAB-4.3 batches a host’s undo and classifies it by the host’s origin rule', () => {
    const editor = headlessEditor(start(), { manual: true, isRemoteOrigin: () => false });
    const content = editor.doc.get('content');
    const undo = new UndoManager(content, { trackedOrigins: new Set(['host']) });
    editor.doc.transact(() => content.setAttr('language', 'fr'), 'host');
    editor.runScheduled();
    expect(editor.state.doc.attrs.language).toBe('fr');
    undo.undo();
    expect(editor.state.doc.attrs.language).toBe('fr');
    editor.runScheduled();
    expect(editor.state.doc.attrs.language).toBeNull();
    const tr = editor.dispatched.at(-1);
    expect(tr && readRoomSyncChange(tr)).toEqual({ kind: 'system', origins: [undo] });
    undo.destroy();
    editor.destroy();
  });
});

describe('collab sync coalescing', () => {
  it.each(['dispatch', 'provider'])(
    'DOCE-COLLAB-4.4 keeps peer items delivered by %s during a replay with separate typing and review sends',
    (delivery) => {
      const { a, b, sync } = pair({ manual: true });
      const binding = expectPresent(getRoomSync(a.state));
      const undo = undoManagerOf(a);
      try {
        typeAtEnd(b, 0, ' early');
        sync();
        typeAtEnd(a, 1, ' mine');
        const { from } = block(a.state.doc, 2);
        a.dispatch(a.state.tr.setSelection(TextSelection.create(a.state.doc, from + 7, from + 11)));
        expect(addCommentAnchor('thread')(a.state, a.dispatch)).toBe(true);

        b.dispatch(b.state.tr.insertText('Later ', block(b.state.doc, 2).from));
        const incoming = encodeStateAsUpdate(b.doc, encodeStateVector(a.doc));
        let delivered = false;
        const deliver = () => {
          if (delivered) return;
          delivered = true;
          applyUpdate(a.doc, incoming, 'network');
        };
        if (delivery === 'dispatch') {
          const dispatch = a.view.dispatch.bind(a.view);
          a.view.dispatch = (tr) => {
            dispatch(tr);
            if (readRoomSyncChange(tr)) deliver();
          };
        }
        const localOrigins: unknown[] = [];
        const peerPositions: ReturnType<typeof toRelativeJSON>[] = [];
        a.doc.on('update', (_update, origin) => {
          if (origin !== 'network') localOrigins.push(origin);
          if (delivered) {
            const shared = expectPresent(sharedDocument(a.doc));
            const paragraph = block(shared, 2);
            peerPositions.push(
              textOf(paragraph.node).startsWith('Later ')
                ? toRelativeJSON(binding, shared, paragraph.from + 2)
                : null,
            );
          }
          if (delivery === 'provider' && origin === binding.origin) deliver();
        });
        a.runScheduled();
        sync();
        b.runScheduled();

        expectConverged(a, b);
        expect(textOf(block(a.state.doc, 2).node)).toBe('Later Second bold paragraph.');
        expect(localOrigins).toEqual([binding.origin, binding.derivedOrigin]);
        expect(peerPositions.length).toBeGreaterThan(1);
        const relative = expectPresent(peerPositions[0]);
        expect(peerPositions).toEqual(peerPositions.map(() => relative));
        undo.undo();
        expect(textOf(block(a.state.doc, 1).node)).toBe('First paragraph.');
        expect(listCommentAnchors(a.state.doc)).toMatchObject([{ thread: 'thread', text: 'bold' }]);
      } finally {
        undo.destroy();
        a.destroy();
        b.destroy();
        a.doc.destroy();
        b.doc.destroy();
      }
    },
  );

  it.each([true, false])(
    'DOCE-COLLAB-4.4 takes an update delivered synchronously during a send with manual scheduling %s',
    (manual) => {
      const local = new Doc();
      local.clientID = 1;
      const peer = new Doc();
      peer.clientID = 2;
      const a = headlessEditor(start(), { doc: local, manual, schedule: (run) => run() });
      applyUpdate(peer, encodeStateAsUpdate(local));
      const b = headlessEditor(start(), { doc: peer, manual: true });
      try {
        typeAtEnd(b, 1, ' theirs');
        const incoming = encodeStateAsUpdate(peer, encodeStateVector(local));
        const origin = getRoomSync(a.state)?.origin;
        local.on('update', (_update, from) => {
          if (from === origin) applyUpdate(local, incoming, 'network');
        });
        typeAtEnd(a, 1, ' mine');
        a.runScheduled();
        applyUpdate(peer, encodeStateAsUpdate(local, encodeStateVector(peer)), 'network');
        b.runScheduled();

        expect(textOf(block(a.state.doc, 1).node)).toBe('First paragraph. mine theirs');
        expectConverged(a, b);
      } finally {
        a.destroy();
        b.destroy();
        local.destroy();
        peer.destroy();
      }
    },
  );

  it('DOCE-COLLAB-4.4 schedules with the platform’s queueMicrotask called on its own', async () => {
    const platform = globalThis.queueMicrotask.bind(globalThis);
    // As browsers do, refuse a call with another receiver than the global object.
    vi.stubGlobal(
      'queueMicrotask',
      function (this: typeof globalThis | undefined, run: () => void) {
        if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
        platform(run);
      },
    );
    const { a, b, sync } = pair();
    typeAtEnd(a, 1, ' Scheduled.');
    sync();
    await settle();
    expect(textOf(b.state.doc)).toMatch(/Scheduled\./);
  });

  it('DOCE-COLLAB-4.4 brings a burst of shared changes in one transaction', () => {
    const { a, b, sync } = pair({ manual: true });
    for (const word of [' one', ' two', ' three']) {
      typeAtEnd(a, 1, word);
      sync();
    }
    const before = b.dispatched.length;
    b.runScheduled();
    expect(b.dispatched.length - before).toBe(1);
    expect(textOf(block(b.state.doc, 1).node)).toBe('First paragraph. one two three');
  });

  it.each([false, true])(
    'DOCE-COLLAB-4.4 keeps Select All in the bodies after shared edits (local rebase %s)',
    (local) => {
      const { a, b, sync } = pair({ manual: true }, documentWithRegions('First', 'Second'));
      a.runScheduled();
      b.runScheduled();
      a.dispatch(a.state.tr.insertText(' shared', positionOf(a.state.doc, 'First') + 5));
      sync();
      if (local) b.dispatch(b.state.tr.insertText(' local', positionOf(b.state.doc, 'Second') + 6));
      b.dispatch(
        b.state.tr.setSelection(
          TextSelection.create(b.state.doc, positionOf(b.state.doc, 'First')),
        ),
      );
      expect(selectBody(b.state, b.dispatch)).toBe(true);
      b.runScheduled();
      const { doc, selection } = b.state;
      expect(selection.ranges.map(({ $from, $to }) => doc.textBetween($from.pos, $to.pos))).toEqual(
        ['First shared', local ? 'Second local' : 'Second'],
      );
      b.dispatch(b.state.tr.deleteSelection());
      sync();
      a.runScheduled();
      expectConverged(a, b);
      expect(textOf(a.state.doc)).toBe('Header 1Footer 1Header 2Footer 2');
    },
  );

  it('DOCE-COLLAB-4.4 rebases a backwards partial selection without taking in page chrome', () => {
    const { a, b, sync } = pair({ manual: true }, documentWithRegions('First body', 'Second body'));
    a.runScheduled();
    b.runScheduled();
    a.dispatch(a.state.tr.insertText('Earlier ', positionOf(a.state.doc, 'First body')));
    sync();
    b.dispatch(b.state.tr.insertText(' later', positionOf(b.state.doc, 'Second body') + 11));
    const { doc } = b.state;
    const selected = createSectionTextSelection(
      doc.resolve(positionOf(doc, 'Second body') + 6),
      doc.resolve(positionOf(doc, 'First body') + 6),
    );
    if (!selected) throw new Error('The text crosses two section bodies.');
    b.dispatch(b.state.tr.setSelection(selected));
    b.runScheduled();
    const rebased = b.state;
    expect(rebased.selection.anchor).toBe(positionOf(rebased.doc, 'Second body') + 6);
    expect(rebased.selection.head).toBe(positionOf(rebased.doc, 'First body') + 6);
    b.dispatch(rebased.tr.insertText('new'));
    sync();
    a.runScheduled();
    expectConverged(a, b);
    expect(textOf(a.state.doc)).toBe(
      'Header 1Earlier First newFooter 1Header 2 body laterFooter 2',
    );
  });

  it('DOCE-COLLAB-4.4 moves local changes made before the burst lands after it', () => {
    const { a, b, sync } = pair({ manual: true });
    typeAtEnd(a, 1, ' from A');
    sync();
    typeAtEnd(b, 1, ' from B');
    b.dispatch(
      b.state.tr.setSelection(TextSelection.create(b.state.doc, block(b.state.doc, 1).to)),
    );
    b.runScheduled();
    expect(textOf(block(b.state.doc, 1).node)).toBe('First paragraph. from A from B');
    expect(b.state.selection.head).toBe(block(b.state.doc, 1).to);
    sync();
    a.runScheduled();
    expectConverged(a, b);
  });

  it('DOCE-COLLAB-4.4 moves changes a late view has not sent yet after the shared ones', () => {
    const { a, b, sync } = pair({ manual: true });
    b.lagging = true;
    typeAtEnd(b, 2, ' late');
    typeAtEnd(a, 2, ' early');
    sync();
    b.runScheduled();
    b.catchUp();
    expect(textOf(block(b.state.doc, 2).node)).toBe('Second bold paragraph. early late');
    sync();
    a.runScheduled();
    expectConverged(a, b);
  });
});

describe('collab sync derived writes', () => {
  // A plugin that writes in response to every change, remote ones included, as a host's might.
  const stampHeadings = new Plugin({
    appendTransaction(_transactions, _old, state) {
      const tr = state.tr;
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && node.attrs.className !== 'seen') {
          tr.setNodeAttribute(pos, 'className', 'seen');
        }
      });
      return tr.docChanged ? tr : null;
    },
  });

  it('DOCE-COLLAB-2.2 sends a change a plugin appends to a shared one as the editor’s, not to undo', async () => {
    const a = headlessEditor(start());
    const docB = new Doc();
    applyUpdate(docB, encodeStateAsUpdate(a.doc));
    const b = headlessEditor(start(), { doc: docB, plugins: [stampHeadings] });
    await settle();
    const undo = undoManagerOf(b);
    const sync = () => {
      applyUpdate(b.doc, encodeStateAsUpdate(a.doc, encodeStateVector(b.doc)), 'network');
      applyUpdate(a.doc, encodeStateAsUpdate(b.doc, encodeStateVector(a.doc)), 'network');
    };
    a.dispatch(a.state.tr.setNodeAttribute(block(a.state.doc, 0).from - 1, 'level', 2));
    sync();
    await settle();
    sync();
    await settle();
    expect(block(a.state.doc, 0).node.attrs.className).toBe('seen');
    expect(undo.canUndo()).toBe(false);
    expectConverged(a, b);
  });

  it('DOCE-COLLAB-2.2 sends a derived change the editor makes on its own off the undo stack', async () => {
    const editor = headlessEditor(start());
    await settle();
    const undo = undoManagerOf(editor);
    const heading = () => block(editor.state.doc, 0).from - 1;
    // A plugin's change dispatched on its own, marked derived, is nobody's to undo.
    editor.dispatch(markDerived(editor.state.tr.setNodeAttribute(heading(), 'className', 'seen')));
    expect(undo.canUndo()).toBe(false);
    // After the writer's own typing, undo takes back the typing and leaves the derived change.
    typeAtEnd(editor, 1, '!');
    editor.dispatch(markDerived(editor.state.tr.setNodeAttribute(heading(), 'className', 'kept')));
    undo.undo();
    await settle();
    expect(block(editor.state.doc, 0).node.attrs.className).toBe('kept');
    expect(textOf(block(editor.state.doc, 1).node)).not.toContain('!');
    expect(undo.canUndo()).toBe(false);
  });

  it('DOCE-COLLAB-2.2 DOCE-EDITING-3.3 sends nothing back for a shared change the editing plugins receive', async () => {
    const plugins = createDocumentEditing(documentSchema, { template, history: false });
    const a = headlessEditor(start(), { plugins });
    const docB = new Doc();
    applyUpdate(docB, encodeStateAsUpdate(a.doc));
    const b = headlessEditor(start(), { doc: docB, plugins });
    await settle();
    const sent: Uint8Array[] = [];
    b.doc.on('update', (update: Uint8Array, origin) => {
      if (origin !== 'network') sent.push(update);
    });
    a.dispatch(a.state.tr.split(block(a.state.doc, 1).to - 4));
    typeAtEnd(a, 2, ' and more');
    applyUpdate(b.doc, encodeStateAsUpdate(a.doc, encodeStateVector(b.doc)), 'network');
    await settle();
    expect(sent).toEqual([]);
    expect(b.state.doc.toJSON()).toEqual(a.state.doc.toJSON());
  });
});
const below = (type: Type, index: number): Type => {
  const child: unknown = type.get(index);
  return expectInstance(child, Type);
};

// Another reader's copy of an editor's shared document, with a block after the first paragraph the
// editor's schema cannot read: by default of a type it lacks, as an editor on a newer schema writes.
function newerCopy(
  editor: HeadlessEditor,
  added: AnyDelta = createDelta('hologram').insert('Seen from every side.').done(),
): Doc {
  const newer = new Doc();
  applyUpdate(newer, encodeStateAsUpdate(editor.doc));
  const blocks = below(below(below(newer.get('content'), 0), 0), 1);
  blocks.applyDelta(createDelta().retain(1).insert([added]).done());
  return newer;
}

const bringFrom = (editor: HeadlessEditor, from: Doc) => {
  applyUpdate(editor.doc, encodeStateAsUpdate(from, encodeStateVector(editor.doc)), 'network');
};

describe('collab sync on a shared document its schema cannot read', () => {
  it('DOCE-COLLAB-4.7 stops and tells of a block of a type its schema lacks', () => {
    const told: unknown[] = [];
    const editor = headlessEditor(start(), { onUnreadable: (error) => told.push(error) });
    const newer = newerCopy(editor);
    bringFrom(editor, newer);
    expect(told).toHaveLength(1);
    expect(String(told[0])).toContain('hologram');
    // Nothing the reader types reaches the shared document, which the editor no longer shows.
    const held = encodeStateAsUpdate(editor.doc);
    typeAtEnd(editor, 0, '!');
    editor.destroy();
    expect(encodeStateAsUpdate(editor.doc)).toEqual(held);
    // And nothing more comes from it, so the editor is told once.
    newer.get('content').setAttr('width', 1);
    bringFrom(editor, newer);
    expect(told).toHaveLength(1);
    expect(textOf(block(editor.state.doc, 0).node)).toBe('Title!');
  });

  it('DOCE-COLLAB-4.7 stops as it binds to a shared document its schema cannot read', () => {
    const first = headlessEditor(start());
    const newer = newerCopy(first);
    const told: unknown[] = [];
    const editor = headlessEditor(start(), {
      doc: newer,
      onUnreadable: (error) => told.push(error),
    });
    expect(told).toHaveLength(1);
    expect(newer._observers.has('afterTransaction')).toBe(false);
    const held = encodeStateAsUpdate(newer);
    typeAtEnd(editor, 0, '!');
    expect(encodeStateAsUpdate(newer)).toEqual(held);
  });

  it('DOCE-COLLAB-4.7 DOCE-SCHEMA-3.14 stops on a figure held without a size, and drops nothing', () => {
    const editor = headlessEditor(start());
    const before = editor.state.doc;
    // A figure as an editor that wrote no size would send it, with its caption.
    const unsized = createDelta('figure')
      .setAttrs({ src: 'a.png' })
      .insert([createDelta('figure_caption').done()])
      .done();
    const told: unknown[] = [];
    const reader = headlessEditor(start(), {
      doc: newerCopy(editor, unsized),
      onUnreadable: (error) => told.push(error),
    });
    expect(told).toHaveLength(1);
    expect(String(told[0])).toMatch(/width/);
    // The reader neither shows the room nor leaves the figure out of it: it sends nothing.
    const held = encodeStateAsUpdate(reader.doc);
    typeAtEnd(reader, 0, '!');
    expect(encodeStateAsUpdate(reader.doc)).toEqual(held);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('DOCE-COLLAB-4.7 throws what it cannot read when nobody is told, and stops', () => {
    const editor = headlessEditor(start());
    const newer = newerCopy(editor);
    expect(() => bringFrom(editor, newer)).toThrow(/hologram/);
    const held = encodeStateAsUpdate(editor.doc);
    typeAtEnd(editor, 0, '!');
    expect(encodeStateAsUpdate(editor.doc)).toEqual(held);
  });

  it('DOCE-COLLAB-4.1 sends edits beside characters outside the basic plane as whole characters', async () => {
    const { a, b, sync } = pair();
    // 😀 and 😁 share their first UTF-16 unit, so a diff by units would cut between the two halves.
    typeAtEnd(a, 1, ' 😀😁');
    sync();
    await settle();
    const end = block(b.state.doc, 1).to;
    b.dispatch(b.state.tr.delete(end - 2, end));
    b.dispatch(b.state.tr.insertText('😂', end - 2));
    a.dispatch(a.state.tr.insertText('👍', block(a.state.doc, 1).to - 4));
    sync();
    await settle();
    expectConverged(a, b);
    const text = block(a.state.doc, 1).node.textContent;
    expect(text.endsWith(' 👍😀😂')).toBe(true);
    expect(text).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u,
    );
    const shared = sharedDocument(b.doc)?.textContent ?? '';
    expect(shared).toContain(' 👍😀😂');
  });

  it('DOCE-COLLAB-4.1 brings a mark set on an inline embed together with its attributes to the other writer', async () => {
    const { a, b, sync } = pair();
    const reference = documentSchema.nodes.footnote_reference;
    if (!reference) throw new Error('No footnote markers in the schema.');
    const marker = reference.create({ footnoteId: 'note-1' });
    const insertion = markType('insertion').create({ dataId: 'suggested' });
    // A paragraph of text marked as an insertion, then the marker, which takes the same mark later.
    const { from, to } = block(a.state.doc, 1);
    const content = [documentSchema.text('Cites', [insertion]), marker, documentSchema.text(' on')];
    a.dispatch(a.state.tr.replaceWith(from, to, content));
    sync();
    await settle();
    // The mark and a new id in one change, as suggesting gives a marker typed by its writer.
    a.dispatch(
      a.state.tr.addMark(from + 5, from + 6, insertion).setNodeAttribute(from + 5, 'dataId', 'm-2'),
    );
    sync();
    await settle();
    expectConverged(a, b);
    const held: Node[] = [];
    b.state.doc.descendants((node) => {
      if (node.type === reference) held.push(node);
      return true;
    });
    expect(held).toHaveLength(1);
    expect(held[0]?.marks.map((mark) => mark.type.name)).toEqual(['insertion']);
  });

  it('DOCE-COLLAB-4.1 brings a paragraph inserted whole with a marked inline embed to the other writer with its mark', async () => {
    const { a, b, sync } = pair();
    const embed = documentSchema.nodes.embed_inline;
    const paragraph = documentSchema.nodes.paragraph;
    if (!embed || !paragraph) throw new Error('No inline embeds in the schema.');
    const insertion = markType('insertion').create({ dataId: 'suggested' });
    const cell = embed.create(
      { id: 'e0000003', kind: 'cell', source: 'book!D4', snapshot: 'r1', text: '7' },
      null,
      [insertion],
    );
    const { to } = block(a.state.doc, 1);
    a.dispatch(
      a.state.tr.insert(
        to + 1,
        paragraph.create(null, [documentSchema.text('New ', [insertion]), cell]),
      ),
    );
    sync();
    await settle();
    expectConverged(a, b);
    const marks: string[] = [];
    b.state.doc.descendants((node) => {
      if (node.type === embed) marks.push(...node.marks.map((mark) => mark.type.name));
      return true;
    });
    expect(marks).toEqual(['insertion']);
  });
});
