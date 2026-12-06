import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { undoDepth } from 'prosemirror-history';
import { EditorState, NodeSelection, type Selection, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { documentWithRegions } from '../../../test/pages-fixtures.js';
import { scriptState } from '../../../test/script-blocks.js';
import type { EditAddress } from '../../engine/automation-address.js';
import { createDocumentEditing, listScriptBlocks } from '../../engine/index.js';
import { createSectionTextSelection } from '../../engine/section-text-selection.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { readDomSelection } from '../../utils/dom-selection.js';
import { isFunction } from '../../utils/value-guards.js';
import type { ContextMenuProvider, DocumentContextMenuOptions } from './context-providers.js';
import type { ContextTarget } from './context-target.js';
import { EditorModal, type HostDialogProps } from './dialog-parts.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorHandle } from './editor-handle.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

function Details({ view, onClose }: HostDialogProps) {
  return (
    <EditorModal view={view} onClose={onClose} title="Details">
      The details of the selection.
    </EditorModal>
  );
}

const DIALOGS = { details: Details };

function Harness({ initial, ...props }: Partial<DocumentEditorProps> & { initial?: EditorState }) {
  const [state, setState] = useState<EditorState>(
    () => initial ?? scriptState([{ id: 'a0000001', source: 'count()' }]),
  );
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      dialogs={DIALOGS}
      aria-label="Report"
      {...props}
    />
  );
}

// A host's provider that offers to open the host's dialog, and tells what context it was given.
function detailsProvider(seen: (context: EditorContext) => void): ContextMenuProvider {
  return {
    id: 'host',
    entries: (_target, context) => {
      seen(context);
      return [
        {
          id: 'details',
          label: 'Details…',
          onAction: () => context.openDialog({ kind: 'host', name: 'details' }),
        },
      ];
    },
  };
}

// Opens the context menu at the caret, with the keyboard.
// Opens the menu from the keyboard, the caret in a text when one is given, or else where a click on
// the editor puts it. The test document has no layout to place a click in a text, so the caret is
// put there as the browser puts it.
async function openMenu(user: ReturnType<typeof userEvent.setup>, at?: string) {
  await user.click(screen.getByRole('textbox', { name: 'Report' }));
  const text = at ? screen.getByText(at).firstChild : null;
  if (text) {
    document.getSelection()?.collapse(text, 1);
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });
  }
  await user.keyboard('{Shift>}{F10}{/Shift}');
  return screen.findByRole('menu');
}

function clipboardState() {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep both' }] }],
        },
      ],
    },
    documentSchema,
  ).doc;
  const start = TextSelection.atStart(doc).from;
  return EditorState.create({ doc, selection: TextSelection.create(doc, start, start + 4) });
}

function installClipboard(value: Partial<Clipboard>) {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
  return () => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  };
}

installEditorDom();

