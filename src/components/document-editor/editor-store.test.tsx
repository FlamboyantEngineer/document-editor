import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { toggleMark } from 'prosemirror-commands';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, memo, type ReactNode, useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import { createMemoryHost } from '../../host/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { useEditorPanesContext } from '../document-panels/document-panels.js';
import { DocumentEditor } from './document-editor.js';
import { createEditorContext, type EditorContext } from './editor-context.js';
import type { DocumentEditorHandle } from './editor-handle.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import {
  DocumentEditorStoreContext,
  useDocumentEditor,
  useDocumentEditorState,
  useEditorPart,
  useShownStore,
} from './editor-store.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };

const strong = documentSchema.marks.strong;
if (!strong) throw new Error('no strong mark');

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
                content: [
                  { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
                  { type: 'text', text: ' plain text' },
                ],
              },
            ],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

// Where a text starts in the document.
function startOf(state: EditorState, text: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at;
    return found < 0;
  });
  return found;
}

const URGENT = { urgent: true };

// How a test moves the selection of the editor drawn last to a text, from outside it.
const moving: { current: (text: string) => void } = { current: () => undefined };

// An editor whose host holds its state, moved from outside through `moving`.
function useMovingEditor() {
  const [state, setState] = useState(initial);
  useEffect(() => {
    moving.current = (text: string) =>
      setState((current) =>
        current.apply(
          current.tr.setSelection(TextSelection.create(current.doc, startOf(current, text) + 1)),
        ),
      );
  }, []);
  return { state, setState };
}

