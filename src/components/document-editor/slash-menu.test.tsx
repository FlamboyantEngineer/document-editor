import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { appendElement } from '../../../test/elements.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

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
              { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
              { type: 'paragraph' },
            ],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

async function setup(props: Partial<DocumentEditorProps> = {}) {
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
        slashMenu
        {...props}
      />
    );
  }
  render(<Editor />);
  await user.click(screen.getByRole('textbox', { name: 'Report' }));
  await waitFor(() => expect(handle.current?.view()).toBeTruthy());
  const view = handle.current?.view();
  if (!view) throw new Error('no view');
  // The caret in the empty paragraph, the last text block.
  act(() => {
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  });
  const type = (text: string) =>
    act(() => {
      view.dispatch(view.state.tr.insertText(text));
    });
  const lastBlock = () => {
    let found = view.state.doc.firstChild;
    view.state.doc.descendants((node) => {
      if (node.isTextblock) found = node;
    });
    return found;
  };
  return { user, view, type, lastBlock };
}

const menu = () => screen.queryByRole('listbox', { name: 'Insert' });

// The headings of the menu's groups, in order.
const groupNames = () =>
  screen.getAllByRole('group').map((group) => {
    const heading = document.getElementById(group.getAttribute('aria-labelledby') ?? '');
    return heading?.textContent ?? '';
  });

const icons = () => document.querySelectorAll('[role="option"] svg').length;
const options = () => screen.getAllByRole('option');

