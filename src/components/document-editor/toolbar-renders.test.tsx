import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { countCommits } from '../../../test/render-counts.js';
import { createDocumentEditing, setSearch } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorHandle } from './editor-handle.js';
import type { DocumentMenubarOptions } from './menubar-menus.js';
import type { DocumentToolbarOptions } from './toolbar-items.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Hello there' }] },
              { type: 'paragraph', content: [{ type: 'text', text: 'More words' }] },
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

// The chrome above and over the document this brief's parts make, by component name.
const CHROME_PARTS = new Set([
  'DocumentToolbar',
  'ToolbarGroups',
  'ButtonItem',
  'ToolbarButton',
  'MenuItem',
  'ToolbarMenu',
  'RenderedItem',
  'BlockStyleSelect',
  'BlockStyleField',
  'TableButton',
  'SymbolButton',
  'DocumentMenubar',
  'Menubar',
  'MenubarMenu',
  'DocumentFindBar',
  'ShownFindBar',
  'FindBar',
  'DocumentSelectionToolbar',
  'FloatingToolbar',
]);

const withoutEdit: DocumentMenubarOptions = {
  arrange: (menus) => menus.filter((menu) => menu.id !== 'edit'),
};

// Shows or hides nothing before the editor mounts.
const notMounted = () => undefined;

async function setup(props: Partial<DocumentEditorProps> = {}) {
  const user = userEvent.setup();
  const handle = createRef<DocumentEditorHandle>();
  let showEdit: (shown: boolean) => void = notMounted;
  function Editor() {
    const [state, setState] = useState(initial);
    const [editable, setEditable] = useState(true);
    const [editShown, setEditShown] = useState(true);
    showEdit = setEditShown;
    return (
      <>
        <button type="button" onClick={() => setEditable(false)}>
          Read
        </button>
        <button type="button" onClick={() => setEditable(true)}>
          Write
        </button>
        <DocumentEditor
          handleRef={handle}
          state={state}
          onStateChange={setState}
          template={TEMPLATE}
          layout="web"
          aria-label="Report"
          toolbar
          menubar={editShown ? true : withoutEdit}
          find="bar"
          selectionToolbar
          isEditable={editable}
          {...props}
        />
      </>
    );
  }
  render(<Editor />);
  await user.click(screen.getByRole('textbox', { name: 'Report' }));
  await waitFor(() => expect(handle.current?.view()).toBeTruthy());
  await screen.findByRole('toolbar', { name: 'Formatting' });
  const view = handle.current?.view();
  if (!view) throw new Error('no view');
  const dispatch = (change: (state: EditorState) => EditorState['tr']) => {
    act(() => {
      view.dispatch(change(view.state));
    });
  };
  // A letter typed inside a word, where nothing the chrome shows changes.
  const typeInWord = () =>
    countCommits(() => {
      dispatch((state) => state.tr.insertText('x'));
    });
  const caretIn = (text: string, offset = 1) =>
    dispatch((state) =>
      state.tr.setSelection(TextSelection.create(state.doc, startOf(state, text) + offset)),
    );
  // Gives the bar its menus without Edit, or with it again, without touching the page.
  const setEditMenu = (shown: boolean) =>
    act(() => {
      showEdit(shown);
    });
  return { user, view, dispatch, typeInWord, caretIn, setEditMenu };
}

const drawnOf = (drawn: Readonly<Record<string, number>>) =>
  Object.fromEntries(Object.entries(drawn).filter(([name]) => CHROME_PARTS.has(name)));

const count = (text: string) => screen.findByText(new RegExp(`of ${text}`));