describe('DocumentContextMenu', () => {
  it('DOCE-EDITOR-3.1 moves to unselected page chrome between manually selected body passages', async () => {
    const user = userEvent.setup();
    const initial = EditorState.create({ doc: documentWithRegions('First', 'Last') });
    const handleRef = createRef<DocumentEditorHandle>();
    render(
      <Harness
        initial={initial}
        handleRef={handleRef}
        template={{
          ...TEMPLATE,
          footer: {
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Footer 1' }] }],
          },
        }}
      />,
    );
    const view = handleRef.current?.view();
    if (!view) throw new Error('Missing view');
    const doc = view.state.doc;
    const selection = createSectionTextSelection(
      doc.resolve(textAt(view.state, 'First') + 1),
      doc.resolve(textAt(view.state, 'Last') + 1),
    );
    if (!selection) throw new Error('Missing selection');
    act(() => {
      view.dispatch(view.state.tr.setSelection(selection));
    });
    const pos = textAt(view.state, 'Footer 1') + 1;
    expect(pos).toBeGreaterThan(selection.from);
    expect(pos).toBeLessThan(selection.to);
    vi.spyOn(view, 'posAtCoords').mockReturnValue({ pos, inside: -1 });
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('textbox', { name: 'Report' }),
    });
    await screen.findByRole('menu');
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.from).toBe(pos);
  });

  it('DOCE-EDITOR-3.2 cancels a cut once the host switches to a state sharing the same document node', async () => {
    const user = userEvent.setup();
    const first = clipboardState();
    const second = EditorState.create({ doc: first.doc, selection: first.selection });
    const stateChanged = vi.fn();
    const written = deferred<void>();
    const writeText = vi.fn(() => written.promise);
    const restoreClipboard = installClipboard({ writeText });
    try {
      const { rerender } = render(<Harness state={first} onStateChange={stateChanged} />);
      screen.getByRole('textbox', { name: 'Report' }).focus();
      await user.keyboard('{Shift>}{F10}{/Shift}');
      await user.click(await screen.findByRole('menuitem', { name: /^Cut/ }));
      expect(writeText).toHaveBeenCalledWith('Keep');

      rerender(<Harness state={second} onStateChange={stateChanged} />);
      stateChanged.mockClear();
      await act(async () => written.resolve());
      expect(stateChanged).not.toHaveBeenCalled();
      expect(screen.getByText('Keep both')).toBeVisible();
    } finally {
      restoreClipboard();
    }
  });

  it('DOCE-EDITOR-3.2 pastes at the same range through metadata-only state updates', async () => {
    const user = userEvent.setup();
    const initial = clipboardState();
    const read = deferred<string>();
    const readText = vi.fn(() => read.promise);
    const stateChanged = vi.fn<DocumentEditorProps['onStateChange']>();
    const restoreClipboard = installClipboard({ readText });
    vi.stubGlobal('ClipboardEvent', class extends Event {});
    try {
      const { rerender } = render(<Harness state={initial} onStateChange={stateChanged} />);
      screen.getByRole('textbox', { name: 'Report' }).focus();
      await user.keyboard('{Shift>}{F10}{/Shift}');
      const menu = await screen.findByRole('menu');
      const beforeRead = initial.apply(initial.tr.setMeta('addToHistory', false));
      rerender(<Harness state={beforeRead} onStateChange={stateChanged} />);
      await user.click(within(menu).getByRole('menuitem', { name: /^Paste as plain text/ }));
      expect(readText).toHaveBeenCalledOnce();

      const pendingRead = beforeRead.apply(beforeRead.tr.setMeta('addToHistory', false));
      rerender(<Harness state={pendingRead} onStateChange={stateChanged} />);
      stateChanged.mockClear();
      await act(async () => read.resolve('Pasted'));
      const update = stateChanged.mock.calls[0]?.[0];
      const changed = isFunction(update) ? update(pendingRead) : update;
      expect(changed?.doc.textContent).toBe('Pasted both');
    } finally {
      restoreClipboard();
      vi.unstubAllGlobals();
    }
  });

  it('DOCE-EDITOR-3.6 DOCE-EDITOR-4.4 hands a provider the editor as it is: its mode, markup, layout and zoom', async () => {
    const user = userEvent.setup();
    const seen = vi.fn<(context: EditorContext) => void>();
    render(
      <Harness
        isSuggesting
        markup="simple"
        zoom={150}
        contextMenu={{ providers: [detailsProvider(seen)] }}
      />,
    );
    await openMenu(user);
    expect(seen.mock.lastCall?.[0]).toMatchObject({
      isEditable: true,
      mode: 'suggest',
      isSuggesting: true,
      markup: 'simple',
      layout: 'web',
      zoom: 150,
    });
  });

  it("DOCE-EDITOR-3.6 DOCE-EDITOR-4.16 opens the host's dialog from a provider's entry", async () => {
    const user = userEvent.setup();
    render(<Harness contextMenu={{ providers: [detailsProvider(vi.fn())] }} />);
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Details…' }));
    expect(await screen.findByRole('dialog', { name: 'Details' })).toBeInTheDocument();
  });

  it("DOCE-EDITOR-3.2 shows the keys of the host's shortcut table", async () => {
    const user = userEvent.setup();
    const plugins = createDocumentEditing(documentSchema, {
      shortcuts: { 'clear-formatting': 'Mod-Shift-y' },
    });
    const doc = scriptState([]).doc;
    render(<Harness initial={EditorState.create({ doc, plugins })} />);
    const menu = await openMenu(user);
    const clear = within(menu).getByRole('menuitem', { name: /Clear formatting/ });
    expect(clear).toHaveTextContent(/Shift\+Y/);
    expect(clear).not.toHaveTextContent('\\');
  });

  it('DOCE-EDITOR-4.8 offers no run of a script block while the writer suggests', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness isSuggesting handleRef={handleRef} host={{ scripts: { run: vi.fn() } }} />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    act(() => {
      handleRef.current?.run((state, dispatch) => {
        const at = listScriptBlocks(state.doc)[0]?.pos ?? 0;
        dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, at)));
        return true;
      });
    });
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const run = within(await screen.findByRole('menu')).getByRole('menuitem', {
      name: /Run script/,
    });
    expect(run).toHaveAttribute('aria-disabled', 'true');
    expect(run).toHaveTextContent('Not available while suggesting');
  });

  it('DOCE-EDITOR-3.4 ends a script block’s menu with adding a paragraph before or after it, then deleting it', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    const arrange = vi.fn<NonNullable<DocumentContextMenuOptions['arrange']>>((groups, target) => {
      expect(target.kind).toBe('script');
      return groups;
    });
    render(<Harness handleRef={handleRef} contextMenu={{ arrange }} />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    act(() => {
      handleRef.current?.run((state, dispatch) => {
        const at = listScriptBlocks(state.doc)[0]?.pos ?? 0;
        dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, at)));
        return true;
      });
    });
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu');
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names.slice(-3)).toEqual(['Add paragraph before', 'Add paragraph after', 'Delete']);
    expect(arrange.mock.lastCall?.[0].map((group) => group.id).slice(-3)).toEqual([
      'paragraphs',
      'table',
      'object',
    ]);
    await user.click(within(menu).getByRole('menuitem', { name: 'Add paragraph after' }));
    expect(
      listScriptBlocks(handleRef.current?.view()?.state.doc ?? scriptState([]).doc),
    ).toHaveLength(1);
  });
});