describe('the slash menu', () => {
  it('DOCE-EDITOR-4.22 opens on a typed slash, narrows by the query and inserts the option chosen', async () => {
    const { user, type, lastBlock } = await setup();
    type('/');
    expect(await screen.findByRole('listbox', { name: 'Insert' })).toBeInTheDocument();
    type('head');
    await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveTextContent('Heading 1'));
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(menu()).toBeNull());
    expect(lastBlock()?.type.name).toBe('heading');
    expect(lastBlock()?.attrs.level).toBe(2);
    expect(lastBlock()?.textContent).toBe('');
  });

  it('DOCE-EDITOR-4.22 moves with the arrows and closes on Escape until another slash', async () => {
    const { user, type, view } = await setup();
    type('/');
    await screen.findByRole('listbox', { name: 'Insert' });
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
    expect(view.dom).toHaveAttribute('aria-activedescendant', options()[1]?.id);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(options().at(-1)).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(menu()).toBeNull());
    expect(view.dom).not.toHaveAttribute('aria-expanded');
    type('x');
    expect(menu()).toBeNull();
    type(' /');
    expect(await screen.findByRole('listbox', { name: 'Insert' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.22 closes when a press lands outside it, and keeps a press on an option', async () => {
    const { user, type, lastBlock } = await setup();
    type('/');
    await screen.findByRole('listbox', { name: 'Insert' });
    await user.click(document.body);
    await waitFor(() => expect(menu()).toBeNull());
    type(' /head');
    await user.click(await screen.findByRole('option', { name: 'Heading 1' }));
    await waitFor(() => expect(menu()).toBeNull());
    expect(lastBlock()?.type.name).toBe('heading');
  });

  it('DOCE-EDITOR-4.22 closes when focus leaves the document or the window', async () => {
    const outside = appendElement(document.body, 'button');
    try {
      const { type, view } = await setup();
      type('/');
      await screen.findByRole('listbox', { name: 'Insert' });
      act(() => outside.focus());
      await waitFor(() => expect(menu()).toBeNull());
      act(() => view.focus());
      type(' /');
      await screen.findByRole('listbox', { name: 'Insert' });
      // The window losing focus to another one.
      fireEvent.blur(window);
      await waitFor(() => expect(menu()).toBeNull());
    } finally {
      outside.remove();
    }
  });

  it('DOCE-EDITOR-4.22 stays open as the document scrolls, as when the caret is brought into view', async () => {
    const { user, type, lastBlock } = await setup();
    type('/');
    await screen.findByRole('listbox', { name: 'Insert' });
    const scroller = screen.getByRole('textbox', { name: 'Report' }).parentElement;
    act(() => {
      scroller?.dispatchEvent(new Event('scroll'));
    });
    // Past the frame the list waits before it shows, and the scroll's own listeners.
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 50);
        }),
    );
    expect(menu()).toBeInTheDocument();
    type('head');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(menu()).toBeNull());
    expect(lastBlock()?.type.name).toBe('heading');
  });

  it('DOCE-EDITOR-4.22 offers the host options, and says when nothing matches', async () => {
    const run = vi.fn();
    const { user, type } = await setup({
      slashMenu: { items: [{ id: 'sample', label: 'Sample block', keywords: ['demo'], run }] },
    });
    type('/demo');
    expect(await screen.findByRole('option', { name: 'Sample block' })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    type('/zzzz');
    expect(await screen.findByText('No matches')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.22 opens from the button on an empty line', async () => {
    const { user } = await setup({ slashMenu: { showEmptyLineButton: true } });
    await user.click(await screen.findByRole('button', { name: 'Insert block' }));
    expect(await screen.findByRole('listbox', { name: 'Insert' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.22 is off unless the host asks for it', async () => {
    const { type } = await setup({ slashMenu: false });
    type('/');
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(menu()).toBeNull();
  });

  it("DOCE-EDITOR-4.22 runs the host's option on the document without the typed text", async () => {
    const seen: string[] = [];
    const { user, type } = await setup({
      slashMenu: {
        items: [
          {
            id: 'sample',
            label: 'Sample block',
            keywords: ['demo'],
            run: (context) => seen.push(context.state.doc.textContent),
          },
        ],
      },
    });
    type('/demo');
    await screen.findByRole('option', { name: 'Sample block' });
    await user.keyboard('{Enter}');
    expect(seen).toEqual(['Intro']);
  });

  it('DOCE-EDITOR-4.22 shows its options in groups, each with an icon, and a symbol', async () => {
    const { type } = await setup();
    type('/');
    await screen.findByRole('listbox', { name: 'Insert' });
    expect(groupNames()).toEqual(['Text', 'Lists', 'Objects', 'References']);
    const text = screen.getByRole('group', { name: 'Text' });
    expect(within(text).getByRole('option', { name: 'Heading 1' })).toBeInTheDocument();
    // The paragraph the menu opens in is a paragraph already: that style would not act there.
    expect(within(text).queryByRole('option', { name: 'Paragraph' })).not.toBeInTheDocument();
    const objects = screen.getByRole('group', { name: 'Objects' });
    expect(within(objects).getByRole('option', { name: 'Table' })).toBeInTheDocument();
    expect(within(objects).getByRole('option', { name: 'Symbol…' })).toBeInTheDocument();
    for (const option of screen.getAllByRole('option')) {
      expect(option.querySelector('svg')).not.toBeNull();
    }
  });

  it('DOCE-EDITOR-4.22 keeps a group together while the query narrows it, the best match first', async () => {
    const { type } = await setup();
    type('/list');
    await screen.findByRole('listbox', { name: 'Insert' });
    // "List of figures" starts with the query, so its group comes before the lists, which only
    // hold it inside a word.
    await waitFor(() => expect(groupNames()).toEqual(['Objects', 'Lists']));
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName('List of figures');
    const lists = screen.getByRole('group', { name: 'Lists' });
    expect(within(lists).getByRole('option', { name: 'Bulleted list' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.22 draws the icons only while every option offered has one', async () => {
    const { type } = await setup({
      slashMenu: { items: [{ id: 'sample', label: 'Sample block', run: () => undefined }] },
    });
    type('/');
    await screen.findByRole('option', { name: 'Sample block' });
    expect(icons()).toBe(0);
  });

  it('DOCE-EDITOR-4.22 draws them when the host keeps only options with icons', async () => {
    const { type } = await setup({
      slashMenu: { arrange: (items) => items.filter((item) => item.icon !== undefined) },
    });
    type('/');
    await screen.findByRole('listbox', { name: 'Insert' });
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(1);
    for (const option of options) expect(option.querySelector('svg')).not.toBeNull();
  });
});
