import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { undo } from 'prosemirror-history';
import { Node } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import { createEditLock } from '../../engine/edit-lock.js';
import { createEditorReading, type ReadingMarkup } from '../../engine/editor-reading.js';
import {
  createDocumentEditing,
  createSearch,
  revealMatchAt,
  setSearch,
} from '../../engine/index.js';
import { searchState } from '../../engine/search.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from '../document-editor/document-editor.js';
import { createEditorContext } from '../document-editor/editor-context.js';
import type { DocumentEditorHandle } from '../document-editor/editor-handle.js';
import { DEFAULT_EDITOR_LABELS } from '../document-editor/editor-labels.js';
import { DocumentSearchPane } from './document-search-pane.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'One cat, two cats, three cats.' }],
              },
            ],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

function Harness({
  handleRef,
  readOnly = false,
  lockFirst = false,
}: {
  handleRef: React.Ref<DocumentEditorHandle>;
  readOnly?: boolean;
  lockFirst?: boolean;
}) {
  const [state, setState] = useState(() => {
    const start = initial();
    if (!lockFirst) return start;
    const at = TextSelection.atStart(start.doc).from;
    const edited = start.apply(
      start.tr
        .insertText('cat cat', at, TextSelection.atEnd(start.doc).to)
        .setMeta('addToHistory', false),
    );
    const lock = createEditLock({
      isLocked: (doc, pos) => pos === at + 1 && doc.textContent.endsWith('dog'),
    });
    return edited.reconfigure({ plugins: [...start.plugins, lock] });
  });
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      find="bar"
      handleRef={handleRef}
      panels={{ end: <DocumentSearchPane template={TEMPLATE} /> }}
      aria-label="Report"
      isEditable={!readOnly}
      isScrollable={readOnly}
    />
  );
}

// A view with the pane's search alone, for a pane given its editor's context.
const paneView = () =>
  new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc: initial().doc, plugins: [createSearch('pane')] }),
  });

// The context of a view as it is now; `early` as a pane has it before it has the editor's view.
const paneContext = (view: EditorView, { early = false } = {}) =>
  createEditorContext(early ? null : view, view.state, {
    isEditable: true,
    labels: DEFAULT_EDITOR_LABELS,
  });

installEditorDom();