// A document of one paragraph with an element id.
function linkedState() {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'b0000001' },
              content: [{ type: 'text', text: 'Linked' }],
            },
          ],
        },
      ],
    },
    documentSchema,
  );
  return EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
}

describe('the menu of a read document', () => {
  it('DOCE-EDITOR-3.1 leaves the browser its own menu where a reader can run nothing', async () => {
    render(<Harness initial={linkedState()} isEditable={false} />);
    const target = screen.getByText('Linked');
    const event = createEvent.contextMenu(target, { button: 2, buttons: 0 });
    fireEvent(target, event);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-3.1 offers a reader only the entries that run', async () => {
    const user = userEvent.setup();
    render(<Harness initial={linkedState()} isEditable={false} onCopyLink={vi.fn()} />);
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Linked') });
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('aria-disabled'))).not.toContain('true');
    expect(within(menu).getByRole('menuitem', { name: /Copy link/ })).toBeVisible();
    expect(within(menu).queryByRole('menuitem', { name: /^Paste/ })).not.toBeInTheDocument();
  });
});

describe('copying a link to the content', () => {
  it('DOCE-EDITOR-3.9 offers Copy link with its key in the menu of a read document', async () => {
    const user = userEvent.setup();
    const onCopyLink = vi.fn<(address: EditAddress) => void>();
    render(<Harness initial={linkedState()} isEditable={false} onCopyLink={onCopyLink} />);
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Linked') });
    const menu = await screen.findByRole('menu');
    const copy = within(menu).getByRole('menuitem', { name: /Copy link/ });
    expect(copy).toHaveTextContent(/Shift\+K/);
    await user.click(copy);
    expect(onCopyLink).toHaveBeenLastCalledWith({ elementId: 'b0000001' });
  });

  it('DOCE-EDITOR-3.9 copies the link with Mod-Shift-K', async () => {
    const user = userEvent.setup();
    const onCopyLink = vi.fn<(address: EditAddress) => void>();
    render(<Harness initial={linkedState()} onCopyLink={onCopyLink} />);
    await user.click(screen.getByText('Linked'));
    await user.keyboard('{Control>}{Shift>}K{/Shift}{/Control}');
    expect(onCopyLink).toHaveBeenLastCalledWith({ elementId: 'b0000001' });
  });

  it('DOCE-EDITOR-3.9 DOCE-EDITOR-3.3 shows the host’s words for its entries', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={linkedState()}
        onCopyLink={vi.fn()}
        labels={{ copyLink: 'Copy link to content', addComment: 'Add comment' }}
      />,
    );
    const menu = await openMenu(user);
    expect(within(menu).getByRole('menuitem', { name: /Copy link to content/ })).toBeVisible();
  });

  it('DOCE-EDITOR-3.9 offers no Copy link without the host’s callback', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const menu = await openMenu(user);
    expect(within(menu).queryByRole('menuitem', { name: /Copy link/ })).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-3.1 keeps the selection on a secondary click where the host asks', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    const keepSelection = vi.fn((element: Element) => element.textContent === 'Linked');
    render(
      <Harness initial={linkedState()} handleRef={handleRef} contextMenu={{ keepSelection }} />,
    );
    const view = () => {
      const current = handleRef.current?.view();
      if (!current) throw new Error('The editor is mounted');
      return current;
    };
    act(() => {
      const { state } = view();
      view().dispatch(state.tr.setSelection(NodeSelection.create(state.doc, 0)));
    });
    const before = view().state.selection;
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Linked') });
    await screen.findByRole('menu');
    expect(keepSelection).toHaveBeenCalled();
    expect(view().state.selection.toJSON()).toEqual(before.toJSON());
  });

  it('DOCE-EDITOR-3.1 DOCE-EDITOR-3.8 opens on what the click landed on, though the view reads the press’s caret only later', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    const onSelectionChange = vi.fn<(selection: Selection) => void>();
    render(
      <Harness
        initial={leadAndTableState()}
        handleRef={handleRef}
        onSelectionChange={onSelectionChange}
      />,
    );
    const view = handleRef.current?.view();
    if (!view) throw new Error('The editor is mounted');
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    // The caret is in the table, where the click lands, so the click moves no selection.
    const inTable = textAt(view.state, 'Pump');
    act(() => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inTable)));
    });
    vi.spyOn(view, 'posAtCoords').mockReturnValue({ pos: inTable, inside: -1 });
    onSelectionChange.mockClear();
    const depth = undoDepth(view.state);
    // The press put the browser's caret elsewhere, as Chromium does on a figure's image, and the
    // view has not read it yet; a render that keeps the state reads it before the menu opens.
    const lead = screen.getByText('Lead').firstChild;
    if (!lead) throw new Error('The lead paragraph is drawn');
    document.getSelection()?.collapse(lead, 1);
    screen
      .getByText('Pump')
      .dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, buttons: 0 }),
      );
    readDomSelection(view);
    const menu = await screen.findByRole('menu');
    expect(view.state.selection.from).toBe(inTable);
    expect(within(menu).getByRole('menuitem', { name: 'Table' })).toBeInTheDocument();
    // The caret read on the way is no undo step, and the host is told of no position but the click's.
    expect(undoDepth(view.state)).toBe(depth);
    expect(onSelectionChange.mock.calls.map(([selection]) => selection.from)).not.toContain(
      textAt(view.state, 'Lead') + 1,
    );
  });
});
const cell = (text: string) => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// A paragraph, then a table.
function leadAndTableState() {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Lead' }] },
            {
              type: 'table',
              content: [
                { type: 'tableRow', content: [cell('Part'), cell('Count')] },
                { type: 'tableRow', content: [cell('Pump'), cell('2')] },
              ],
            },
          ],
        },
      ],
    },
    documentSchema,
  );
  return EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
}

