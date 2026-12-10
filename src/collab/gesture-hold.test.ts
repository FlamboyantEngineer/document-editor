import { applyUpdate, Doc } from '@y/y';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { headlessEditor, readFixture } from '../../test/collab-fixtures.js';
import { appendElement } from '../../test/elements.js';
import type { DocumentFile } from '../model/index.js';
import type { JsonValue } from '../utils/value-guards.js';
import { holdDuringGestures } from './gesture-hold.js';
import { createRoomSync } from './sync.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: 'Text' }] },
      ],
    },
  ],
};

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// A reader's view on the page and another writer's headless editor, sharing one room at once.
function room() {
  const readerDoc = new Doc();
  const writerDoc = new Doc();
  readerDoc.on('update', (update: Uint8Array, origin: JsonValue) => {
    if (origin !== 'network') applyUpdate(writerDoc, update, 'network');
  });
  writerDoc.on('update', (update: Uint8Array, origin: JsonValue) => {
    if (origin !== 'network') applyUpdate(readerDoc, update, 'network');
  });
  const host = appendElement(document.body, 'div');
  const view = new EditorView(host, {
    state: EditorState.create({
      doc: readFixture(FILE),
      plugins: [createRoomSync({ doc: readerDoc })],
    }),
  });
  const writer = headlessEditor(readFixture(FILE), { doc: writerDoc });
  cleanups.push(() => {
    view.destroy();
    writer.destroy();
    host.remove();
  });
  const writerTypes = (text: string) => {
    writer.dispatch(writer.state.tr.insertText(text, 1));
  };
  return {
    view,
    writerTypes,
    text: () => view.state.doc.textContent,
    otherText: () => writer.state.doc.textContent,
  };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function appendToParagraph(view: EditorView, text: string) {
  let end = 0;
  view.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent) end = pos + node.nodeSize - 1;
  });
  view.dispatch(view.state.tr.insertText(text, end));
}

async function composeWhileReceiving() {
  const opened = room();
  const { view, writerTypes } = opened;
  await settle();
  view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  writerTypes('Remote ');
  await settle();
  appendToParagraph(view, ' local');
  view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  return opened;
}

describe('the others’ changes during a gesture', () => {
  it('DOCE-COLLAB-4.4 keeps a held local edit when the editor view is closed', async () => {
    const { view, text, otherText } = await composeWhileReceiving();
    expect(text()).toBe('Text local');
    view.destroy();
    await settle();
    expect(otherText()).toBe('Remote Text local');
  });

  it('DOCE-COLLAB-4.4 DOCE-SESSION-3.11 leaves a replacement room to its own binding', async () => {
    const { view, text, otherText } = await composeWhileReceiving();
    const replacement = headlessEditor(readFixture(FILE));
    cleanups.push(() => replacement.destroy());
    appendToParagraph(replacement.view, ' replacement');
    expect(text()).toBe('Text local');
    view.updateState(
      EditorState.create({
        doc: replacement.state.doc,
        plugins: [createRoomSync({ doc: replacement.doc })],
      }),
    );
    appendToParagraph(view, ' current');
    await settle();
    expect(text()).toBe('Text replacement current');
    expect(replacement.state.doc.textBetween(0, replacement.state.doc.content.size)).toBe(
      'Text replacement current',
    );
    expect(otherText()).toBe('Remote Text');
  });

  it('DOCE-COLLAB-4.4 leaves both rooms alone when dispatch switches the view during a replay', async () => {
    const { view, writerTypes, text, otherText } = room();
    const replacement = headlessEditor(readFixture(FILE));
    cleanups.push(() => replacement.destroy());
    appendToParagraph(replacement.view, ' replacement');
    const state = EditorState.create({
      doc: replacement.state.doc,
      plugins: [createRoomSync({ doc: replacement.doc })],
    });
    view.setProps({ dispatchTransaction: () => view.updateState(state) });
    writerTypes('Remote ');
    await settle();

    expect(text()).toBe('Text replacement');
    expect(replacement.state.doc.eq(state.doc)).toBe(true);
    expect(otherText()).toBe('Remote Text');
  });

  it('DOCE-COLLAB-2.3 holds them while the pointer is pressed in the content and applies them on release', async () => {
    const { view, writerTypes, text } = room();
    await settle();
    writerTypes('A');
    await settle();
    expect(text()).toBe('AText');
    view.dom.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    writerTypes('B');
    writerTypes('C');
    await settle();
    expect(text()).toBe('AText');
    document.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await vi.waitFor(() => expect(text()).toBe('CBAText'));
  });

  it('DOCE-COLLAB-2.3 holds them through a composition and a drag', async () => {
    const { view, writerTypes, text } = room();
    await settle();
    view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    writerTypes('X');
    await settle();
    expect(text()).toBe('Text');
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await vi.waitFor(() => expect(text()).toBe('XText'));
    view.dom.dispatchEvent(new Event('dragstart', { bubbles: true }));
    writerTypes('Y');
    await settle();
    expect(text()).toBe('XText');
    document.dispatchEvent(new Event('drop', { bubbles: true }));
    await vi.waitFor(() => expect(text()).toBe('YXText'));
  });

  it('DOCE-COLLAB-2.3 stops holding once a gesture outlasts its limit', () => {
    vi.useFakeTimers();
    try {
      const host = appendElement(document.body, 'div');
      const view = new EditorView(host, { state: EditorState.create({ doc: readFixture(FILE) }) });
      const onRelease = vi.fn();
      const hold = holdDuringGestures(view, onRelease, 1000);
      expect(hold.held()).toBe(false);
      view.dom.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(hold.held()).toBe(true);
      vi.advanceTimersByTime(1001);
      expect(hold.held()).toBe(false);
      expect(onRelease).toHaveBeenCalled();
      hold.destroy();
      view.destroy();
      host.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});