describe('DocumentSearchPane', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('DOCE-SEARCH-3.2 reuses previews when moving the caret or visiting another match', () => {
    const view = paneView();
    setSearch('cat', {}, 'pane')(view.state, view.dispatch);
    const { rerender, unmount } = render(<DocumentSearchPane context={paneContext(view)} />);
    try {
      const block = TextSelection.atStart(view.state.doc).$from.parent;
      expect(screen.getAllByRole('option')).toHaveLength(3);
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      const caret = paneContext(view);
      revealMatchAt(2, 'pane')(view.state, view.dispatch);
      // The view also draws a decoration when a match becomes current. Measure the pane alone.
      const reads = vi.spyOn(Node.prototype, 'forEach');
      rerender(<DocumentSearchPane context={caret} />);
      expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(reads.mock.contexts.filter((node) => node === block)).toHaveLength(0);
      reads.mockRestore();
      expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');
    } finally {
      unmount();
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 rechecks a changing host lock without reading the same previews', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let locked = false;
    const lock = createEditLock({ isLocked: () => locked });
    const view = paneView();
    view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, lock] }));
    setSearch('cat', {}, 'pane')(view.state, view.dispatch);
    const { rerender, unmount } = render(<DocumentSearchPane context={paneContext(view)} />);
    try {
      await user.click(screen.getByRole('button', { name: /replace/i, expanded: false }));
      const replace = screen.getByRole('button', { name: 'Replace' });
      expect(replace).toBeEnabled();
      const block = TextSelection.atStart(view.state.doc).$from.parent;
      const reads = vi.spyOn(Node.prototype, 'forEach');
      locked = true;
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(replace).toBeDisabled();
      locked = false;
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(replace).toBeEnabled();
      expect(reads.mock.contexts.filter((node) => node === block)).toHaveLength(0);
      reads.mockRestore();
    } finally {
      unmount();
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 refreshes previews after a heading edit and a change of reading', () => {
    let markup: ReadingMarkup = 'all';
    const doc = documentSchema.node('doc', null, [
      documentSchema.node('heading', { level: 1 }, documentSchema.text('Notes')),
      documentSchema.node('paragraph', null, [
        documentSchema.text('old ', [
          documentSchema.mark('deletion', { dataAuthor: 'ada', dataId: 'deadc0de' }),
        ]),
        documentSchema.text('cat'),
      ]),
    ]);
    const plugins = [createEditorReading(() => markup), createSearch('pane')];
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins }),
    });
    setSearch('cat', {}, 'pane')(view.state, view.dispatch);
    const { rerender, unmount } = render(<DocumentSearchPane context={paneContext(view)} />);
    try {
      expect(screen.getByRole('option')).toHaveTextContent('Notes');
      expect(screen.getByRole('option')).toHaveTextContent('old cat');
      view.dispatch(view.state.tr.insertText('New ', 1));
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(screen.getByRole('option')).toHaveTextContent('New Notes');
      markup = 'final';
      view.dispatch(view.state.tr.setMeta('addToHistory', false));
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(screen.getByRole('option')).not.toHaveTextContent('old');
      expect(screen.getByRole('option')).toHaveTextContent('cat');
    } finally {
      unmount();
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 searches once the reader pauses, apart from the find bar', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    const box = screen.getByRole('searchbox');
    await user.type(box, 'cat');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getAllByRole('option')).toHaveLength(3);
    const view = handleRef.current?.view();
    expect(view && searchState(view.state)?.query).toBe('');
    expect(view && searchState(view.state, 'pane')?.query).toBe('cat');
  });

  it('DOCE-SEARCH-3.2 cancels pending input when an external search pane changes editors', async () => {
    const first = paneView();
    const second = paneView();
    const context = paneContext;
    const { rerender, unmount } = render(<DocumentSearchPane context={context(first)} />);
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.type(screen.getByRole('searchbox'), 'cat');
      rerender(<DocumentSearchPane context={context(second)} />);
      expect(screen.getByRole('searchbox')).toHaveValue('');
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(searchState(first.state, 'pane')?.query).toBe('');
      expect(searchState(second.state, 'pane')?.query).toBe('');
    } finally {
      unmount();
      first.destroy();
      second.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 keeps a query typed before the pane has the document and searches it then', async () => {
    const view = paneView();
    const { rerender, unmount } = render(
      <DocumentSearchPane context={paneContext(view, { early: true })} />,
    );
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const box = screen.getByRole('searchbox');
      await user.type(box, 'cat');
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(box).toHaveValue('cat');
      expect(searchState(view.state, 'pane')?.query).toBe('');
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(box).toHaveValue('cat');
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(searchState(view.state, 'pane')?.query).toBe('cat');
    } finally {
      unmount();
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 holds the typed query until the editor shows it', async () => {
    const view = paneView();
    const before = paneContext(view);
    const { rerender, unmount } = render(<DocumentSearchPane context={before} />);
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const box = screen.getByRole('searchbox');
      await user.type(box, 'cat');
      act(() => {
        vi.advanceTimersByTime(300);
      });
      // The search ran, and the pane still has the state from before it.
      expect(searchState(view.state, 'pane')?.query).toBe('cat');
      expect(box).toHaveValue('cat');
      expect(screen.queryAllByRole('option')).toHaveLength(0);
      rerender(<DocumentSearchPane context={paneContext(view)} />);
      expect(box).toHaveValue('cat');
      expect(screen.getAllByRole('option')).toHaveLength(3);
    } finally {
      unmount();
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 takes the reader to a result without moving the caret', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    act(() => {
      handleRef.current?.run((state, dispatch) => {
        dispatch?.(state.tr.setSelection(TextSelection.atStart(state.doc)));
        return true;
      });
    });
    const caret = handleRef.current?.view()?.state.selection.from;
    await user.type(screen.getByRole('searchbox'), 'cat');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await user.click(expectPresent(screen.getAllByRole('option')[2]));
    const view = handleRef.current?.view();
    expect(view && searchState(view.state, 'pane')?.current).toBe(2);
    expect(view?.state.selection.from).toBe(caret);
    expect(view?.state.selection.empty).toBe(true);
  });

  it('DOCE-SEARCH-3.2 returns focus to the read-only document viewport on Escape', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} readOnly />);
    const viewport = screen.getByRole('region', { name: 'Document view' });
    viewport.style.overflowY = 'auto';
    const query = screen.getByRole('searchbox');
    await user.type(query, 'cat');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await user.keyboard('{Escape}');
    expect(viewport).toHaveFocus();
    expect(query).toHaveValue('cat');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('DOCE-SEARCH-3.2 announces the committed count when a replacement locks another match', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} lockFirst />);
    await user.type(screen.getByRole('searchbox'), 'cat');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await user.click(screen.getByRole('button', { name: /replace/i, expanded: false }));
    await user.type(screen.getByRole('textbox', { name: /replace/i }), 'dog');
    await user.click(screen.getByRole('button', { name: /replace all/i }));
    const editor = screen.getByRole('textbox', { name: 'Report' });
    expect(editor).toHaveTextContent('cat dog');
    const status = screen
      .getAllByRole('status')
      .find((region) => region.textContent?.includes('Replaced'));
    expect(status).toHaveTextContent('Replaced 1 match. Skipped 1 locked match.');
    act(() => {
      handleRef.current?.run(undo);
    });
    expect(editor).toHaveTextContent('cat cat');
  });

  it('DOCE-SEARCH-3.2 announces how many matches Replace all replaced', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<Harness handleRef={createRef()} />);
    await user.type(screen.getByRole('searchbox'), 'cat');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await user.click(screen.getByRole('button', { name: /replace/i, expanded: false }));
    await user.type(screen.getByRole('textbox', { name: /replace/i }), 'dog');
    await user.click(screen.getByRole('button', { name: /replace all/i }));
    const document = screen.getByRole('textbox', { name: 'Report' });
    expect(document).toHaveTextContent('One dog, two dogs, three dogs.');
    const status = screen
      .getAllByRole('status')
      .find((region) => region.textContent?.includes('Replaced'));
    expect(status).toHaveTextContent('Replaced 3 matches');
    expect(within(document).queryByText('cat')).not.toBeInTheDocument();
  });
});
