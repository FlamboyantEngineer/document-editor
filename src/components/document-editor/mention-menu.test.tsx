import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };

const PEOPLE = [
  {
    kind: 'person',
    id: 'u1',
    name: 'Ada Lovelace',
    avatarUrl: 'https://example.test/ada.png',
    description: 'Analyst',
  },
  { kind: 'person', id: 'u2', name: 'Alan Turing' },
  { kind: 'group', id: 'g1', name: 'Analysts' },
  { kind: 'person', id: 'u3', name: 'Grace Hopper' },
];

const find = vi.fn((query: string) =>
  Promise.resolve({
    ok: true as const,
    value: PEOPLE.filter((person) => person.name.toLowerCase().includes(query.toLowerCase())),
  }),
);
const onMention = vi.fn();
const MENTIONS = { onMention };
const HOST = { mentions: { find } };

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
  function Editor({ current }: { current: Partial<DocumentEditorProps> }) {
    const [state, setState] = useState(initial);
    return (
      <DocumentEditor
        handleRef={handle}
        state={state}
        onStateChange={setState}
        template={TEMPLATE}
        layout="web"
        aria-label="Report"
        mentions={MENTIONS}
        host={HOST}
        {...current}
      />
    );
  }
  const { rerender } = render(<Editor current={props} />);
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
  return {
    user,
    view,
    type,
    lastBlock,
    update: (next: Partial<DocumentEditorProps>) => rerender(<Editor current={next} />),
  };
}

const menu = () => screen.queryByRole('listbox', { name: 'People' });

// The mentions in the document, as their stored attributes.
function mentionsIn(view: { state: EditorState }) {
  const found: { userId: unknown; label: unknown }[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name === 'mention')
      found.push({ userId: node.attrs.userId, label: node.attrs.label });
  });
  return found;
}

// The person the query finds, once the menu lists them: the query runs 120 ms after the last key,
// and the first menu a test file opens also mounts its popover, which a busy runner can take more
// than the library's 1 s default to show.
const findPerson = (name: RegExp) => screen.findByRole('option', { name }, { timeout: 5000 });

describe('the mention menu', () => {
  it('DOCE-EDITOR-4.23 removes results from the previous mentions service immediately', async () => {
    const { type, update } = await setup();
    type('@a');
    await findPerson(/Ada Lovelace/);
    update({ host: { mentions: { find: async () => ({ ok: true, value: [] }) } } });
    expect(screen.queryByRole('option', { name: /Ada Lovelace/ })).not.toBeInTheDocument();
    expect(await screen.findByText('No people found')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.23 finds the people for the typed query and mentions the one chosen', async () => {
    const { user, type, view, lastBlock } = await setup();
    type('Ask @a');
    expect(await findPerson(/Ada Lovelace/)).toBeInTheDocument();
    // People only: the document's mentions name a person.
    expect(screen.queryByRole('option', { name: 'Analysts' })).not.toBeInTheDocument();
    type('da L');
    await waitFor(() =>
      expect(find).toHaveBeenLastCalledWith('ada L', { signal: expect.any(AbortSignal) }),
    );
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(menu()).toBeNull());
    expect(mentionsIn(view)).toEqual([{ userId: 'u1', label: 'Ada Lovelace' }]);
    // The mention takes the typed text's place, a space after it.
    expect(lastBlock()?.childCount).toBe(3);
    expect(lastBlock()?.lastChild?.text).toBe(' ');
    expect(onMention).toHaveBeenCalledWith(PEOPLE[0]);
  });

  it('DOCE-EDITOR-4.23 leaves a candidate-confirming key to the input method', async () => {
    const { type, view } = await setup();
    type('@ada');
    await findPerson(/Ada Lovelace/);
    // eslint-disable-next-line testing-library/prefer-user-event -- an IME confirmation after compositionend has key code 229
    fireEvent.keyDown(view.dom, { key: 'Enter', keyCode: 229 });
    expect(mentionsIn(view)).toEqual([]);
  });

  it('DOCE-EDITOR-4.23 shows each person with their picture and second line', async () => {
    const { type } = await setup();
    type('@ada');
    const option = await findPerson(/Ada Lovelace/);
    expect(option).toHaveTextContent('Analyst');
    expect(option.querySelector('.ui-avatar')).not.toBeNull();
  });

  it('DOCE-EDITOR-4.23 says when nobody matches, and closes on Escape', async () => {
    const { user, type } = await setup();
    type('@zz');
    expect(await screen.findByText('No people found')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('No people found')).not.toBeInTheDocument());
  });

  it('DOCE-EDITOR-4.23 opens nothing while the writer cannot edit', async () => {
    const { type } = await setup({ isEditable: false });
    type('@a');
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    expect(menu()).toBeNull();
  });
});
