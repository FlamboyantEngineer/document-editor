import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState, Plugin, Selection, TextSelection, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { addCommentAnchor, listCommentAnchors, setCommentState } from '../engine/comments.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import { selectBody } from '../engine/editing-commands.js';
import { createEmptySectionRemoval } from '../engine/section-insertion.js';
import { isRemoteTransaction } from '../engine/transaction-kind.js';
import { redoCommand, undoCommand } from '../engine/undo-commands.js';
import type { DocumentFile } from '../model/index.js';
import { createRoomSync, readRoomSyncChange } from './sync.js';
import { createRoomUndo } from './undo.js';
import { undoKeptCount } from './undo-kept.js';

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
      ],
    },
  ],
};

function paragraphEnd(doc: Node, n: number): number {
  let found = -1;
  let index = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (index === n) found = pos + node.nodeSize - 1;
    index += 1;
    return false;
  });
  if (found < 0) throw new Error(`No textblock ${String(n)}.`);
  return found;
}

const type = (editor: HeadlessEditor, n: number, text: string) => {
  editor.dispatch(editor.state.tr.insertText(text, paragraphEnd(editor.state.doc, n)));
};

const run = (editor: HeadlessEditor, command: typeof undoCommand) =>
  command(editor.state, (tr) => editor.dispatch(tr));

const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });
const undo = () => createRoomUndo({ captureTimeout: 0 });

/** Two editors, each with its own undo, on two Yjs documents that exchange updates on `sync`. */
function pair(
  plugins: { a?: readonly Plugin[]; b?: readonly Plugin[] } = {},
  content = readFixture(FILE),
) {
  const a = headlessEditor(content, { plugins: [...(plugins.a ?? []), undo()] });
  const docB = new Doc();
  applyUpdate(docB, encodeStateAsUpdate(a.doc));
  const b = headlessEditor(content, {
    doc: docB,
    plugins: [...(plugins.b ?? []), undo()],
  });
  const sync = async () => {
    applyUpdate(b.doc, encodeStateAsUpdate(a.doc, encodeStateVector(b.doc)), 'network');
    applyUpdate(a.doc, encodeStateAsUpdate(b.doc, encodeStateVector(a.doc)), 'network');
    await settle();
  };
  return { a, b, sync };
}

const text = (editor: HeadlessEditor) => editor.state.doc.textContent;

const template = () => ({
  id: 'memo',
  formatVersion: 1 as const,
  sections: [{ name: 'middle', insertable: true }],
});
const plugins = () => [
  ...createDocumentEditing(documentSchema, { template, history: false }),
  createEmptySectionRemoval({ template }),
];

