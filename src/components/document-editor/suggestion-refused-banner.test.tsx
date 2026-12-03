import { act, render, screen, waitFor, within } from '@testing-library/react';
import { Fragment, Slice } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { createRef, type Ref, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing, suggestTransaction } from '../../engine/index.js';
import { markChangeNotMerged } from '../../engine/suggestion-refusal.js';
import { type EditorCapabilities, FULL_CAPABILITIES } from '../../host/capabilities.js';
import { BASE_TEMPLATE, readDocumentFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

const initial = (text = 'Body') =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

interface HarnessProps {
  readonly handle: Ref<DocumentEditorHandle>;
  readonly start?: EditorState;
  readonly suggesting?: boolean;
  readonly capabilities?: EditorCapabilities;
}

function Harness({ handle, start = initial(), suggesting = true, capabilities }: HarnessProps) {
  const [state, setState] = useState(start);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={BASE_TEMPLATE}
      layout="web"
      suggesting={suggesting}
      capabilities={capabilities}
      author="writer"
      handleRef={handle}
      aria-label="Report"
    />
  );
}

// Where the paragraph's text starts.
function textStart(state: EditorState): number {
  let at = 0;
  state.doc.descendants((node, pos) => {
    if (!at && node.isText) at = pos;
    return !at;
  });
  return at;
}

// Where a text occurs in a document, the first time.
function positionOf(state: EditorState, value: string): number {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  return at;
}

// A paragraph another writer suggested splitting before " the desk": its struck original first.
// A pending paste of two paragraphs into a paragraph by another writer, which strikes the
// paragraph whole and adds the blocks the paste makes of it after it.
// A paragraph replaced whole while suggesting, as typing over it after Select All does: the
// original is struck whole and the new paragraphs are suggested after it.
function pendingReplacement(): EditorState {
  const state = initial('Reports go to the desk.');
  const $text = state.doc.resolve(positionOf(state, 'Reports'));
  const paragraph = (text: string) =>
    state.schema.nodes.paragraph?.create(null, state.schema.text(text)) ?? state.schema.text(text);
  const slice = new Slice(Fragment.from([paragraph('first'), paragraph('second')]), 0, 0);
  const tr = state.tr.replace($text.before(), $text.after(), slice);
  const suggested = suggestTransaction(tr, state, { author: 'ada' });
  return suggested ? state.apply(suggested) : state;
}

// Wraps the selected blocks in a bulleted list.
const wrapInBullets: Command = (state, dispatch) => {
  const bullets = state.schema.nodes.bullet_list;
  return bullets ? wrapInList(bullets)(state, dispatch) : false;
};

installEditorDom();

describe('a change suggest mode refused', () => {
  it('DOCE-EDITOR-7.8 DOCE-SUGGESTIONS-1.5 tells the writer why until their next change', async () => {
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness handle={handle} />);
    await act(() => handle.current?.whenSettled());
    act(() => {
      handle.current?.run((state, dispatch) => {
        const inside = state.tr.setSelection(TextSelection.create(state.doc, textStart(state)));
        dispatch?.(inside);
        return true;
      });
      handle.current?.run(wrapInBullets);
    });
    const region = await screen.findByRole('region', { name: 'Document notices' });
    const banner = region.querySelector('[data-banner="suggestion-refused"]');
    expect(banner).toBeInTheDocument();
    expect(within(region).getByText('This change was not made')).toBeInTheDocument();
    let listed = false;
    handle.current?.view()?.state.doc.descendants((node) => {
      listed ||= node.type.name === 'bullet_list';
    });
    expect(listed).toBe(false);
    act(() => {
      handle.current?.run((state, dispatch) => {
        dispatch?.(state.tr.insertText('x'));
        return true;
      });
    });
    await waitFor(() =>
      expect(document.querySelector('[data-banner="suggestion-refused"]')).not.toBeInTheDocument(),
    );
  });

  it('DOCE-EDITOR-7.8 DOCE-SUGGESTIONS-1.8 refuses typing in the struck original of a pending replacement without suggesting', async () => {
    const handle = createRef<DocumentEditorHandle>();
    const start = pendingReplacement();
    render(<Harness handle={handle} start={start} suggesting={false} />);
    await act(() => handle.current?.whenSettled());
    act(() => {
      handle.current?.run((state, dispatch) => {
        dispatch?.(state.tr.insertText('XX', positionOf(state, 'go')));
        return true;
      });
    });
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(
      within(region).getByText(/accepting the suggestion would remove what you change in it/),
    ).toBeInTheDocument();
    expect(handle.current?.view()?.state.doc.textContent).not.toContain('XX');
    // Typing in a block the replacement suggests is made as it is.
    act(() => {
      handle.current?.run((state, dispatch) => {
        let half = -1;
        state.doc.descendants((node, pos) => {
          if (half < 0 && node.attrs.suggestionSplitKind === 'insertion') half = pos + 1;
          return half < 0;
        });
        dispatch?.(state.tr.insertText('YY', half));
        return true;
      });
    });
    expect(handle.current?.view()?.state.doc.textContent).toContain('YYfirst');
  });

  it('DOCE-EDITOR-7.8 DOCE-COLLAB-4.13 tells the writer of a change that no longer fitted after another writer’s', async () => {
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness handle={handle} suggesting={false} />);
    await act(() => handle.current?.whenSettled());
    act(() => {
      handle.current?.run((state, dispatch) => {
        dispatch?.(markChangeNotMerged(state.tr.insertText('Shared ', textStart(state))));
        return true;
      });
    });
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(within(region).getByText('This change was not made')).toBeInTheDocument();
    expect(
      within(region).getByText(/Another writer changed the same place at the same moment/),
    ).toBeInTheDocument();
    expect(within(region).queryByText(/Stop suggesting/)).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.8 DOCE-SUGGESTIONS-1.15 refuses typing in another writer’s suggestion to a writer who may not decide', async () => {
    const state = initial('Reports go to the desk.');
    let start = state;
    const typed = state.tr.insertText('NEW ', positionOf(state, 'desk'));
    const suggested = suggestTransaction(typed, state, { author: 'ada' });
    if (suggested) start = state.apply(suggested);
    const handle = createRef<DocumentEditorHandle>();
    render(
      <Harness
        handle={handle}
        start={start}
        suggesting={false}
        capabilities={{ ...FULL_CAPABILITIES, decide: false }}
      />,
    );
    await act(() => handle.current?.whenSettled());
    const typeAt = (value: string, offset: number) =>
      act(() => {
        handle.current?.run((each, dispatch) => {
          dispatch?.(each.tr.insertText('X', positionOf(each, value) + offset));
          return true;
        });
      });
    typeAt('NEW', 1);
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(
      within(region).getByText(/only someone who may accept and reject suggestions can do/),
    ).toBeInTheDocument();
    expect(handle.current?.view()?.state.doc.textContent).toContain('the NEW desk');
    // Beside it, the writer edits as before.
    typeAt('NEW', 0);
    expect(handle.current?.view()?.state.doc.textContent).toContain('the XNEW desk');
  });
});
