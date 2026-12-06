import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Harness, seen, text } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import type { Suggestion } from '../../engine/suggestion-decisions.js';
import { type CommentThread, createMemoryHost } from '../../host/index.js';
import type { StoredNode } from '../../model/index.js';
import { findCommentItems } from './comment-items.js';
import { suggestionThreadOf } from './suggestion-thread-lookup.js';
import { threadDecisions } from './use-decision-records.js';
import { planSuggestionThreads } from './use-suggestion-threads.js';

installEditorDom();

const suggestion = (id: string, fields: Partial<Suggestion> = {}): Suggestion => ({
  id,
  author: 'ada',
  thread: null,
  from: 1,
  to: 2,
  inserted: '',
  deleted: '',
  formatted: true,
  formats: [],
  objects: [],
  breaks: [],
  ...fields,
});

const thread = (id: string, fields: Partial<CommentThread> = {}): CommentThread => ({
  id,
  state: 'open',
  quote: 'blue',
  suggestion: null,
  entries: [],
  ...fields,
});

const threadsOf = (...threads: CommentThread[]) =>
  new Map(threads.map((each) => [each.id, each] as const));

// Ada's change of "blue" to bold, a suggestion of formatting alone, whose mark names no thread.
const BOLDED: readonly StoredNode[] = [
  text('Alpha '),
  text('blue', [
    { type: 'bold' },
    { type: 'formatChange', attrs: { id: 'f1', author: 'ada', before: [] } },
  ]),
  text(' gamma'),
];

const storeWith = (threads: CommentThread[]) =>
  createMemoryHost({
    person: { id: 'ada', name: 'Ada Lovelace' },
    comments: { threads: { doc: threads } },
  });

// The margin's card of the one suggestion.
async function suggestionCard(): Promise<HTMLElement> {
  const margin = screen.getByRole('list', { name: 'Comments' });
  const group = await within(margin).findByRole('group', { name: 'Suggestion' });
  const card = group.closest('[role="listitem"]');
  if (!(card instanceof HTMLElement)) throw new Error('The suggestion should show.');
  return card;
}

async function stored(store: ReturnType<typeof storeWith>) {
  const listed = await store.comments?.list('doc');
  return listed?.ok ? listed.value.filter((each) => each.state !== 'deleted') : [];
}

describe('suggestionThreadOf', () => {
  it('DOCE-COMMENTS-2.41 finds the thread naming the suggestion first, the marks’ thread second', () => {
    const named = thread('named', { suggestion: 'f1' });
    const marked = thread('marked');
    const threads = threadsOf(named, marked);
    expect(suggestionThreadOf(suggestion('f1'), threads)).toBe(named);
    expect(suggestionThreadOf(suggestion('f1', { thread: 'marked' }), threads)).toBe(named);
    expect(suggestionThreadOf(suggestion('f2', { thread: 'marked' }), threads)).toBe(marked);
    expect(suggestionThreadOf(suggestion('f3'), threads)).toBeNull();
  });

  it('DOCE-COMMENTS-2.41 takes the marks’ thread among several naming the suggestion, never a deleted one', () => {
    const first = thread('first', { suggestion: 'f1' });
    const second = thread('second', { suggestion: 'f1' });
    const gone = thread('gone', { suggestion: 'f2', state: 'deleted' });
    const threads = threadsOf(first, second, gone);
    expect(suggestionThreadOf(suggestion('f1'), threads)).toBe(first);
    expect(suggestionThreadOf(suggestion('f1', { thread: 'second' }), threads)).toBe(second);
    expect(suggestionThreadOf(suggestion('f2'), threads)).toBeNull();
  });

  it('DOCE-COMMENTS-2.41 starts no second thread while one names the suggestion, and keeps it to the suggestion', () => {
    const plan = planSuggestionThreads([suggestion('f1', { from: 3, to: 7 })], {
      me: 'ada',
      listed: true,
      threads: threadsOf(
        thread('auto', { suggestion: 'f1', automatic: true, change: { kind: 'insert' } }),
      ),
      textOf: () => 'blue',
    });
    expect(plan.start).toEqual([]);
    expect(plan.recreate).toEqual([]);
    expect(plan.update).toEqual([{ threadId: 'auto', quote: 'blue', change: { kind: 'format' } }]);
  });

  it('DOCE-COMMENTS-2.41 records a decision on the thread naming the suggestion', () => {
    const report = { decision: 'accept' as const, suggestions: [suggestion('f1')], dependents: [] };
    expect(threadDecisions(report, threadsOf(thread('t1', { suggestion: 'f1' })))).toEqual([
      { threadId: 't1', suggestion: 'f1', decision: 'accept' },
    ]);
  });
});

