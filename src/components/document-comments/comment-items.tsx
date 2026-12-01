// The items of the comments margin, in reading order, and the card each one shows.

import type { Command, EditorState } from 'prosemirror-state';
import type { ReactNode } from 'react';
import {
  clearCommentDraft,
  commentAnchors,
  commentDraft,
  commitCommentDraft,
  createElementId,
  decideWithPolicy,
  describeDraftTarget,
  linkSuggestionThread,
  listSuggestions,
  selectedText,
  setCommentState,
  type Suggestion,
  suggestionPermissions,
  type SuggestionPolicy,
} from '../../engine/index.js';
import type { CommentTarget, CommentThread } from '../../host/index.js';
import type { AnchorTarget } from './anchor-rects.js';
import { type CardContext, ThreadCard } from './comment-cards.js';
import { isSuggestionShown, isThreadShown, type ThreadFilter } from './comment-filters.js';
import { DraftCard, PendingCard } from './new-thread-cards.js';
import { SuggestionCard } from './suggestion-card.js';
import { suggestionThreadOf } from './suggestion-thread-lookup.js';

interface Placed {
  /** The annotation's key: `comment:<thread>`, `suggestion:<id>` or `draft`. */
  readonly key: string;
  readonly target: AnchorTarget;
  readonly from: number;
  readonly to: number;
}

/** One card of the margin and what it is about. */
export type CommentItem = Placed &
  (
    | { readonly kind: 'thread'; readonly thread: CommentThread }
    | { readonly kind: 'pending'; readonly id: string; readonly quote: string }
    | {
        readonly kind: 'suggestion';
        readonly suggestion: Suggestion;
        readonly thread: CommentThread | null;
      }
    | { readonly kind: 'draft' }
  );

/** What decides which items the margin and the panel show. */
interface CommentItemsOptions {
  readonly threads: ReadonlyMap<string, CommentThread>;
  /** Whether the reader may comment, which offers Comment on a selection. */
  readonly canComment: boolean;
  /** Which threads and suggestions show. */
  readonly filter: ThreadFilter;
  /** Whether a resolved thread of the reader's shows under `mine`, as in the panel. */
  readonly mineResolved?: boolean | undefined;
}

/** The thread the reader is starting, drawn but not yet stored. */
export function pendingItem(
  state: EditorState,
  threads: ReadonlyMap<string, CommentThread>,
): CommentItem | null {
  const draft = commentDraft(state);
  if (!draft || threads.has(draft.id)) return null;
  return {
    key: `comment:${draft.id}`,
    target: { kind: 'comment', id: draft.id },
    from: draft.from,
    to: draft.to,
    kind: 'pending',
    id: draft.id,
    quote: state.doc.textBetween(draft.from, draft.to, ' ', ' '),
  };
}

/**
 * Every item the document holds, whatever the filter: the threads it anchors that the store
 * keeps, the thread the reader is starting, and the suggestions; in the order they are found.
 */
export function findCommentItems(
  state: EditorState,
  threads: ReadonlyMap<string, CommentThread>,
): CommentItem[] {
  const items: CommentItem[] = [];
  for (const anchor of commentAnchors(state)) {
    const thread = threads.get(anchor.thread);
    if (!thread) continue;
    const key = `comment:${anchor.thread}`;
    const target: AnchorTarget = { kind: 'comment', id: anchor.thread };
    items.push({ key, target, from: anchor.from, to: anchor.to, kind: 'thread', thread });
  }
  const pending = pendingItem(state, threads);
  if (pending) items.push(pending);
  for (const found of listSuggestions(state.doc)) {
    // The suggestion names the thread it is discussed in, whether its marks name it or not.
    const thread = suggestionThreadOf(found, threads);
    const suggestion =
      thread && thread.id !== found.thread ? { ...found, thread: thread.id } : found;
    items.push({
      key: `suggestion:${suggestion.id}`,
      target: { kind: 'suggestion', id: suggestion.id },
      from: suggestion.from,
      to: suggestion.to,
      kind: 'suggestion',
      suggestion,
      thread,
    });
  }
  return items;
}

function isItemShown(
  item: CommentItem,
  { filter, mineResolved }: Omit<CommentItemsOptions, 'threads'>,
): boolean {
  if (item.kind === 'thread')
    return isThreadShown(item.thread, filter, { resolved: mineResolved ?? false });
  if (item.kind === 'suggestion') return isSuggestionShown(item.suggestion, item.thread, filter);
  return true;
}

