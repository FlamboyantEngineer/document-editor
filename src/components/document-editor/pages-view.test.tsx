import { render } from '@testing-library/react';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { PagesView } from './pages-view.js';

function stateOf(text: string) {
  const paragraph = documentSchema.nodes.paragraph?.create(null, documentSchema.text(text));
  const content = documentSchema.nodes.doc?.createAndFill(null, paragraph);
  if (!content) throw new Error('The schema has no paragraph.');
  return EditorState.create({ doc: content });
}

const caretAt = (state: EditorState, pos: number) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));

describe('PagesView', () => {
  it('DOCE-PAGINATION-7.25 keeps a caret the pages sent when told of an older state of the projection', () => {
    const opened = stateOf('alpha beta gamma');
    // The view sent a caret after "beta ", then one before "alpha", from two keys; React still
    // renders the projection state of the first one when the second has reached the projection.
    const first = caretAt(opened, 12);
    const second = caretAt(first, 1);
    let latest = opened;
    // The pages show one document, the same as the canonical state's.
    const projection = {
      get projection() {
        return latest;
      },
      receive: () => undefined,
    };
    const views: EditorView[] = [];
    const props = {
      events: { afterCommit: (view: EditorView) => views.push(view) },
      viewProps: {},
      attributes: {},
      drawing: {},
    };
    const listeners = new Set<(state: EditorState) => void>();
    const onState = (listener: (state: EditorState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const { unmount } = render(<PagesView paged={{ projection, onState }} {...props} />);
    latest = second;
    // The pages are told of the first key's state after the second has reached the projection.
    for (const listener of listeners) listener(first);
    const view = views.at(-1);
    expect(view?.state.selection.head).toBe(1);
    unmount();
  });
});

// The browser's report of input waiting for the page, as a test sets it.
const waiting = { now: false };
Object.defineProperty(window.navigator, 'scheduling', {
  configurable: true,
  value: { isInputPending: () => waiting.now },
});

afterEach(() => {
  waiting.now = false;
});

// Pages over a projection that takes each transaction as it comes, and what the view told.
function typedPages(text: string) {
  let latest = caretAt(stateOf(text), text.length + 1);
  const projection = {
    get projection() {
      return latest;
    },
    receive: (tr: Transaction) => {
      latest = latest.apply(tr);
    },
  };
  const told = { views: [] as EditorView[], updates: [] as EditorState[] };
  const events = {
    afterCommit: (view: EditorView) => told.views.push(view),
    onUpdated: (_view: EditorView, before: EditorState) => told.updates.push(before),
  };
  const { unmount } = render(
    <PagesView
      paged={{ projection, onState: () => () => undefined }}
      events={events}
      viewProps={{}}
      attributes={{}}
      drawing={{}}
    />,
  );
  const view = () => {
    const shown = told.views.at(-1);
    if (!shown) throw new Error('The pages drew nothing.');
    return shown;
  };
  const type = (data: string) =>
    view().dom.dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'insertText', data, cancelable: true }),
    );
  return { view, type, told, unmount, latest: () => latest };
}

describe('PagesView with keys waiting', () => {
  it('DOCE-EDITOR-1.8 leaves noncancelable input to the browser and ignores typing in a read-only view', () => {
    const pages = typedPages('alpha');
    const view = pages.view();
    const original = pages.latest().doc;
    view.dom.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'x' }));
    expect(pages.latest().doc).toBe(original);
    view.setProps({ editable: () => false });
    pages.type('y');
    expect(pages.latest().doc).toBe(original);
    expect(pages.told.updates).toEqual([]);
    pages.unmount();
  });

  it('DOCE-EDITOR-1.11 takes each typed key while more wait and draws them once', () => {
    const pages = typedPages('alpha');
    const opened = pages.view().state;
    waiting.now = true;
    for (const data of 'xyz') pages.type(data);
    // Each key acted on the one before; none is drawn yet.
    const { doc } = pages.view().state;
    expect(doc.textBetween(0, doc.content.size)).toBe('alphaxyz');
    expect(pages.view().dom).toHaveTextContent(/^alpha$/);
    expect(pages.told.updates).toEqual([]);
    waiting.now = false;
    pages.type('!');
    expect(pages.view().dom).toHaveTextContent(/^alphaxyz!$/);
    expect(pages.view().state).toBe(pages.latest());
    // Told once, from the state drawn before the keys.
    expect(pages.told.updates).toEqual([opened]);
    pages.unmount();
  });

  it('DOCE-EDITOR-1.11 draws the keys taken before any other key acts, and once the keys are done', async () => {
    const pages = typedPages('alpha');
    waiting.now = true;
    pages.type('x');
    pages.view().dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true }));
    expect(pages.view().dom).toHaveTextContent(/^alpha$/);
    pages
      .view()
      .dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(pages.view().dom).toHaveTextContent(/^alphax$/);
    pages.type('y');
    expect(pages.view().dom).toHaveTextContent(/^alphax$/);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(pages.view().dom).toHaveTextContent(/^alphaxy$/);
    expect(pages.view().state).toBe(pages.latest());
    pages.unmount();
  });

  it('DOCE-EDITOR-1.11 draws every key at once while no input waits', () => {
    const pages = typedPages('alpha');
    for (const data of 'xy') {
      pages.type(data);
      expect(pages.view().state).toBe(pages.latest());
    }
    expect(pages.view().dom).toHaveTextContent(/^alphaxy$/);
    expect(pages.told.updates).toHaveLength(2);
    pages.unmount();
  });
});
