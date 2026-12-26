import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type Command, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Harness,
  host,
  initial,
  PARAGRAPH,
  seen,
  text,
  thread,
} from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { countCommits } from '../../../test/render-counts.js';
import { listCommentAnchors } from '../../engine/index.js';
import { listSuggestions } from '../../engine/suggestion-decisions.js';
import { createMemoryHost } from '../../host/index.js';
import { createEditorContext } from '../document-editor/editor-context.js';
import type { DocumentEditorHandle } from '../document-editor/editor-handle.js';
import { DEFAULT_EDITOR_LABELS } from '../document-editor/editor-labels.js';
import { DocumentCommentsPanel } from './comments-panel.js';

installEditorDom();

// A host whose threads mention Ada, written by Grace, one open and one resolved.
const mentioning = () =>
  createMemoryHost({
    person: { id: 'ada', name: 'Ada Lovelace' },
    people: [{ id: 'grace', name: 'Grace Hopper' }],
    comments: {
      threads: {
        doc: [
          {
            ...thread('open', 'open', ''),
            entries: [
              {
                id: 'open-1',
                author: 'grace',
                text: 'Over to @[Ada Lovelace](ada), **please**',
                createdAt: '2026-01-02T03:04:05Z',
              },
            ],
          },
          {
            ...thread('done', 'resolved', ''),
            entries: [
              { id: 'done-1', author: 'grace', text: 'Old', createdAt: '2026-01-02T03:04:05Z' },
            ],
          },
        ],
      },
    },
  });

const panel = () => screen.getByRole('region', { name: 'All comments' });

// Types a word at the end of the document, away from every thread.
const typeAtEnd: Command = (state, dispatch) => {
  dispatch?.(state.tr.insertText(' omega', TextSelection.atEnd(state.doc).head));
  return true;
};

// Deletes the text of the document's one suggestion, which takes the suggestion away.
const deleteSuggested: Command = (state, dispatch) => {
  const [suggestion] = listSuggestions(state.doc);
  if (!suggestion) return false;
  dispatch?.(state.tr.delete(suggestion.from, suggestion.to));
  return true;
};

// Puts the caret inside the anchor of a thread.
const caretIn =
  (threadId: string): Command =>
  (state, dispatch) => {
    const anchor = listCommentAnchors(state.doc).find((each) => each.thread === threadId);
    if (!anchor) return false;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, anchor.from + 1)));
    return true;
  };