describe('A suggestion’s thread in the margin', () => {
  it('DOCE-COMMENTS-2.41 shows the thread naming a suggestion on its card, the marks naming none', async () => {
    const store = storeWith([
      thread('t1', {
        suggestion: 'f1',
        entries: [{ id: 'e1', author: 'grace', text: 'Why?', createdAt: '2026-01-02T03:04:05Z' }],
      }),
    ]);
    render(<Harness host={store} content={BOLDED} />);
    const card = await suggestionCard();
    expect(within(card).getByText('Why?')).toBeInTheDocument();
    const threads = new Map([['t1', thread('t1', { suggestion: 'f1' })]]);
    const [item] = seen.state ? findCommentItems(seen.state, threads) : [];
    expect(item).toMatchObject({ suggestion: { id: 'f1', thread: 't1' }, thread: { id: 't1' } });
  });

  it('DOCE-COMMENTS-2.41 keeps a reply on a suggestion of formatting alone, on its card', async () => {
    const store = storeWith([]);
    const user = userEvent.setup();
    render(<Harness host={store} content={BOLDED} />);
    const card = await suggestionCard();
    await user.click(within(card).getByText('Bold'));
    await user.type(within(card).getByRole('textbox', { name: 'Reply' }), 'Why bold?');
    await user.click(within(card).getByRole('button', { name: 'Reply' }));
    await waitFor(async () =>
      expect(await stored(store)).toEqual([
        expect.objectContaining({ suggestion: 'f1', quote: 'blue', state: 'open' }),
      ]),
    );
    expect(await within(card).findByText('Why bold?')).toBeInTheDocument();
  });

  it.each([
    { reader: 'grace', named: null },
    { reader: 'ada', named: 'stored' },
  ])(
    'DOCE-COMMENTS-2.41 names a reply’s thread on the marks of the reader’s own suggestion only ($reader replies on Ada’s)',
    async ({ reader, named }) => {
      const store = createMemoryHost({
        person: { id: reader, name: reader },
        comments: { threads: { doc: [] } },
      });
      const user = userEvent.setup();
      const content = [
        text('Alpha '),
        text('blue', [{ type: 'insertion', attrs: { id: 's1', author: 'ada' } }]),
      ];
      render(<Harness host={store} content={content} />);
      const card = await suggestionCard();
      await user.click(within(card).getByText('blue'));
      await user.type(within(card).getByRole('textbox', { name: 'Reply' }), 'Why blue?');
      await user.click(within(card).getByRole('button', { name: 'Reply' }));
      await waitFor(async () => expect(await stored(store)).toHaveLength(1));
      const [created] = await stored(store);
      expect(created).toMatchObject({ suggestion: 's1' });
      // Another writer's proposal marks stay as they left them, as a shared room's guard requires.
      const marked = seen.state ? findCommentItems(seen.state, new Map())[0] : undefined;
      expect(marked).toMatchObject({ suggestion: { thread: named && created?.id } });
      expect(await within(card).findByText('Why blue?')).toBeInTheDocument();
    },
  );

  it('DOCE-COMMENTS-2.41 starts one thread for a suggestion of formatting alone, however many pauses follow', async () => {
    const store = storeWith([]);
    render(<Harness host={store} content={BOLDED} options={{ suggestionThreads: { delay: 0 } }} />);
    await waitFor(async () => expect(await stored(store)).toHaveLength(1));
    // Pauses after other changes find the thread by the suggestion it names.
    for (let pause = 0; pause < 3; pause++)
      await act(
        () =>
          new Promise((resolve) => {
            setTimeout(resolve, 30);
          }),
      );
    expect(await stored(store)).toEqual([
      expect.objectContaining({ suggestion: 'f1', automatic: true, change: { kind: 'format' } }),
    ]);
  });
});
