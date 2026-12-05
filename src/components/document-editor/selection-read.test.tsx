import { act, render } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { expectPresent } from '../../../test/narrowing.js';
import type { PagedProjection } from '../../pagination/index.js';
import { PagesView } from './pages-view.js';
import { hideFromSelectionRead } from './selection-read.js';

// jsdom has no `contentEditable` property; a browser's reads the attribute, which is what React's
// selection read decides by. The tests give jsdom the browser's.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'contentEditable', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('contenteditable') ?? 'inherit';
    },
    set(this: HTMLElement, value: string) {
      this.setAttribute('contenteditable', value);
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'contentEditable');
});

function stateOf(text: string) {
  const paragraph = documentSchema.nodes.paragraph?.create(null, documentSchema.text(text));
  const content = documentSchema.nodes.doc?.createAndFill(null, paragraph);
  if (!content) throw new Error('The schema has no paragraph.');
  const state = EditorState.create({ doc: content });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4)));
}

// A projection that takes no other state.
const NO_STATES = () => () => undefined;

// The pages' view of a fixed state, telling the test its view once mounted.
function Pages({ onView }: { onView: (view: EditorView) => void }) {
  const [state] = useState(() => stateOf('alpha beta gamma'));
  const [projection] = useState(
    () => ({ projection: state, receive: () => undefined }) as unknown as PagedProjection,
  );
  return (
    <PagesView
      paged={{ projection, onState: NO_STATES, update: () => undefined }}
      events={{ onMounted: onView }}
      viewProps={{}}
      attributes={{}}
      drawing={{}}
    />
  );
}

// Counts the reads of an element's first child, which React's walk of its nodes starts with.
function countFirstChildReads(element: Element) {
  const read = Object.getOwnPropertyDescriptor(Node.prototype, 'firstChild')?.get;
  const counted = { reads: 0 };
  Object.defineProperty(element, 'firstChild', {
    configurable: true,
    get(this: Node) {
      counted.reads += 1;
      return read?.call(this) as ChildNode | null;
    },
  });
  return counted;
}

// A value the test changes from outside React, which the components below read.
function signal() {
  let value = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bump() {
      value += 1;
      for (const listener of listeners) listener();
    },
  };
}
type Signal = ReturnType<typeof signal>;
const useSignal = (source: Signal) => useSyncExternalStore(source.subscribe, source.read);

// A small component beside the editor: a change of its signal is a commit of its own.
function Beside({ source }: { source: Signal }) {
  return <output>{useSignal(source)}</output>;
}

describe('the selection React reads before a commit', () => {
  it('DOCE-EDITOR-1.10 walks a focused editable element on every commit, which is what the pages hide from', () => {
    const source = signal();
    render(
      <>
        <Beside source={source} />
        <div contentEditable suppressContentEditableWarning>
          <p>alpha beta gamma</p>
        </div>
      </>,
    );
    const editable = document.querySelector<HTMLElement>('[contenteditable]');
    editable?.focus();
    const counted = countFirstChildReads(expectPresent(editable));
    act(() => source.bump());
    // A React release that stops this walk leaves the hiding with nothing to do: this fails first.
    expect(counted.reads).toBeGreaterThan(0);
  });

  it('DOCE-EDITOR-1.10 reads none of the pages’ nodes in a commit while the document has focus', () => {
    let view: EditorView | null = null;
    const source = signal();
    render(
      <>
        <Beside source={source} />
        <Pages onView={(shown) => (view = shown)} />
      </>,
    );
    const shown = view as unknown as EditorView;
    shown.focus();
    expect(shown.dom).toHaveAttribute('contenteditable', 'true');
    const counted = countFirstChildReads(shown.dom);
    act(() => source.bump());
    expect(counted.reads).toBe(0);
    expect(shown.hasFocus()).toBe(true);
  });

  it('DOCE-EDITOR-1.10 gives the document focus back after a commit that moved its element, with the caret ProseMirror holds', () => {
    let view: EditorView | null = null;
    const source = signal();
    function Moving({ pages }: { pages: ReactNode }) {
      const first = useSignal(source) % 2 === 0;
      const parts = [<p key="note">Note</p>, <div key="pages">{pages}</div>];
      return <>{first ? parts : [...parts].reverse()}</>;
    }
    render(<Moving pages={<Pages onView={(shown) => (view = shown)} />} />);
    const shown = view as unknown as EditorView;
    shown.focus();
    act(() => source.bump());
    expect(shown.dom).toHaveFocus();
    expect(shown.state.selection.head).toBe(4);
    expect(shown.dom.contentEditable).toBe('inherit');
  });

  it('DOCE-EDITOR-1.10 passes writes of the property to the element and stops hiding when asked', () => {
    const element = document.createElement('div');
    element.setAttribute('contenteditable', 'true');
    const show = hideFromSelectionRead(element);
    expect(element.contentEditable).toBe('inherit');
    element.contentEditable = 'false';
    expect(element).toHaveAttribute('contenteditable', 'false');
    show();
    expect(element.contentEditable).toBe('false');
  });
});