/**
 * The items a filter keeps of those found (`findCommentItems`), in reading order, with the offer
 * to comment on a selection; so several filters list the items the document was read for once.
 */
export function keepCommentItems(
  found: readonly CommentItem[],
  state: EditorState,
  options: Omit<CommentItemsOptions, 'threads'>,
): CommentItem[] {
  const items = found.filter((item) => isItemShown(item, options));
  const { from, to } = state.selection;
  // Comments may overlap, even on exactly the same text; a thread being started holds the caret.
  if (options.canComment && selectedText(state).trim()) {
    items.push({ key: 'draft', target: { kind: 'selection' }, from, to, kind: 'draft' });
  }
  return items.sort((a, b) => a.from - b.from);
}

/** The open threads, the threads being started and the suggestions, in reading order. */
function listCommentItems(state: EditorState, options: CommentItemsOptions): CommentItem[] {
  return keepCommentItems(findCommentItems(state, options.threads), state, options);
}

/** The card the caret is in: a thread's or a suggestion's, else the offer to comment on a selection. */
export function caretKey(items: readonly CommentItem[], state: EditorState): string | null {
  const { head } = state.selection;
  const inside = items.find(
    (item) => item.kind !== 'draft' && item.from <= head && head <= item.to,
  );
  return (inside ?? items.find((item) => item.kind === 'draft'))?.key ?? null;
}

/** What a card does beside showing its item. */
export interface CardActions {
  readonly context: CardContext;
  readonly isActive: boolean;
  /** Who may accept and reject suggestions. */
  readonly policy: SuggestionPolicy;
  /** Runs a command on the document. */
  readonly run: (command: Command) => void;
  /** Starts a thread on the selected text. */
  readonly startThread: () => void;
  /** Called with the key of a thread's card once the thread being started is stored. */
  readonly onStored?: ((key: string) => void) | undefined;
}

// A change of the document a comment makes, made only where the reader may change the document.
// A reader who may only comment, as in a shared room's comment mode, leaves the document as it is:
// the store keeps the thread and its target, and the editor places its anchor without marks.
function inDocument(command: Command, otherwise: Command = () => true): Command {
  return (state, dispatch, view) =>
    view && !view.editable ? otherwise(state, dispatch, view) : command(state, dispatch, view);
}

// The portable target of the thread being started, read from the state the command runs on.
function draftTarget(run: CardActions['run']): CommentTarget | null {
  let target: CommentTarget | null = null;
  run((state) => {
    target = describeDraftTarget(state) ?? target;
    return true;
  });
  return target;
}

// The text a suggestion spans now, as one that changes formatting alone quotes the text it formats.
function textOf(run: CardActions['run'], id: string): string {
  let quoted = '';
  run((state) => {
    const found = listSuggestions(state.doc).find((each) => each.id === id);
    quoted = found ? state.doc.textBetween(found.from, found.to, ' ', ' ') : quoted;
    return true;
  });
  return quoted;
}

// A command that anchors a thread just stored. When the document no longer allows it, as when a
// collaborator deleted the text or decided the suggestion while the thread was stored, the thread
// is removed again rather than kept with no anchor.
function anchorOrRemove(context: CardContext, threadId: string, command: Command): Command {
  let refused = false;
  return (state, dispatch, view) => {
    const anchored = command(state, dispatch, view);
    if (dispatch && !anchored && !refused) {
      refused = true;
      void context.comments.remove(threadId).catch(() => undefined);
    }
    return anchored;
  };
}

function renderSuggestion(
  item: Extract<CommentItem, { kind: 'suggestion' }>,
  actions: CardActions,
): ReactNode {
  const { context, run } = actions;
  const { suggestion, thread } = item;
  // The editor records the decision on the suggestion's thread (DOCE-COMMENTS-2.19).
  const decide = (accept: boolean) => {
    const ids = new Set([suggestion.id]);
    run(decideWithPolicy(actions.policy, accept ? 'accept' : 'reject', ids));
  };
  const reply = async (text: string) => {
    if (thread) return context.comments.reply(thread.id, text);
    const id = createElementId();
    const quote = suggestion.inserted || suggestion.deleted || textOf(run, suggestion.id);
    const created = await context.comments.create({ id, quote, text, suggestion: suggestion.id });
    // The thread is found by the suggestion it names, so it stays whether or not the suggestion's
    // marks can name it too: it holds the reader's comment (DOCE-COMMENTS-2.41).
    run(inDocument(linkSuggestionThread(suggestion.id, id)));
    return created;
  };
  return (
    <SuggestionCard
      suggestion={suggestion}
      thread={thread}
      isActive={actions.isActive}
      context={context}
      canDecide={suggestionPermissions(suggestion, actions.policy)}
      onDecide={decide}
      onReply={reply}
    />
  );
}

