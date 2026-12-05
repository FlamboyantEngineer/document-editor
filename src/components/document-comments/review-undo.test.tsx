import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { Harness, host, seen } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import {
  listCommentAnchors,
  listSuggestions,
  redoCommand,
  undoCommand,
} from '../../engine/index.js';
import { acceptSuggestion } from '../../engine/suggestion-decisions.js';
import type { DocumentEditorHandle } from '../document-editor/editor-handle.js';

installEditorDom();

// Types a letter at the start of the paragraph, an edit for undo to take back.
const typeLetter = (handle: DocumentEditorHandle | null) =>
  act(() => {
    handle?.run((state, dispatch) => {
      dispatch?.(state.tr.insertText('Z', 2));
      return true;
    });
  });

const step = (handle: DocumentEditorHandle | null, command: typeof undoCommand) =>
  act(() => {
    handle?.run(command);
  });

async function threadsOf(store: ReturnType<typeof host>) {
  const listed = await store.comments?.list('doc');
  return listed?.ok ? listed.value : [];
}

describe('Undo and the comment threads', () => {
  it('DOCE-COMMENTS-2.42 leaves a resolved thread resolved, its anchor too, when undo takes back the edits', async () => {
    const user = userEvent.setup();
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} handleRef={handle} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    await within(margin).findByText('Is blue right?');
    await user.click(expectPresent(within(margin).getAllByRole('button', { name: 'Resolve' })[0]));
    await waitFor(() =>
      expect(within(margin).queryByText('Is blue right?')).not.toBeInTheDocument(),
    );
    typeLetter(handle.current);
    step(handle.current, undoCommand);
    step(handle.current, undoCommand);
    expect(seen.state?.doc.textContent).toBe('Alpha blue gamma delta epsilon');
    expect(seen.state && listCommentAnchors(seen.state.doc)[0]).toMatchObject({
      thread: 'open',
      state: 'resolved',
    });
    expect((await threadsOf(store))[0]).toMatchObject({ id: 'open', state: 'resolved' });
  });

  it('DOCE-COMMENTS-2.42 keeps the anchor of a thread just started when undo takes back the edits', async () => {
    const user = userEvent.setup();
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} select="gamma" handleRef={handle} />);
    await user.click(await screen.findByRole('button', { name: 'Comment' }));
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'On gamma');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(seen.state && listCommentAnchors(seen.state.doc).map((each) => each.text)).toContain(
        'gamma',
      ),
    );
    step(handle.current, undoCommand);
    expect(seen.state && listCommentAnchors(seen.state.doc).map((each) => each.text)).toContain(
      'gamma',
    );
  });

  it('DOCE-COMMENTS-2.42 opens the thread of an accepted suggestion again on undo, and records the decision again on redo', async () => {
    const user = userEvent.setup();
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} handleRef={handle} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    const card = (await within(margin).findByText('epsilon')).closest('[role="listitem"]');
    if (!(card instanceof HTMLElement)) throw new Error('The suggestion should show.');
    await user.click(within(card).getByText('epsilon'));
    await user.type(within(card).getByRole('textbox', { name: 'Reply' }), 'Keep it?');
    await user.click(within(card).getByRole('button', { name: 'Reply' }));
    await within(card).findByText('Keep it?');
    await user.click(within(card).getByRole('button', { name: 'Accept' }));
    const discussed = async () => (await threadsOf(store)).find((each) => each.suggestion === 's1');
    await waitFor(async () =>
      expect(await discussed()).toMatchObject({
        state: 'resolved',
        decision: { decision: 'accept' },
      }),
    );
    step(handle.current, undoCommand);
    expect(seen.state && listSuggestions(seen.state.doc).map((each) => each.id)).toEqual(['s1']);
    await waitFor(async () => expect(await discussed()).toMatchObject({ state: 'open' }));
    expect((await discussed())?.decision ?? null).toBeNull();
    step(handle.current, redoCommand);
    expect(seen.state && listSuggestions(seen.state.doc)).toEqual([]);
    await waitFor(async () =>
      expect(await discussed()).toMatchObject({
        state: 'resolved',
        decision: { decision: 'accept' },
      }),
    );
  });
  it('DOCE-COMMENTS-2.46 returns a thread resolved before its suggestion was accepted to resolved on undo', async () => {
    const user = userEvent.setup();
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} handleRef={handle} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    const card = (await within(margin).findByText('epsilon')).closest('[role="listitem"]');
    if (!(card instanceof HTMLElement)) throw new Error('The suggestion should show.');
    await user.click(within(card).getByText('epsilon'));
    await user.type(within(card).getByRole('textbox', { name: 'Reply' }), 'Fine as is.');
    await user.click(within(card).getByRole('button', { name: 'Reply' }));
    await within(card).findByText('Fine as is.');
    const discussed = async () => (await threadsOf(store)).find((each) => each.suggestion === 's1');
    const id = (await discussed())?.id ?? '';
    await act(async () => {
      await store.comments?.setState('doc', id, 'resolved');
    });
    const resolved = await discussed();
    step(handle.current, acceptSuggestion('s1'));
    await waitFor(async () =>
      expect(await discussed()).toMatchObject({ decision: { decision: 'accept' } }),
    );
    step(handle.current, undoCommand);
    await waitFor(async () => expect((await discussed())?.decision ?? null).toBeNull());
    expect(await discussed()).toMatchObject({
      state: 'resolved',
      resolvedBy: resolved?.resolvedBy,
      resolvedAt: resolved?.resolvedAt,
    });
  });
});
