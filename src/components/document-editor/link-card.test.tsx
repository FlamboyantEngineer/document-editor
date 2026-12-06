import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };
const ADDRESS = 'https://example.org/sheet';

const link = documentSchema.marks.link;
if (!link) throw new Error('no link mark');

// "See the datasheet now", its "datasheet" linked to an address.
const initial = (href: string) =>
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
                  { type: 'text', text: 'See the ' },
                  { type: 'text', text: 'datasheet', marks: [{ type: 'link', attrs: { href } }] },
                  { type: 'text', text: ' now' },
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

async function setup(props: Partial<DocumentEditorProps> = {}, href = ADDRESS) {
  const user = userEvent.setup();
  const handle = createRef<DocumentEditorHandle>();
  function Editor() {
    const [state, setState] = useState(() => initial(href));
    return (
      <DocumentEditor
        handleRef={handle}
        state={state}
        onStateChange={setState}
        template={TEMPLATE}
        layout="web"
        aria-label="Report"
        {...props}
      />
    );
  }
  render(<Editor />);
  await user.click(screen.getByRole('textbox', { name: 'Report' }));
  await waitFor(() => expect(handle.current?.view()).toBeTruthy());
  const view = handle.current?.view();
  if (!view) throw new Error('no view');
  // Sets the selection, a caret where only `from` is given.
  const select = (from: number, to = from) => {
    act(() => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    });
  };
  return { user, view, select };
}

const card = () => screen.queryByRole('toolbar', { name: 'Link' });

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

// Inside "datasheet", and in the text after it.
const IN_LINK = startOf(initial(ADDRESS), 'sheet');
const AFTER_LINK = startOf(initial(ADDRESS), 'ow');

const button = (name: string) => within(expectPresent(card())).getByRole('button', { name });

describe('the link card', () => {
  it('DOCE-EDITOR-4.33 shows the address of the link at the caret, not of a selection', async () => {
    const { select } = await setup();
    select(AFTER_LINK);
    await waitFor(() => expect(card()).toBeNull());
    select(IN_LINK);
    const shown = await waitFor(() => {
      const found = card();
      expect(found).toBeInTheDocument();
      return expectPresent(found);
    });
    expect(shown).toHaveTextContent(ADDRESS);
    select(IN_LINK, IN_LINK + 2);
    await waitFor(() => expect(card()).toBeNull());
  });

  it('DOCE-EDITOR-4.33 opens the address through the host, and removes the link leaving its text', async () => {
    const open = vi.fn();
    const { user, view, select } = await setup({ host: { links: { open } } });
    select(IN_LINK);
    await waitFor(() => expect(card()).toBeInTheDocument());
    await user.click(button('Open link'));
    expect(open).toHaveBeenCalledWith(ADDRESS, null);
    // The click left the selection where the test's pointer pressed; put the caret back.
    select(IN_LINK);
    await waitFor(() => expect(card()).toBeInTheDocument());
    await user.click(button('Remove link'));
    expect(view.state.doc.rangeHasMark(0, view.state.doc.content.size, link)).toBe(false);
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toBe(
      'See the datasheet now',
    );
    await waitFor(() => expect(card()).toBeNull());
  });

  it('DOCE-EDITOR-4.33 disables Open link for an address that does not open', async () => {
    const { select } = await setup({}, '#somewhere');
    select(IN_LINK);
    await waitFor(() => expect(card()).toBeInTheDocument());
    expect(within(expectPresent(card())).getByRole('button', { name: 'Open link' })).toBeDisabled();
  });

  it('DOCE-EDITOR-4.33 takes focus on Alt+F10 and hides on Escape until the caret leaves the link', async () => {
    const { user, select } = await setup();
    select(IN_LINK);
    await waitFor(() => expect(card()).toBeInTheDocument());
    await user.keyboard('{Alt>}{F10}{/Alt}');
    expect(screen.getByRole('button', { name: 'Open link' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(card()).toBeNull());
    expect(screen.getByRole('textbox', { name: 'Report' })).toHaveFocus();
    select(AFTER_LINK);
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 20);
        }),
    );
    select(IN_LINK);
    await waitFor(() => expect(card()).toBeInTheDocument());
  });

  it('DOCE-EDITOR-4.33 shows no card in a read document or when turned off', async () => {
    for (const props of [{ isEditable: false }, { showLinkCard: false }]) {
      const { select } = await setup(props);
      select(IN_LINK);
      // Give the chrome a render to follow the state.
      await act(
        () =>
          new Promise((resolve) => {
            setTimeout(resolve, 20);
          }),
      );
      expect(card()).toBeNull();
      document.body.replaceChildren();
    }
  });
});