/** The card of one item. */
export function renderCommentCard(item: CommentItem, actions: CardActions): ReactNode {
  const { context, run } = actions;
  switch (item.kind) {
    case 'draft':
      return <DraftCard context={context} onComment={actions.startThread} />;
    case 'pending':
      return (
        <PendingCard
          id={item.id}
          quote={item.quote}
          context={context}
          onSubmit={async (text) => {
            const target = draftTarget(run);
            await context.comments.create({ id: item.id, quote: item.quote, text, target });
            run(
              anchorOrRemove(
                context,
                item.id,
                inDocument(commitCommentDraft(item.id), clearCommentDraft),
              ),
            );
            actions.onStored?.(`comment:${item.id}`);
          }}
          onCancel={() => run(clearCommentDraft)}
        />
      );
    case 'thread':
      return (
        <ThreadCard
          thread={item.thread}
          isActive={actions.isActive}
          context={context}
          onResolve={async (resolved) => {
            const state = resolved ? 'resolved' : 'open';
            await context.comments.setState(item.thread.id, state);
            run(inDocument(setCommentState(item.thread.id, state)));
          }}
          onRemove={async () => {
            await context.comments.remove(item.thread.id);
            // The anchor stays as a record of the thread, deleted as the store keeps it.
            run(inDocument(setCommentState(item.thread.id, 'deleted')));
          }}
        />
      );
    case 'suggestion':
      return renderSuggestion(item, actions);
  }
}

// Whether a suggestion reads the same on its card, wherever the document now has it.
function isSameSuggestion(a: Suggestion, b: Suggestion): boolean {
  return (
    a.id === b.id &&
    a.author === b.author &&
    a.thread === b.thread &&
    a.inserted === b.inserted &&
    a.deleted === b.deleted
  );
}

/** Whether two items show the same card: the positions of their text aside. */
export function isSameItem(a: CommentItem, b: CommentItem): boolean {
  if (a.key !== b.key) return false;
  switch (a.kind) {
    case 'thread':
      return b.kind === 'thread' && a.thread === b.thread;
    case 'pending':
      return b.kind === 'pending' && a.id === b.id && a.quote === b.quote;
    case 'suggestion':
      return (
        b.kind === 'suggestion' &&
        a.thread === b.thread &&
        isSameSuggestion(a.suggestion, b.suggestion)
      );
    case 'draft':
      return b.kind === 'draft';
  }
}

/** Whether two lists of items show the same cards, in the same order. */
export const isSameItems = (a: readonly CommentItem[], b: readonly CommentItem[]) =>
  a.length === b.length && a.every((item, index) => isSameItem(item, b[index] ?? item));

/**
 * What the margin shows of a state: its items, the card the caret is in, and the selected text's
 * range while the reader may comment on it, which the offer to comment is measured at.
 */
export interface MarginDocument {
  readonly items: readonly CommentItem[];
  readonly caret: string | null;
  readonly selection: { readonly from: number; readonly to: number } | null;
}

/** What the margin shows of `state` (`listCommentItems`, `caretKey`). */
export function marginDocument(state: EditorState, options: CommentItemsOptions): MarginDocument {
  const items = listCommentItems(state, options);
  const draft = items.find((item) => item.kind === 'draft');
  return {
    items,
    caret: caretKey(items, state),
    selection: draft ? { from: draft.from, to: draft.to } : null,
  };
}

/**
 * The margin with the thread being started in `state`, ahead of the margin read from it: its card
 * and composer are drawn with the key that starts it, so the keys after it reach the composer.
 */
export function withPendingItem(
  shown: MarginDocument,
  pending: CommentItem | null,
): MarginDocument {
  if (!pending || shown.items.some((item) => item.key === pending.key)) return shown;
  // Starting the thread takes the offer to comment on the selection away.
  const items = [...shown.items.filter((item) => item.kind !== 'draft'), pending];
  items.sort((a, b) => a.from - b.from);
  return { items, caret: pending.key, selection: null };
}

/**
 * Whether the margin shows two states the same: the same cards, by what they show rather than
 * where their text is, the same card at the caret and the same selected text.
 */
export const isSameMarginDocument = (a: MarginDocument, b: MarginDocument) =>
  a.caret === b.caret &&
  a.selection?.from === b.selection?.from &&
  a.selection?.to === b.selection?.to &&
  isSameItems(a.items, b.items);