describe('DocumentCommentsPanel', () => {
  it('DOCE-COMMENTS-4.1 lists suggestions with Accept and Reject in reading order', async () => {
    const user = userEvent.setup();
    render(<Harness host={host()} panel />);
    const list = panel();
    await within(list).findByText('Is blue right?');
    const suggestion = list.querySelector('.de-comments-panel__suggestion');
    if (!(suggestion instanceof HTMLElement)) throw new Error('The suggestion should be listed.');
    expect(within(suggestion).getByText('epsilon')).toBeInTheDocument();
    // The thread on "blue" comes before the suggestion on "epsilon".
    const thread = list.querySelector('.de-comments-panel__thread');
    expect(thread?.compareDocumentPosition(suggestion)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(within(suggestion).getByRole('button', { name: 'Accept' }));
    expect(seen.state && listSuggestions(seen.state.doc)).toEqual([]);
    await waitFor(() =>
      expect(list.querySelector('.de-comments-panel__suggestion')).not.toBeInTheDocument(),
    );
  });

  it('DOCE-COMMENTS-4.1 offers no decision to a panel that may not decide', async () => {
    render(<Harness host={host()} panel={{ canDecide: false }} />);
    const list = panel();
    await within(list).findByText('epsilon');
    expect(within(list).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-4.2 counts each filter and counts mentions of the reader as theirs', async () => {
    const user = userEvent.setup();
    render(<Harness host={mentioning()} panel />);
    const list = panel();
    await within(list).findAllByText('Ada Lovelace');
    // Her suggestion's card names her too, though she wrote no comment on it.
    const suggestion = list.querySelector('.de-comments-panel__suggestion');
    expect(suggestion).toHaveTextContent('Ada Lovelace');
    const filter = within(list).getByRole('radiogroup', { name: 'Show' });
    // Open: the open thread and the suggestion; all: the resolved thread too; mine: the thread
    // that mentions Ada and her own suggestion.
    expect(within(filter).getByRole('radio', { name: /Open.*2/ })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: /All.*3/ })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: /Mine.*2/ })).toBeInTheDocument();
    await user.click(within(filter).getByRole('radio', { name: /Mine/ }));
    expect(within(list).queryByText('Old')).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-4.2 names the filters with the host’s words', async () => {
    const labels = { filterOpen: 'Unresolved', filterAll: 'Every thread', filterMine: 'Mine only' };
    render(<Harness host={mentioning()} panel={{ labels }} />);
    const filter = await within(panel()).findByRole('radiogroup', { name: 'Show' });
    expect(within(filter).getByRole('radio', { name: /Unresolved/ })).toBeChecked();
    expect(within(filter).getByRole('radio', { name: /Every thread/ })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: /Mine only/ })).toBeInTheDocument();
  });

  it('DOCE-COMMENTS-2.11 offers no decision on a suggestion’s thread whose marks are gone, which stays open', async () => {
    const store = createMemoryHost({
      person: { id: 'ada', name: 'Ada Lovelace' },
      comments: {
        threads: { doc: [{ ...thread('lost', 'open', 'Still here'), suggestion: 'gone' }] },
      },
    });
    render(<Harness host={store} panel />);
    const card = (await within(panel()).findByText('Still here')).closest('[role="group"]');
    if (!(card instanceof HTMLElement)) throw new Error('The thread should be listed.');
    expect(within(card).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    const listed = await store.comments?.list('doc');
    expect(listed?.ok && listed.value[0]?.state).toBe('open');
  });

  it('DOCE-COMMENTS-4.2 hides the threads the reader is not the audience of', async () => {
    render(
      <Harness
        host={host()}
        options={{ audience: (each) => each.id !== 'open' }}
        panel={{ audience: (each) => each.id !== 'open' }}
      />,
    );
    await within(panel()).findByText('epsilon');
    expect(screen.queryByText('Is blue right?')).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-4.2 filters the margin to the reader’s own threads', async () => {
    const store = createMemoryHost({
      person: { id: 'ada', name: 'Ada Lovelace' },
      people: [{ id: 'grace', name: 'Grace Hopper' }],
      comments: {
        threads: {
          doc: [{ ...thread('open', 'open', 'Not mine'), entries: [] }],
        },
      },
    });
    render(
      <Harness
        host={store}
        options={{ filter: 'mine' }}
        content={[
          ...PARAGRAPH.slice(0, 5),
          text('zeta', [{ type: 'insertion', attrs: { id: 's2', author: 'grace' } }]),
          text('epsilon', [{ type: 'insertion', attrs: { id: 's1', author: 'ada' } }]),
        ]}
      />,
    );
    const margin = screen.getByRole('list', { name: 'Comments' });
    expect(await within(margin).findByText('epsilon')).toBeInTheDocument();
    expect(within(margin).queryByText('zeta')).not.toBeInTheDocument();
    expect(within(margin).queryByRole('group', { name: 'Comment thread' })).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-3.7 draws a card again only when what it shows changes, not as the reader types elsewhere', async () => {
    // The host's actions are asked for each time a comment is drawn, in the margin and the panel.
    const inMargin = vi.fn(() => []);
    const inPanel = vi.fn(() => []);
    const handle = createRef<DocumentEditorHandle>();
    render(
      <Harness
        host={host()}
        handleRef={handle}
        options={{ commentActions: inMargin }}
        panel={{ commentActions: inPanel }}
      />,
    );
    await within(panel()).findAllByText('Ada Lovelace');
    await waitFor(() => expect(handle.current).not.toBeNull());
    const drawn = { margin: inMargin.mock.calls.length, panel: inPanel.mock.calls.length };
    const counts = await countCommits(async () => {
      act(() => {
        handle.current?.run(typeAtEnd);
      });
      await waitFor(() => expect(seen.state?.doc.textContent).toContain('omega'));
    });
    // Not even the margin's entries around the cards draw: the margin keeps its cards' renderer.
    expect(counts.drawn['AnnotationCardEntry'] ?? 0).toBe(0);
    // Nor the panel: its lists, counts and the card at the caret are as they were.
    expect(counts.drawn['CommentsPanelList'] ?? 0).toBe(0);
    expect(inPanel).toHaveBeenCalledTimes(drawn.panel);
    expect(inMargin).toHaveBeenCalledTimes(drawn.margin);
    // The card the caret moves into is drawn again, as the active one.
    act(() => {
      handle.current?.run(caretIn('open'));
    });
    const card = within(panel()).getByRole('group', { name: 'Comment thread' });
    await waitFor(() => expect(card).toHaveAttribute('data-selected', 'true'));
    expect(inPanel.mock.calls.length).toBeGreaterThan(drawn.panel);
    // The document losing its suggestion takes its card and its count away, in the render after.
    const open = within(panel()).getByRole('radio', { name: /Open/ });
    const before = open.textContent;
    expect(panel().querySelector('.de-comments-panel__suggestion')).toBeInTheDocument();
    act(() => {
      handle.current?.run(deleteSuggested);
    });
    await waitFor(() =>
      expect(panel().querySelector('.de-comments-panel__suggestion')).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(open).not.toHaveTextContent(before));
  });

  it('DOCE-COMMENTS-2.11 DOCE-COMMENTS-2.3 lists its cards as a list, and hands keyboard focus on when a card goes', async () => {
    const user = userEvent.setup();
    render(<Harness host={host()} panel options={{ placement: 'pane' }} />);
    // The panel's own list comes first; each card holds a list of its comments.
    const [list] = within(panel()).getAllByRole('list');
    if (!list) throw new Error('The panel should list its cards.');
    await within(list).findByText('Is blue right?');
    // Each card is an item of the list; a thread's comments are a list of their own inside it.
    const thread = list.querySelector<HTMLElement>(':scope > .de-comments-panel__thread');
    const suggestion = list.querySelector<HTMLElement>(':scope > .de-comments-panel__suggestion');
    if (!thread || !suggestion) throw new Error('The thread and the suggestion should be listed.');
    expect(thread).toHaveAttribute('role', 'listitem');
    expect(suggestion).toHaveAttribute('role', 'listitem');
    // The decided suggestion's card goes: the thread's, before it, takes focus.
    await user.click(within(suggestion).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(thread).toHaveFocus());
    // The resolved thread's card goes too, and the list itself takes focus.
    await user.click(within(thread).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(list).toHaveFocus());
  });

  it('DOCE-COMMENTS-4.6 makes the card the caret is in the active one, as the margin does', async () => {
    const user = userEvent.setup();
    render(<Harness host={host()} panel />);
    const list = panel();
    await within(list).findByText('Is blue right?');
    const [show] = within(list).getAllByRole('button', { name: 'Show in document' });
    if (!show) throw new Error('The thread should offer to show its text.');
    await user.click(show);
    const card = within(list).getByRole('group', { name: 'Comment thread' });
    await waitFor(() => expect(card).toHaveAttribute('data-selected', 'true'));
  });

  it('DOCE-COMMENTS-3.7 lists the threads of the editor whose context it is given, outside that editor', async () => {
    const state = initial();
    const view = new EditorView(document.createElement('div'), { state });
    const context = createEditorContext(view, state, {
      isEditable: true,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const { comments, identity } = host();
    if (!comments) throw new Error('The host keeps no comments.');
    render(
      <DocumentCommentsPanel
        context={context}
        documentId="doc"
        anchoredAs="cards"
        host={{ comments, identity }}
      />,
    );
    expect(await screen.findByText('Is blue right?')).toBeVisible();
    view.destroy();
  });

  it('DOCE-HOST-1.31 takes the host in one prop and draws nothing again for a new object holding the same adapters', async () => {
    const state = initial();
    const view = new EditorView(document.createElement('div'), { state });
    const context = createEditorContext(view, state, {
      isEditable: true,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const { comments, identity } = host();
    if (!comments) throw new Error('The host keeps no comments.');
    const shown = (adapters: { comments: typeof comments; identity: typeof identity }) => (
      <DocumentCommentsPanel
        context={context}
        documentId="doc"
        anchoredAs="cards"
        host={adapters}
      />
    );
    const { rerender } = render(shown({ comments, identity }));
    expect(await screen.findByText('Is blue right?')).toBeVisible();
    const again = await countCommits(() => {
      rerender(shown({ comments, identity }));
    });
    expect(again.drawn['CommentsPanelList'] ?? 0).toBe(0);
    // Another comment store is another host: the panel lists its threads.
    const other = createMemoryHost({
      person: { id: 'ada', name: 'Ada Lovelace' },
      comments: { threads: { doc: [thread('other', 'open', 'Is green right?')] } },
    });
    if (!other.comments) throw new Error('The host keeps no comments.');
    rerender(shown({ comments: other.comments, identity }));
    expect(await screen.findByText('Is green right?')).toBeVisible();
    view.destroy();
  });
});
