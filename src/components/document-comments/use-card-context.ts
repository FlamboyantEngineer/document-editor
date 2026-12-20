// What every card of the margin and of the panel reads, and what decides which threads show. Both
// are the same objects from one state of the document to the next, so a card that is drawn again
// only when what it shows changes is not drawn again as the reader types (DOCE-COMMENTS-3.7).

import { useMathRenderer } from '@flamboyantengineer/ui-components/core';
import { renderKatexMath } from '@flamboyantengineer/ui-components/math-preview';
import { useMemo } from 'react';
import type { CardContext } from './comment-cards.js';
import type { ThreadFilter } from './comment-filters.js';
import { type OpenedComment, useCommentFocus } from './comment-focus.js';
import { useCommentImages } from './comment-images.js';
import { useCommentMentions } from './comment-mentions.js';
import type { EditorComments } from './editor-comments.js';

/** What decides which threads show, whichever of them a filter then keeps. */
export type ListedThreads = Omit<ThreadFilter, 'filter'>;

type CardOptions = Pick<
  EditorComments,
  | 'identity'
  | 'documentId'
  | 'mentions'
  | 'assets'
  | 'audience'
  | 'format'
  | 'math'
  | 'renderMath'
  | 'mentionCard'
  | 'commentActions'
  | 'threadActions'
  | 'confirmsDelete'
  | 'threadPermissions'
  | 'replyStart'
  | 'onActivityShown'
>;

/** The cards' context, the threads as listed, and the comment opened. */
interface CardContextState {
  readonly context: CardContext;
  readonly listed: ListedThreads;
  readonly opened: OpenedComment | null;
}

/**
 * The context the cards read, with mentions of the people the host's identity finds, and what
 * decides which threads and suggestions show; `shared.labels` is the same object while the labels
 * are.
 */
export function useCardContext(
  props: CardOptions,
  shared: Pick<CardContext, 'comments' | 'canComment' | 'labels' | 'scope'>,
): CardContextState {
  const mentions = useCommentMentions(props.identity, props.mentions);
  const images = useCommentImages(props.assets);
  const me = props.identity.currentPerson().id;
  const { documentId, format, mentionCard, audience, commentActions, threadPermissions } = props;
  const { replyStart, onActivityShown, threadActions, confirmsDelete, math } = props;
  // The editor's own math typesets with KaTeX unless the host gives another renderer.
  const providerMath = useMathRenderer();
  const renderMath = props.renderMath ?? providerMath ?? renderKatexMath;
  const host = props.mentions;
  const { opened, newText } = useCommentFocus();
  const revealed = opened?.threadId;
  const listed = useMemo<ListedThreads>(
    () => ({ me, audience, parse: mentions.parse, includes: host?.includes?.bind(host), revealed }),
    [me, audience, mentions, host, revealed],
  );
  const { comments, canComment, labels, scope } = shared;
  const context = useMemo<CardContext>(
    () => ({
      comments,
      canComment,
      labels,
      mentions,
      images,
      reading: { format, math, renderMath },
      mentionCard,
      commentActions,
      threadActions,
      confirmsDelete,
      threadPermissions,
      documentId,
      me,
      scope,
      opened,
      newText,
      replyStart,
      onActivityShown,
    }),
    [
      comments,
      canComment,
      labels,
      mentions,
      images,
      format,
      math,
      renderMath,
      mentionCard,
      commentActions,
      threadActions,
      confirmsDelete,
      threadPermissions,
      documentId,
      me,
      scope,
      opened,
      newText,
      replyStart,
      onActivityShown,
    ],
  );
  return { context, listed, opened };
}