describe('the toolbar, menubar, find bar and selection toolbar', () => {
  it('DOCE-EDITOR-1.7 draw nothing for a letter typed inside a word', async () => {
    const { caretIn, typeInWord } = await setup();
    caretIn('ello', 2);
    // Undo becomes enabled with the first change; the second shows nothing new.
    await typeInWord();
    const counts = await typeInWord();
    expect(drawnOf(counts.drawn)).toEqual({});
  });

  it('DOCE-EDITOR-1.7 draw nothing for a letter with the find bar open on a search it leaves', async () => {
    const { user, view, caretIn, typeInWord } = await setup();
    await user.keyboard('{Control>}f{/Control}');
    await screen.findByRole('searchbox');
    act(() => {
      setSearch('words')(view.state, view.dispatch, view);
    });
    expect(await screen.findByText('1 of 1')).toBeInTheDocument();
    caretIn('ello', 2);
    await typeInWord();
    const counts = await typeInWord();
    expect(drawnOf(counts.drawn)).toEqual({});
  });

  it('DOCE-EDITOR-1.7 asks a button whether it is enabled once per state, not twice', async () => {
    const isEnabled = vi.fn(() => true);
    const toolbar: DocumentToolbarOptions = {
      items: [{ kind: 'button', id: 'host', label: 'Host', run: () => undefined, isEnabled }],
    };
    const { caretIn, typeInWord } = await setup({ toolbar });
    caretIn('ello', 2);
    await typeInWord();
    isEnabled.mockClear();
    await typeInWord();
    expect(isEnabled).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITOR-4.10 leaves out a menu empty while the document is read, and shows it again for writing', async () => {
    const menubar: DocumentMenubarOptions = {
      items: [
        {
          menu: 'review',
          label: 'Review',
          entries: (context) => (context.isEditable ? [{ id: 'approve', label: 'Approve' }] : []),
        },
      ],
    };
    const { user } = await setup({ menubar });
    const bar = screen.getByRole('menubar');
    const review = () => within(bar).queryByRole('menuitem', { name: 'Review' });
    expect(review()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Read' }));
    await waitFor(() => expect(review()).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Write' }));
    await waitFor(() => expect(review()).toBeInTheDocument());
  });

  it('DOCE-EDITOR-4.10 builds no menu entries while every menu is closed', async () => {
    const entries = vi.fn(() => [{ id: 'host-entry', label: 'Host entry' }]);
    const menubar: DocumentMenubarOptions = { items: [{ menu: 'tools', entries }] };
    const { caretIn, typeInWord } = await setup({ menubar });
    caretIn('ello', 2);
    await typeInWord();
    entries.mockClear();
    await typeInWord();
    await typeInWord();
    expect(entries).not.toHaveBeenCalled();
  });

  it('DOCE-EDITOR-4.10 builds an open menu from each state shown while it stays open', async () => {
    const { user, dispatch } = await setup();
    const bar = screen.getByRole('menubar');
    await user.click(within(bar).getByRole('menuitem', { name: 'Edit' }));
    const undo = await screen.findByRole('menuitem', { name: /Undo/ });
    expect(undo).toHaveAttribute('aria-disabled', 'true');
    dispatch((state) => state.tr.insertText('x', startOf(state, 'ello')));
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: /Undo/ })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    );
  });

  it('DOCE-EDITOR-4.10 follows the menu open after a move between menus, and none once closed', async () => {
    const { user, dispatch, caretIn, typeInWord } = await setup();
    const bar = screen.getByRole('menubar');
    await user.click(within(bar).getByRole('menuitem', { name: 'Insert' }));
    await user.hover(within(bar).getByRole('menuitem', { name: 'Edit' }));
    expect(await screen.findByRole('menuitem', { name: /Undo/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    dispatch((state) => state.tr.insertText('x', startOf(state, 'ello')));
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: /Undo/ })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    caretIn('ello', 2);
    await typeInWord();
    const counts = await typeInWord();
    expect(drawnOf(counts.drawn)).toEqual({});
  });

  it('DOCE-EDITOR-4.10 counts a menu that leaves the bar while open as closed, also when it comes back', async () => {
    const { user, caretIn, typeInWord, setEditMenu } = await setup();
    const bar = screen.getByRole('menubar');
    await user.click(within(bar).getByRole('menuitem', { name: 'Edit' }));
    await screen.findByRole('menuitem', { name: /Undo/ });
    setEditMenu(false);
    await waitFor(() =>
      expect(within(bar).queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument(),
    );
    caretIn('ello', 2);
    await typeInWord();
    expect(drawnOf((await typeInWord()).drawn)).toEqual({});
    setEditMenu(true);
    expect(within(bar).getByRole('menuitem', { name: 'Edit' })).not.toHaveAttribute('data-open');
    await typeInWord();
    expect(drawnOf((await typeInWord()).drawn)).toEqual({});
  });

  it('DOCE-EDITOR-1.7 draw each value they show when a state changes it', async () => {
    const { user, view, dispatch, caretIn } = await setup();
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    const button = (name: string) => within(toolbar).getByRole('button', { name });
    // Undo: enabled after a change.
    expect(button('Undo')).toBeDisabled();
    dispatch((state) => state.tr.insertText('x', startOf(state, 'ello')));
    await waitFor(() => expect(button('Undo')).toBeEnabled());
    // Bold: pressed once the caret's next typing takes it.
    const strong = documentSchema.marks.strong;
    if (!strong) throw new Error('no strong mark');
    expect(button('Bold')).toHaveAttribute('aria-pressed', 'false');
    dispatch((state) => state.tr.addStoredMark(strong.create()));
    await waitFor(() => expect(button('Bold')).toHaveAttribute('aria-pressed', 'true'));
    // The text style field: the style at the caret.
    const heading = documentSchema.nodes.heading;
    if (!heading) throw new Error('no heading');
    caretIn('More');
    dispatch((state) =>
      state.tr.setBlockType(state.selection.from, state.selection.from, heading, { level: 2 }),
    );
    await waitFor(() =>
      expect(toolbar.querySelector('[data-block-style]')).toHaveAttribute(
        'data-block-style',
        'heading-2',
      ),
    );
    // The find bar: the count and the current match.
    await user.keyboard('{Control>}f{/Control}');
    await screen.findByRole('searchbox');
    act(() => {
      setSearch('o')(view.state, view.dispatch, view);
    });
    expect(await count('3')).toBeInTheDocument();
    dispatch((state) => state.tr.insertText('o', startOf(state, 'there')));
    expect(await count('4')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.14 DOCE-EDITOR-4.32 hides the editing buttons once the document is read', async () => {
    const { user } = await setup();
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    const button = (name: string) =>
      within(toolbar).queryByRole('button', { name: new RegExp(name) });
    expect(button('Symbol')).not.toHaveAttribute('aria-disabled');
    expect(button('Insert table')).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Read' }));
    await waitFor(() => expect(button('Symbol')).not.toBeInTheDocument());
    for (const name of ['Insert table', 'Bold', 'Undo'])
      expect(button(name)).not.toBeInTheDocument();
  });
});

// A host's custom item drawn from the context draws alone, for each state.
describe('a host custom item', () => {
  it('DOCE-EDITOR-1.7 draws from each state shown, alone among the items', async () => {
    const seen: string[] = [];
    const toolbar: DocumentToolbarOptions = {
      items: [
        {
          kind: 'custom',
          id: 'host-words',
          render: (context: EditorContext) => {
            seen.push(context.state.doc.textContent);
            return <span>{context.state.doc.textContent.length}</span>;
          },
        },
      ],
    };
    const { caretIn, typeInWord } = await setup({ toolbar });
    caretIn('ello', 2);
    await typeInWord();
    const counts = await typeInWord();
    expect(drawnOf(counts.drawn)).toEqual({ RenderedItem: 1 });
    expect(seen.at(-1)).toContain('Helxxlo');
  });
});