describe('shared document undo', () => {
  it('DOCE-COLLAB-6.3 undoes only the writer’s own change, keeping another’s', async () => {
    const { a, b, sync } = pair();
    await sync();
    type(a, 1, ' From A.');
    type(b, 0, ' from B');
    await sync();
    expect(text(a)).toBe('Title from BFirst paragraph. From A.');

    expect(run(a, undoCommand)).toBe(true);
    const tr = a.dispatched.at(-1);
    expect(tr && readRoomSyncChange(tr)?.kind).toBe('undo');
    expect(tr && isRemoteTransaction(tr)).toBe(false);
    await sync();
    expect(text(a)).toBe('Title from BFirst paragraph.');
    expect(text(b)).toBe('Title from BFirst paragraph.');
    expect(sharedDocument(b.doc)?.toJSON()).toEqual(b.state.doc.toJSON());
  });

  it('DOCE-COLLAB-6.11 reports unavailable history on execution and keeps queries silent', () => {
    const refusals: string[] = [];
    const plugin = createRoomUndo({
      onUnavailable: (direction, reason) => {
        refusals.push(direction + ' ' + reason);
      },
    });
    const a = headlessEditor(readFixture(FILE), { plugins: [plugin] });
    expect(undoCommand(a.state)).toBe(false);
    expect(run(a, redoCommand)).toBe(false);
    type(a, 1, ' change');
    expect(undoCommand(a.state)).toBe(true);
    const before = a.state.doc;
    a.destroy();
    expect(undoCommand(a.state)).toBe(false);
    expect(run(a, undoCommand)).toBe(false);
    expect(undoCommand(a.state, a.dispatch, a.view)).toBe(false);
    expect(a.state.doc).toBe(before);
    expect(refusals).toEqual(['redo history', 'undo unbound', 'undo unbound']);
  });

  it.each([true, false])(
    'DOCE-COLLAB-6.11 keeps a later heading level and undoes only independent fields, same field %s',
    async (same) => {
      const { a, b, sync } = pair();
      const at = positionOf(a.state.doc, 'Title') - 1;
      const title = a.state.doc.nodeAt(at);
      if (!title) throw new Error('Missing title');
      a.dispatch(
        a.state.tr.setNodeMarkup(at, undefined, { ...title.attrs, level: 2, numbered: false }),
      );
      await sync();
      b.dispatch(b.state.tr.setNodeAttribute(at, same ? 'level' : 'className', same ? 3 : 'other'));
      type(b, 0, ' changed');
      await sync();
      expect(run(a, undoCommand)).toBe(true);
      await sync();
      const kept = { level: same ? 3 : 1, numbered: true, className: same ? '' : 'other' };
      for (const editor of [a, b]) {
        expect(editor.state.doc.nodeAt(at)?.attrs).toMatchObject(kept);
        expect(text(editor)).toContain('Title changed');
      }
      expect(undoKeptCount(a.state)).toBe(same ? 1 : 0);
      expect(run(a, redoCommand)).toBe(true);
      await sync();
      expect(b.state.doc.nodeAt(at)?.attrs).toMatchObject({
        ...kept,
        numbered: false,
        level: same ? 3 : 2,
      });
      expect(run(a, undoCommand)).toBe(true);
      await sync();
      expect(b.state.doc.nodeAt(at)?.attrs).toMatchObject(kept);
      expect(text(b)).toContain('Title changed');
    },
  );

  it('DOCE-COLLAB-6.11 redoes an independent field while keeping a newer heading level', async () => {
    const { a, b, sync } = pair();
    const at = positionOf(a.state.doc, 'Title') - 1;
    const title = a.state.doc.nodeAt(at);
    if (!title) throw new Error('Missing title');
    a.dispatch(
      a.state.tr.setNodeMarkup(at, undefined, { ...title.attrs, level: 2, numbered: false }),
    );
    await sync();
    expect(run(a, undoCommand)).toBe(true);
    await sync();
    b.dispatch(b.state.tr.setNodeAttribute(at, 'level', 3));
    await sync();
    expect(run(a, redoCommand)).toBe(true);
    await sync();
    expect(undoKeptCount(a.state)).toBe(1);
    for (const editor of [a, b]) {
      expect(editor.state.doc.nodeAt(at)?.attrs).toMatchObject({ level: 3, numbered: false });
    }
  });

  it.each([2, 1])(
    'DOCE-COLLAB-6.11 retains a peer heading choice of %s and reverses the independent class',
    async (level) => {
      const { a, b, sync } = pair();
      const at = positionOf(a.state.doc, 'First') - 1;
      const first = a.state.doc.nodeAt(at);
      const heading = a.state.schema.nodes.heading;
      if (!first || !heading) throw new Error('Missing heading or paragraph');
      a.dispatch(
        a.state.tr.setNodeMarkup(at, heading, { ...first.attrs, level: 1, className: 'banner' }),
      );
      await sync();
      b.dispatch(b.state.tr.setNodeAttribute(at, 'level', 2));
      await sync();
      if (level === 1) {
        b.dispatch(b.state.tr.setNodeAttribute(at, 'level', 1));
        await sync();
      }
      expect(run(a, undoCommand)).toBe(true);
      await sync();
      for (const editor of [a, b]) {
        const block = editor.state.doc.nodeAt(at);
        expect(block?.type.name).toBe('heading');
        expect(block?.attrs).toMatchObject({ level, className: '' });
      }
      expect(undoKeptCount(a.state)).toBe(1);
    },
  );

  it('DOCE-COMMENTS-2.42 undoes the writer’s edits in a room, never their threads’ anchors', async () => {
    const { a, sync } = pair();
    await sync();
    type(a, 1, ' More.');
    const end = paragraphEnd(a.state.doc, 0);
    a.dispatch(a.state.tr.setSelection(TextSelection.create(a.state.doc, end - 5, end)));
    expect(addCommentAnchor('t1')(a.state, a.dispatch)).toBe(true);
    expect(setCommentState('t1', 'resolved')(a.state, a.dispatch)).toBe(true);
    await sync();
    expect(run(a, undoCommand)).toBe(true);
    await sync();
    expect(text(a)).toBe('TitleFirst paragraph.');
    expect(listCommentAnchors(a.state.doc)).toMatchObject([
      { thread: 't1', state: 'resolved', text: 'Title' },
    ]);
    expect(run(a, undoCommand)).toBe(false);
  });

  it('DOCE-COMMENTS-2.42 keeps a thread action queued behind unsent typing out of the room undo', async () => {
    const { a, b, sync } = pair();
    await sync();
    type(b, 0, ' from B');
    // Grace's change reaches Ada and waits for the flush: Ada's typing and thread action queue.
    applyUpdate(a.doc, encodeStateAsUpdate(b.doc, encodeStateVector(a.doc)), 'network');
    type(a, 1, ' More.');
    const end = paragraphEnd(a.state.doc, 0);
    a.dispatch(a.state.tr.setSelection(TextSelection.create(a.state.doc, end - 5, end)));
    expect(addCommentAnchor('t1')(a.state, a.dispatch)).toBe(true);
    expect(setCommentState('t1', 'resolved')(a.state, a.dispatch)).toBe(true);
    await sync();
    expect(text(a)).toBe('Title from BFirst paragraph. More.');
    expect(run(a, undoCommand)).toBe(true);
    await sync();
    expect(text(a)).toBe('Title from BFirst paragraph.');
    expect(text(b)).toBe('Title from BFirst paragraph.');
    for (const editor of [a, b])
      expect(listCommentAnchors(editor.state.doc)).toMatchObject([
        { thread: 't1', state: 'resolved', text: 'Title' },
      ]);
  });

  it.each(['Select All', 'backward range'])(
    'DOCE-COLLAB-6.3 keeps optional sections on both peers through room undo and redo of a %s replacement',
    async (scope) => {
      const doc = documentWithRegions('Left body', 'Middle body', 'Right body');
      const content = EditorState.create({ doc }).tr.setNodeAttribute(
        doc.child(0).nodeSize,
        'sectionName',
        'middle',
      ).doc;
      const { a, b, sync } = pair({ a: plugins(), b: plugins() }, content);
      await sync();
      const before = a.state.doc;
      const head = positionOf(before, 'Left body') + 4;
      const anchor = scope === 'Select All' ? head : positionOf(before, 'Right body') + 5;
      a.dispatch(a.state.tr.setSelection(TextSelection.create(before, anchor, head)));
      if (scope === 'Select All') expect(selectBody(a.state, a.dispatch)).toBe(true);
      a.dispatch(a.state.tr.insertText('X'));
      await sync();
      const replaced = a.state.doc;
      expect(replaced.childCount).toBe(3);
      const middle = replaced.child(1).child(0).child(1);
      expect(middle.textBetween(0, middle.content.size)).toBe('');
      expect(b.state.doc.eq(replaced)).toBe(true);
      expect(undoCommand(a.state, a.dispatch, a.view)).toBe(true);
      await sync();
      expect(a.state.selection.empty).toBe(true);
      expect(a.state.doc.eq(before)).toBe(true);
      expect(b.state.doc.eq(before)).toBe(true);
      expect(redoCommand(a.state, a.dispatch, a.view)).toBe(true);
      await sync();
      expect(a.state.doc.childCount).toBe(3);
      expect(a.state.doc.eq(replaced)).toBe(true);
      expect(b.state.doc.eq(replaced)).toBe(true);
    },
  );

  it('DOCE-COLLAB-6.3 has nothing to undo after only another writer’s changes', async () => {
    const { a, b, sync } = pair();
    await sync();
    type(b, 1, ' From B.');
    await sync();
    expect(text(a)).toMatch(/From B\./);
    expect(undoCommand(a.state)).toBe(false);
    expect(run(a, undoCommand)).toBe(false);
    expect(text(a)).toMatch(/From B\./);
  });

  it('DOCE-COLLAB-6.3 redoes an undone change', async () => {
    const { a, b, sync } = pair();
    await sync();
    type(a, 1, ' Again.');
    expect(redoCommand(a.state)).toBe(false);
    run(a, undoCommand);
    expect(redoCommand(a.state)).toBe(true);
    run(a, redoCommand);
    await sync();
    expect(text(b)).toMatch(/Again\.$/);
  });

  it('DOCE-COLLAB-6.3 leaves a write a plugin derives from another’s change out of undo', async () => {
    // Marks each heading it receives from another writer, as a plugin that derives writes does.
    const stamp = new Plugin({
      appendTransaction(transactions, _old, state) {
        if (!transactions.some((each) => isRemoteTransaction(each))) return null;
        const tr = state.tr;
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'heading' && node.attrs.className !== 'seen')
            tr.setNodeAttribute(pos, 'className', 'seen');
        });
        return tr.docChanged ? tr : null;
      },
    });
    const { a, b, sync } = pair({ b: [stamp] });
    await sync();
    type(a, 0, ' changed');
    await sync();
    await sync();
    expect(text(b)).toMatch(/Title changed/);
    expect(undoCommand(b.state)).toBe(false);
  });

  it('DOCE-COLLAB-6.3 runs from the editing keys with the editing history off', async () => {
    const editing = createDocumentEditing(documentSchema, { history: false });
    const { a, sync } = pair({ a: editing });
    await sync();
    type(a, 1, ' Keyed.');
    const handled = a.state.plugins.some((plugin) =>
      plugin.props.handleKeyDown?.call(
        plugin,
        a.view,
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }),
      ),
    );
    expect(handled).toBe(true);
    expect(text(a)).not.toMatch(/Keyed\./);
  });

  it('DOCE-COLLAB-6.3 keeps what there is to undo when the state takes other plugins', () => {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: readFixture(FILE),
        plugins: [createRoomSync({ doc: new Doc() }), createRoomUndo({ captureTimeout: 0 })],
      }),
    });
    view.dispatch(view.state.tr.insertText(' Once.', paragraphEnd(view.state.doc, 1)));
    // The paged layout starts and stops by reconfiguring the state, which starts every plugin
    // view again.
    view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, new Plugin({})] }));
    expect(undoCommand(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.dom).not.toHaveTextContent(/Once\./);
    expect(redoCommand(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.dom).toHaveTextContent(/Once\./);
    view.destroy();
  });

  it('DOCE-COLLAB-6.3 tracks new edits after replacing the sync plugin on the same room', () => {
    const doc = new Doc();
    const undo = createRoomUndo({ captureTimeout: 0 });
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: readFixture(FILE),
        plugins: [createRoomSync({ doc }), undo],
      }),
    });
    const insert = (text: string) =>
      view.dispatch(view.state.tr.insertText(text, paragraphEnd(view.state.doc, 1)));
    try {
      insert(' one');
      view.updateState(view.state.reconfigure({ plugins: [createRoomSync({ doc }), undo] }));
      insert(' two');
      expect(undoCommand(view.state, (tr) => view.dispatch(tr))).toBe(true);
      expect(view.dom).toHaveTextContent('paragraph. one');
      expect(view.dom).not.toHaveTextContent(' two');
      expect(undoCommand(view.state, (tr) => view.dispatch(tr))).toBe(true);
      expect(view.dom).not.toHaveTextContent(' one');
    } finally {
      view.destroy();
      doc.destroy();
    }
  });

  it('DOCE-EDITING-2.11 puts the caret at what an undo or a redo changed, and scrolls to it', () => {
    const scrolled: number[] = [];
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: readFixture(FILE),
        plugins: [createRoomSync({ doc: new Doc() }), createRoomUndo({ captureTimeout: 0 })],
      }),
    });
    const dispatch = (tr: Transaction) => {
      if (tr.scrolledIntoView) scrolled.push(tr.selection.head);
      view.dispatch(tr);
    };
    const end = paragraphEnd(view.state.doc, 1);
    view.dispatch(view.state.tr.insertText(' Once.', end));
    view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)));
    expect(undoCommand(view.state, dispatch, view)).toBe(true);
    expect(view.state.selection.head).toBe(end);
    view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)));
    expect(redoCommand(view.state, dispatch, view)).toBe(true);
    expect(view.state.selection.head).toBe(end + ' Once.'.length);
    expect(scrolled).toEqual([end, end + ' Once.'.length]);
    view.destroy();
  });

  it('DOCE-COLLAB-6.3 keeps one view at a time and stays out of the paged layout’s state', async () => {
    const { a, sync } = pair();
    await sync();
    // The pair runs each editor's undo plugin just before its sync plugin, which comes last.
    const plugin = a.state.plugins.at(-2);
    expect(plugin?.spec.measured).toBe(false);
    // A second view, which the paged layout's state should not have given it, stays inert.
    plugin?.spec.view?.(a.view);
    type(a, 1, ' Once.');
    run(a, undoCommand);
    expect(text(a)).not.toMatch(/Once\./);
    expect(run(a, undoCommand)).toBe(false);
  });
});