// The position of the start of a text in a state's document.
function textAt(state: EditorState, text: string) {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === text) at = pos;
  });
  return at;
}

// A stored table cell of one paragraph of text.
const tableCell = (text: string) => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// A table, or one an embed holds, with the caret in a body cell.
function tableState(embedded = false) {
  const table = {
    type: 'table',
    content: [
      { type: 'tableRow', content: [tableCell('Part'), tableCell('Count')] },
      { type: 'tableRow', content: [tableCell('Pump'), tableCell('2')] },
    ],
  };
  const attrs = { id: 'e0000001', kind: 'data-set', source: 'set-7', label: 'Set 7' };
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [embedded ? { type: 'embed', attrs, content: [table] } : table],
        },
      ],
    },
    documentSchema,
  );
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  let at = 0;
  doc.descendants((node, pos) => {
    if (node.isText && node.text === 'Pump') at = pos;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, at)));
}

describe('the table entries', () => {
  it('DOCE-EDITOR-3.5 offers twelve entries in a cell, the rarer table entries under Table', async () => {
    const user = userEvent.setup();
    render(<Harness initial={tableState()} />);
    const menu = await openMenu(user, 'Pump');
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    const start = names.indexOf('Add paragraph before');
    expect(names.slice(start)).toEqual([
      'Add paragraph before',
      'Add paragraph after',
      'Insert',
      'Delete',
      'Table',
    ]);
    expect(names.length).toBeLessThanOrEqual(12);
    await user.hover(within(menu).getByRole('menuitem', { name: 'Table' }));
    const more = await screen.findByRole('menu', { name: 'Table' });
    expect(
      within(more)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Merge cells',
      'Split cell',
      'Header',
      'Distribute rows',
      'Distribute columns',
      'Align',
      'Align cells',
    ]);
  });

  it('DOCE-EMBEDS-2.3 leaves out the entries changing rows and columns in a table an embed holds', async () => {
    const user = userEvent.setup();
    render(<Harness initial={tableState(true)} />);
    const menu = await openMenu(user, 'Pump');
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names).not.toContain('Insert');
    expect(names.at(-1)).toBe('Table');
    await user.hover(within(menu).getByRole('menuitem', { name: 'Table' }));
    const more = await screen.findByRole('menu', { name: 'Table' });
    expect(
      within(more)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Header', 'Distribute rows', 'Distribute columns', 'Align', 'Align cells']);
  });

  it('DOCE-EDITOR-3.6 DOCE-EMBEDS-3.4 tells a provider the embed it opens on, for its own embed entries', async () => {
    const user = userEvent.setup();
    const targets: ContextTarget[] = [];
    const embedEntries: ContextMenuProvider = {
      id: 'embed',
      placement: 'leading',
      entries: (target) => {
        targets.push(target);
        if (!target.embed) return [];
        const pinned = target.embed.node.attrs.pinned === true;
        return [
          { id: 'open', label: 'Open source', onAction: () => undefined },
          { id: 'update', label: pinned ? 'Repin' : 'Update to latest', onAction: () => undefined },
        ];
      },
    };
    render(<Harness initial={tableState(true)} contextMenu={{ providers: [embedEntries] }} />);
    const menu = await openMenu(user, 'Pump');
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names.slice(0, 2)).toEqual(['Open source', 'Update to latest']);
    expect(targets.at(-1)?.embed?.node.attrs).toMatchObject({ kind: 'data-set', source: 'set-7' });
  });
});
