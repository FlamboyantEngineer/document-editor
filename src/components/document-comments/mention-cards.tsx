// The card a mention's chip opens in a comment: the host's, or the person's name and picture.

import type { CommentTextProps } from '@flamboyantengineer/ui-components/comment-thread';
import { UserIdentity } from '@flamboyantengineer/ui-components/user-identity';
import type { CardContext } from './comment-cards.js';

/** The card a mention's chip opens, as the context asks; none when it asks for none. */
export function mentionCardOf(context: CardContext): CommentTextProps['renderCard'] {
  const { mentionCard, comments } = context;
  if (mentionCard === null) return undefined;
  return (
    mentionCard ??
    ((target) => <UserIdentity name={target.name} src={comments.people.get(target.id)?.src} />)
  );
}
