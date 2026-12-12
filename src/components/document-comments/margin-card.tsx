// A card of the comments margin, drawn again only when what it shows changes: typing beside
// hundreds of threads redraws the cards the caret moves between, not every card
// (DOCE-COMMENTS-3.7). The panel's cards are compared the same way.

import { memo, type RefObject, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { SuggestionPolicy } from '../../engine/index.js';
import type { CommentThread } from '../../host/index.js';
import { getComposedActiveElement } from '../../utils/composed-focus.js';
import type { MeasuredStyle } from '../measured-style.js';
import { useFocusHandOver } from './card-focus.js';
import { hooks } from './comment-cards.js';
import { type CardActions, type CommentItem, renderCommentCard } from './comment-items.js';
import { isSameItem } from './same-items.js';
import { focusCard, focusReplyOnPress } from './use-open-cards.js';

/** A card as the margin and the panel draw one: its item and what it does. */
export interface ShownCard {
  readonly item: CommentItem;
  readonly actions: CardActions;
}

/** Whether two cards show the same, wherever the document now has their text. */
export function isSameCardShown(previous: ShownCard, next: ShownCard): boolean {
  const [a, b] = [previous.actions, next.actions];
  return (
    a.isActive === b.isActive &&
    a.context === b.context &&
    a.policy === b.policy &&
    a.run === b.run &&
    a.startThread === b.startThread &&
    a.onStored === b.onStored &&
    isSameItem(previous.item, next.item)
  );
}

interface MarginCardProps extends ShownCard {
  /** How far the card moves across to sit beside its anchor's page. */
  offset?: number | undefined;
}

const isSameCard = (previous: MarginCardProps, next: MarginCardProps) =>
  previous.offset === next.offset && isSameCardShown(previous, next);

/** A card beside its anchor's page, whatever the page's size and orientation. */
export const MarginCard = memo(function MarginCard({ item, offset = 0, actions }: MarginCardProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useFocusHandOver(ref);
  const replyOnActive = useReplyOnceActive(ref, actions.isActive);
  return (
    <div
      ref={ref}
      id={id}
      data-card-key={item.key}
      data-thread-id={'thread' in item ? item.thread?.id : undefined}
      // Focused when its card opens from its text or a link; a press on the card itself, not one
      // of its controls, focuses its reply box.
      tabIndex={-1}
      onClick={(event) => {
        if (focusReplyOnPress(event) === 'missed') replyOnActive();
      }}
      {...hooks.slot('card')}
      style={cardOffset(offset)}
    >
      {renderCommentCard(item, actions)}
    </div>
  );
}, isSameCard);

// The card's offset down the margin, as its measured property.
const cardOffset = (offset: number): MeasuredStyle => ({
  '--de-comment-offset': `${String(offset)}px`,
});

/**
 * A press on an inactive card itself focuses its reply box once the press has made it the active
 * one: the margin makes a pressed card active only after the press's click, so its controls stay
 * under the pointer while it is held, and the box shows only on the active card (DOCE-COMMENTS-2.25,
 * 2.34). The box takes focus only while focus is still on the card, so a caret moved into its text
 * meanwhile keeps it. Returns what the press calls.
 */
function useReplyOnceActive(ref: RefObject<HTMLElement | null>, isActive: boolean) {
  const pending = useRef(false);
  useLayoutEffect(() => {
    const card = ref.current;
    const wanted = pending.current;
    pending.current = false;
    if (!wanted || !isActive || !card) return;
    if (card.contains(getComposedActiveElement(card.ownerDocument))) focusCard(card, 'reply');
  }, [ref, isActive]);
  return () => {
    pending.current = !isActive;
  };
}

/**
 * The policy the suggestion cards decide by, its unattributed suggestions their thread's writer's
 * (DOCE-SUGGESTIONS-2.5): a new one only when what it says or the threads change, the editor
 * building a new one on each render, so the suggestion cards are drawn again only then.
 */
export function useCardPolicy(
  { me, canDecide, canWithdraw, decide }: SuggestionPolicy,
  threads: ReadonlyMap<string, CommentThread>,
): SuggestionPolicy {
  return useMemo(
    () => ({
      me,
      canDecide,
      canWithdraw,
      decide,
      threadAuthor: (thread: string) => threads.get(thread)?.entries[0]?.author,
    }),
    [me, canDecide, canWithdraw, decide, threads],
  );
}

type CardCallbacks = Pick<CardActions, 'run' | 'startThread' | 'onStored'>;

/**
 * The cards' commands, the same functions from one render to the next, each calling the latest
 * one given, so a new document state redraws no card.
 */
export function useStableCallbacks(callbacks: CardCallbacks): CardCallbacks {
  const latest = useRef(callbacks);
  useLayoutEffect(() => {
    latest.current = callbacks;
  });
  return useMemo(
    () => ({
      run: (command) => latest.current.run(command),
      startThread: () => latest.current.startThread(),
      onStored: (key: string) => latest.current.onStored?.(key),
    }),
    [],
  );
}
