import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { createRef, type Ref, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import { createDocumentKeys } from '../../engine/document-editing.js';
import { createDocumentEditing, getSuggestionRefusal, markRemote } from '../../engine/index.js';
import { BASE_TEMPLATE, readDocumentFile } from '../../model/index.js';
import { isFunction } from '../../utils/value-guards.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

// The edit lock's refusal told to the writer (DOCE-EDITING-4.1, DOCE-EDITOR-7.8): a change that
// touches a locked position is not made, and a notice says so, once for each refusal.

const NOTICE = 'Part of the selection is locked, so nothing changed';

// A host's lock of every position in a text block whose text starts with "Locked".
function isLockedBlock(doc: ProseMirrorNode, pos: number): boolean {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.isTextblock) return node.textContent.startsWith('Locked');
  }
  return false;
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

const initial = (locked: string, filter?: Plugin) =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [paragraph('Open text'), paragraph(locked), paragraph('More text')],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: [
      ...createDocumentEditing(documentSchema, { isLocked: isLockedBlock }),
      ...(filter ? [filter] : []),
    ],
  });

function Harness({
  handle,
  suggesting,
  editor,
  locked = 'Locked text',
  filter,
}: {
  handle: Ref<DocumentEditorHandle>;
  suggesting: boolean;
  editor: Pick<DocumentEditorProps, 'events' | 'onContentChange'>;
  locked?: string;
  filter?: Plugin | undefined;
}) {
  const [shown, setShown] = useState(() => ({ locked, state: initial(locked, filter) }));
  if (shown.locked !== locked) setShown({ locked, state: initial(locked, filter) });
  return (
    <DocumentEditor
      {...editor}
      state={shown.state}
      onStateChange={(next) =>
        setShown((current) => ({
          locked,
          state: isFunction(next) ? next(current.state) : next,
        }))
      }
      template={BASE_TEMPLATE}
      layout="web"
      isSuggesting={suggesting}
      author="writer"
      handleRef={handle}
      aria-label="Report"
    />
  );
}

// Where a text occurs in a document, the first time.
function positionOf(doc: ProseMirrorNode, value: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  return at;
}

// Types an x over the selection.
const typeX: Command = (state, dispatch) => Boolean(dispatch?.(state.tr.insertText('x')));

// Selects from the first paragraph's text into the last's, across the locked one.
const selectAcross: Command = (state, dispatch) => {
  const from = positionOf(state.doc, 'Open') + 2;
  const to = positionOf(state.doc, 'More') + 2;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  return true;
};

const caretIn =
  (value: string): Command =>
  (state, dispatch) => {
    const at = positionOf(state.doc, value) + 2;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, at)));
    return true;
  };

// The writer's actions over the selection, as their keys and the clipboard make them.
const ACTIONS: readonly (readonly [string, Command])[] = [
  ['typing', typeX],
  ['Backspace and Delete', (state, dispatch) => Boolean(dispatch?.(state.tr.deleteSelection()))],
  [
    'Enter',
    (state, dispatch, view) =>
      expectPresent(createDocumentKeys(state.schema).Enter)(state, dispatch, view),
  ],
  [
    'paste',
    (state, dispatch) =>
      Boolean(dispatch?.(state.tr.replaceSelectionWith(state.schema.text('pasted')))),
  ],
  [
    'formatting',
    (state, dispatch) => {
      const bold = expectPresent(state.schema.marks.strong);
      return Boolean(
        dispatch?.(state.tr.addMark(state.selection.from, state.selection.to, bold.create())),
      );
    },
  ],
];

installEditorDom();

async function mounted(
  suggesting: boolean,
  editor: Pick<DocumentEditorProps, 'events' | 'onContentChange'> = {},
  filter?: Plugin,
) {
  const handle = createRef<DocumentEditorHandle>();
  render(<Harness handle={handle} suggesting={suggesting} editor={editor} filter={filter} />);
  await act(() => handle.current?.whenSettled());
  return expectPresent(handle.current);
}

const documentText = (handle: DocumentEditorHandle) =>
  expectPresent(handle.view()).state.doc.textContent;

