import { findNextZoomLevel } from '@flamboyantengineer/ui-components/zoom-control';
import { act, render } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { madeUpBackspace, madeUpEnter } from '../../../test/made-up-keys.js';
import { expectPresent } from '../../../test/narrowing.js';
import { TEST_FONTS } from '../../../test/served-fonts.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import { ZOOM_LEVELS } from './document-status-bar.js';

// The editor's own key handlers on the key events ProseMirror makes up from a change of the text
// (DOCE-EDITOR-6.41): the unformatted paste, the editor's keys, the footnote keys and the zoom keys
// take them as plain keys, and Enter and Backspace act.

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'article',
  page: { size: 'A4', margins: { top: '24px', right: '24px', bottom: '24px', left: '24px' } },
};

// Two paragraphs, the caret in the first's middle.
function initial() {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'One two' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Three' }] },
          ],
        },
      ],
    },
    documentSchema,
  ).doc;
  // The zoom keys, unbound by default, bound to Enter and Backspace.
  const shortcuts = { 'zoom-in': 'Enter', 'zoom-out': 'Backspace' } as const;
  const state = EditorState.create({
    doc,
    plugins: createDocumentEditing(documentSchema, { shortcuts }),
  });
  let first = 0;
  doc.descendants((node, pos) => {
    if (!first && node.isTextblock) first = pos + 1;
    return !first;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, first + 4)));
}

// What the editor told the test: its view once mounted, and each zoom its keys asked for.
interface Mounted {
  view: EditorView | null;
  zoomed: number[];
}

const mounted: Mounted = { view: null, zoomed: [] };

function Harness() {
  const [state, setState] = useState(initial);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
      host={{ fonts: TEST_FONTS }}
      onZoomChange={(zoom) => mounted.zoomed.push(zoom)}
      events={{
        onMounted: (view) => {
          mounted.view = view;
        },
      }}
    />
  );
}

installEditorDom();

// Errors a handler threw from a listener of the page, which the browser reports to the window.
const thrown: unknown[] = [];
const keep = (event: ErrorEvent) => {
  thrown.push(event.error);
  event.preventDefault();
};
beforeEach(() => {
  thrown.length = 0;
  mounted.view = null;
  mounted.zoomed = [];
  window.addEventListener('error', keep);
});
afterEach(() => window.removeEventListener('error', keep));

const texts = (view: EditorView) => {
  const found: string[] = [];
  view.state.doc.descendants((node) => {
    if (node.isTextblock) found.push(node.textContent);
    return !node.isTextblock;
  });
  return found;
};

describe("the editor's keys on keys ProseMirror makes up", () => {
  it('DOCE-EDITOR-6.41 runs every key handler of the view on them without throwing', () => {
    render(<Harness />);
    const view = expectPresent(mounted.view);
    let asked = 0;
    for (const event of [madeUpEnter(), madeUpBackspace()]) {
      view.someProp('handleKeyDown', (handle) => {
        asked += 1;
        expect(() => handle(view, event)).not.toThrow();
      });
      view.someProp('handleDOMEvents', (handlers) => {
        expect(() => handlers.keydown?.(view, event)).not.toThrow();
      });
    }
    expect(asked).toBeGreaterThan(4);
  });

  it('DOCE-EDITOR-6.41 splits on a made-up Enter, and the zoom keys read it as Enter', () => {
    const { container } = render(<Harness />);
    const view = expectPresent(mounted.view);
    act(() => {
      expectPresent(container.firstElementChild).dispatchEvent(madeUpEnter());
    });
    expect(thrown).toEqual([]);
    // The zoom keys, here bound to Enter and Backspace, read the made-up keys as those keys.
    expect(mounted.zoomed).toEqual([findNextZoomLevel(ZOOM_LEVELS, 100, 1)]);
    act(() => {
      view.someProp('handleKeyDown', (handle) => handle(view, madeUpEnter()));
    });
    expect(texts(expectPresent(mounted.view))).toEqual(['One ', 'two', 'Three']);
  });

  it('DOCE-EDITOR-6.41 joins on a made-up Backspace at the start of a block', () => {
    render(<Harness />);
    const view = expectPresent(mounted.view);
    let second = 0;
    view.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === 'Three') second = pos + 1;
      return !second;
    });
    act(() => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, second)));
    });
    act(() => {
      view.someProp('handleKeyDown', (handle) => handle(view, madeUpBackspace()));
    });
    expect(thrown).toEqual([]);
    expect(texts(expectPresent(mounted.view))).toEqual(['One twoThree']);
  });
});