describe('the editor state for a host component', () => {
  it('DOCE-EDITOR-4.20 never draws a part reading what keeps its identity from state to state', async () => {
    const draws: string[] = [];
    function Stable() {
      const run = useEditorPart((editor) => editor.run);
      const labels = useEditorPart((editor) => editor.labels);
      const openDialog = useEditorPart((editor) => editor.openDialog);
      draws.push(`${typeof run} ${typeof labels} ${typeof openDialog}`);
      return null;
    }
    const Shown = memo(Stable);
    const move = (text: string) => moving.current(text);
    function Editor() {
      const editor = useMovingEditor();
      return (
        <DocumentEditor
          state={editor.state}
          onStateChange={editor.setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
        >
          <Shown />
        </DocumentEditor>
      );
    }
    render(<Editor />);
    move('plain');
    await waitFor(() => expect(draws.at(-1)).toBe('function object function'));
    const settled = draws.length;
    for (const text of ['text', 'lain', 'Bold', 'plain']) move(text);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(draws.length).toBe(settled);
  });

  it('DOCE-EDITOR-4.20 draws an urgent part drawn in the editor render once for each state, with that state', () => {
    const draws: number[] = [];
    function Selection() {
      const at = useEditorPart((editor) => editor.state.selection.from, Object.is, URGENT) ?? -1;
      draws.push(at);
      return <output aria-label="At">{at}</output>;
    }
    // The editor's own render, which draws the part again with each context, as the typed menus.
    function Scope({ context }: { context: EditorContext }) {
      const store = useShownStore(context);
      return (
        <DocumentEditorStoreContext value={store}>
          <Selection />
        </DocumentEditorStoreContext>
      );
    }
    const contextAt = (text: string) => {
      const state = initial();
      const at = startOf(state, text) + 1;
      return createEditorContext(
        null,
        state.apply(state.tr.setSelection(TextSelection.create(state.doc, at))),
        {
          editable: true,
          labels: DEFAULT_EDITOR_LABELS,
        },
      );
    };
    const { rerender } = render(<Scope context={contextAt('Bold')} />);
    for (const text of ['text', 'lain', 'Bold']) {
      const before = draws.length;
      const at = startOf(initial(), text) + 1;
      rerender(<Scope context={contextAt(text)} />);
      expect(screen.getByRole('status', { name: 'At' })).toHaveTextContent(String(at));
      // Drawn once, with the state, and the store does not draw it again.
      expect(draws.slice(before)).toEqual([at]);
    }
  });

  it('DOCE-EDITOR-4.20 draws a host control once for each state, after the document', async () => {
    const draws: string[] = [];
    function Selection() {
      const editor = useDocumentEditor();
      const at = editor?.state.selection.from ?? -1;
      draws.push(String(at));
      return <output aria-label="At">{at}</output>;
    }
    // Drawn again by its parent only when its props change, which they never do.
    const Shown = memo(Selection);
    const move = (text: string) => moving.current(text);
    function Editor() {
      const editor = useMovingEditor();
      return (
        <DocumentEditor
          state={editor.state}
          onStateChange={editor.setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
        >
          <Shown />
        </DocumentEditor>
      );
    }
    render(<Editor />);
    await waitFor(() => expect(draws.length).toBeGreaterThan(0));
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    for (const text of ['text', 'lain', 'Bold']) {
      const before = draws.length;
      move(text);
      const at = String(startOf(initial(), text) + 1);
      await waitFor(() => expect(screen.getByRole('status', { name: 'At' })).toHaveTextContent(at));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      // The store draws it once for the state.
      expect(draws.slice(before)).toEqual([at]);
    }
  });

  it('DOCE-EDITOR-4.20 keeps the side panels the same while the host writes the same comments inline', async () => {
    const draws: unknown[] = [];
    function PanesReader() {
      draws.push(useEditorPanesContext());
      return null;
    }
    const Shown = memo(PanesReader);
    const memory = createMemoryHost({ person: { id: 'ada', name: 'Ada Lovelace' } });
    const move = (text: string) => moving.current(text);
    function Editor({ children }: { children: ReactNode }) {
      const editor = useMovingEditor();
      const { comments, identity } = memory;
      return (
        <DocumentEditor
          state={editor.state}
          onStateChange={editor.setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
          comments={comments ? { store: comments, documentId: 'doc', identity } : undefined}
        >
          {children}
        </DocumentEditor>
      );
    }
    render(
      <Editor>
        <Shown />
      </Editor>,
    );
    await waitFor(() => expect(draws.length).toBeGreaterThan(0));
    const settled = draws.length;
    for (const text of ['text', 'lain', 'Bold']) move(text);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(draws.length).toBe(settled);
    expect(draws.at(-1)).toMatchObject({ comments: { documentId: 'doc' } });
  });

  it('DOCE-EDITOR-4.20 draws a component again only when the part it reads changes', async () => {
    const draws: boolean[] = [];
    function BoldShown() {
      const bold = useDocumentEditorState((editor) => editor.isActive('strong'));
      draws.push(Boolean(bold));
      return <output aria-label="Bold">{bold ? 'on' : 'off'}</output>;
    }
    // Drawn again by its parent only when its props change, which they never do.
    const Shown = memo(BoldShown);
    const move = (text: string) => moving.current(text);
    function Editor() {
      const editor = useMovingEditor();
      return (
        <DocumentEditor
          state={editor.state}
          onStateChange={editor.setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
        >
          <Shown />
        </DocumentEditor>
      );
    }
    render(<Editor />);
    move('plain');
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Bold' })).toHaveTextContent('off'),
    );
    const settled = draws.length;
    move('text');
    move('lain');
    await waitFor(() => expect(draws.length).toBe(settled));
    move('Bold');
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Bold' })).toHaveTextContent('on'),
    );
    expect(draws.length).toBe(settled + 1);
  });

  it('DOCE-EDITOR-4.20 reads the current selector when the editor stays still', async () => {
    const user = userEvent.setup();
    function HostControl() {
      const [property, show] = useState<'layout' | 'mode'>('layout');
      const value = useDocumentEditorState((editor) => editor[property]);
      return (
        <button type="button" onClick={() => show('mode')}>
          {value}
        </button>
      );
    }
    render(
      <DocumentEditor state={initial()} onStateChange={() => {}} template={TEMPLATE} layout="web">
        <HostControl />
      </DocumentEditor>,
    );
    await user.click(await screen.findByRole('button', { name: 'web' }));
    expect(screen.getByRole('button', { name: 'edit' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.20 reads the editor shown last when a part returns to a selector it read before', async () => {
    const user = userEvent.setup();
    const bold = (editor: EditorContext) => (editor.isActive('strong') ? 'on' : 'off');
    const closed = () => 'closed';
    function Toggle() {
      const [open, setOpen] = useState(true);
      const value = useDocumentEditorState(open ? bold : closed);
      return (
        <button type="button" onClick={() => setOpen(!open)}>
          {value}
        </button>
      );
    }
    function Bold() {
      return <output aria-label="Bold">{useDocumentEditorState(bold)}</output>;
    }
    function Editor() {
      const editor = useMovingEditor();
      return (
        <DocumentEditor
          state={editor.state}
          onStateChange={editor.setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
        >
          <Toggle />
          <Bold />
        </DocumentEditor>
      );
    }
    render(<Editor />);
    moving.current('plain');
    await user.click(await screen.findByRole('button', { name: 'off' }));
    // Moved while the part reads another selector, which the move leaves as it was.
    moving.current('Bold');
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Bold' })).toHaveTextContent('on'),
    );
    await user.click(await screen.findByRole('button', { name: 'closed' }));
    expect(await screen.findByRole('button', { name: 'on' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.20 reads null outside an editor', () => {
    function Outside() {
      const value = useDocumentEditorState(() => 'inside');
      return <output aria-label="Value">{String(value)}</output>;
    }
    render(<Outside />);
    expect(screen.getByRole('status', { name: 'Value' })).toHaveTextContent('null');
  });

  it('DOCE-EDITOR-6.3 tells whether a command can run and whether a mark holds, without running it', async () => {
    const user = userEvent.setup();
    const handle = createRef<DocumentEditorHandle>();
    function Editor() {
      const [state, setState] = useState(initial);
      return (
        <DocumentEditor
          handleRef={handle}
          state={state}
          onStateChange={setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
        />
      );
    }
    render(<Editor />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await waitFor(() => expect(handle.current?.view()).toBeTruthy());
    const view = handle.current?.view();
    if (!view) throw new Error('no view');
    const at = startOf(view.state, 'Bold') + 2;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    expect(handle.current?.isActive('strong')).toBe(true);
    expect(handle.current?.isActive('heading')).toBe(false);
    const before = view.state.doc;
    expect(handle.current?.can(toggleMark(strong))).toBe(true);
    expect(view.state.doc).toBe(before);
  });
});