describe("the edit lock's refusal", () => {
  it('DOCE-EDITOR-6.1 tells the host only of the content the editor commits', async () => {
    const changes: string[] = [];
    const handle = await mounted(true, {
      onContentChange: (tr) => changes.push(tr.doc.textContent),
    });
    act(() => {
      handle.run(selectAcross);
      handle.run(typeX);
    });
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(changes).toEqual([]);
    act(() => {
      handle.run(caretIn('Open'));
      handle.run(typeX);
    });
    expect(changes).toEqual([documentText(handle)]);
  });

  it('DOCE-EDITOR-6.1 reports a dropped edit only to the engine’s transaction listener', async () => {
    const changes: string[] = [];
    const attempts: string[] = [];
    const handle = await mounted(false, {
      onContentChange: (tr) => changes.push(tr.doc.textContent),
      events: {
        onTransaction(tr) {
          if (tr.docChanged) attempts.push(tr.doc.textContent);
        },
        dispatchTransaction(tr, _view, commit) {
          if (!tr.docChanged) commit.applyDefault();
        },
      },
    });
    const before = documentText(handle);
    act(() => {
      handle.run(caretIn('Open'));
      handle.run(typeX);
    });
    expect(attempts).toEqual(['Opxen textLocked textMore text']);
    expect(changes).toEqual([]);
    expect(documentText(handle)).toBe(before);
  });

  it('DOCE-EDITOR-6.1 reports an explicit host override once when its state commits', async () => {
    const changes: { text: string; remote: boolean }[] = [];
    const handle = await mounted(false, {
      onContentChange: (tr, cause) =>
        changes.push({ text: tr.doc.textContent, remote: cause.remote }),
      events: {
        dispatchTransaction(tr, view, commit) {
          if (!tr.docChanged) {
            commit.applyDefault();
            return;
          }
          const override = markRemote(view.state.tr.insertText('y'));
          commit.applyDefault(override);
          commit.applyDefault(override);
        },
      },
    });
    act(() => {
      handle.run(caretIn('Open'));
      handle.run(typeX);
    });
    expect(documentText(handle)).toBe('Opyen textLocked textMore text');
    expect(changes).toEqual([{ text: documentText(handle), remote: true }]);
  });

  it('DOCE-EDITOR-6.1 skips a change a plugin filters', async () => {
    const changes: string[] = [];
    const filter = new Plugin({ filterTransaction: (tr) => !tr.doc.textContent.startsWith('Opx') });
    const handle = await mounted(
      false,
      { onContentChange: (tr) => changes.push(tr.doc.textContent) },
      filter,
    );
    const before = documentText(handle);
    act(() => {
      handle.run(caretIn('Open'));
      handle.run(typeX);
    });
    expect(documentText(handle)).toBe(before);
    expect(changes).toEqual([]);
  });

  it('DOCE-EDITING-4.1 DOCE-SUGGESTIONS-1.1 keeps the edit lock and suggestions when the host applies its default commit', async () => {
    const handle = await mounted(true, {
      events: {
        dispatchTransaction(_tr, _view, commit) {
          commit.applyDefault();
        },
      },
    });
    act(() => {
      handle.run(selectAcross);
      handle.run(typeX);
    });
    expect(getSuggestionRefusal(expectPresent(handle.view()).state)?.reason).toBe('locked');
    act(() => {
      handle.run(caretIn('Open'));
      handle.run(typeX);
    });
    expect(screen.getByRole('insertion')).toHaveTextContent('x');
  });

  for (const suggesting of [false, true]) {
    for (const [name, action] of ACTIONS) {
      it(`DOCE-EDITING-4.1 DOCE-EDITOR-7.8 says ${name} over a selection that reaches a locked block changed nothing${suggesting ? ', suggesting' : ''}`, async () => {
        const handle = await mounted(suggesting);
        const before = documentText(handle);
        act(() => {
          handle.run(selectAcross);
          handle.run(action);
        });
        const region = await screen.findByRole('region', { name: 'Document notices' });
        expect(within(region).getByText(NOTICE)).toBeInTheDocument();
        expect(documentText(handle)).toBe(before);
        expect(getSuggestionRefusal(expectPresent(handle.view()).state)?.reason).toBe('locked');
      });
    }
  }

  it('DOCE-EDITING-4.1 DOCE-EDITOR-7.8 says typing inside a locked block changed nothing, and goes at the next change', async () => {
    const handle = await mounted(false);
    act(() => {
      handle.run(caretIn('Locked'));
      handle.run((state, dispatch) => Boolean(dispatch?.(state.tr.insertText('x'))));
    });
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(documentText(handle)).toContain('Locked text');
    act(() => {
      handle.run(caretIn('Open'));
      handle.run((state, dispatch) => Boolean(dispatch?.(state.tr.insertText('y'))));
    });
    await waitFor(() => expect(screen.queryByText(NOTICE)).not.toBeInTheDocument());
    expect(documentText(handle)).toContain('Opyen');
  });

  it('DOCE-EDITOR-7.8 tells each refusal once, a dismissed notice coming back at the next', async () => {
    const handle = await mounted(false);
    act(() => {
      handle.run(selectAcross);
      handle.run(typeX);
    });
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(within(region).getAllByText(NOTICE)).toHaveLength(1);
    act(() => {
      within(region)
        .getByRole('button', { name: /dismiss|close/i })
        .click();
    });
    await waitFor(() => expect(screen.queryByText(NOTICE)).not.toBeInTheDocument());
    act(() => {
      handle.run(typeX);
    });
    expect(await screen.findAllByText(NOTICE)).toHaveLength(1);
  });

  it('DOCE-EDITOR-7.8 shows the first refusal after the host replaces the document', async () => {
    const user = userEvent.setup();
    const handle = createRef<DocumentEditorHandle>();
    const { rerender } = render(<Harness handle={handle} suggesting={false} editor={{}} />);
    await act(() => handle.current?.whenSettled());
    const typeAcrossLock = () =>
      act(() => {
        expectPresent(handle.current).run(selectAcross);
        expectPresent(handle.current).run(typeX);
      });
    typeAcrossLock();
    const region = await screen.findByRole('region', { name: 'Document notices' });
    await user.click(within(region).getByRole('button', { name: /dismiss|close/i }));
    await waitFor(() => expect(screen.queryByText(NOTICE)).not.toBeInTheDocument());
    rerender(<Harness handle={handle} suggesting={false} editor={{}} locked="Locked again" />);
    expect(screen.getByText('Locked again')).toBeInTheDocument();
    typeAcrossLock();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
  });
});
