// A suggestion's card: a thread that opens with who made the suggestion and what it does, with
// Accept and Reject in its header for a reader who may decide, then its discussion.

import { Button, ButtonGroup } from '@flamboyantengineer/ui-components/button';
import {
  CommentThread,
  CommentThreadReply,
} from '@flamboyantengineer/ui-components/comment-thread';
import { CheckGlyph, CloseGlyph } from '@flamboyantengineer/ui-components/core';
import {
  createInlineWordDiff,
  InlineTextDiff,
  type InlineTextDiffSegment,
} from '@flamboyantengineer/ui-components/text-diff';
import { useId } from 'react';
import type { Suggestion } from '../../engine/suggestion-decisions.js';
import type { CommentThread as StoredThread } from '../../host/index.js';
import { activityRows } from './comment-activity-rows.js';
import {
  type CardContext,
  cardLayout,
  DraftComposer,
  hooks,
  Reactions,
  renderEntries,
} from './comment-cards.js';
import type { DocumentCommentsLabels } from './comments-labels.js';

// The text of a suggestion's blocks, which `listSuggestions` separates with line breaks, as the
// card shows it: a break between blocks named by the labels.
const blocksShown = (text: string, labels: DocumentCommentsLabels) =>
  text.replaceAll('\n', labels.blockBreak);

// Whether a suggestion adds or deletes objects and no text, such as a footnote marker alone.
const isObjectsOnly = (suggestion: Suggestion) =>
  !suggestion.inserted && !suggestion.deleted && suggestion.objects.length > 0;

// What a suggestion with no text adds and deletes, each object as the text it shows, or by name
// among several (DOCE-COMMENTS-2.48).
function objectsOf(
  suggestion: Suggestion,
  labels: DocumentCommentsLabels,
): InlineTextDiffSegment[] {
  const { objects } = suggestion;
  return objects.flatMap(({ change, type, text }) => {
    const shown = text || (objects.length > 1 ? labels.objectName(type) : '');
    return shown
      ? [{ kind: change === 'insert' ? ('added' as const) : ('removed' as const), text: shown }]
      : [];
  });
}

// What a suggestion changes, as the removed and the added text; whitespace alone shows by name.
// A change across blocks, as a join, shows the words it changes among those it keeps.
function changeOf(suggestion: Suggestion, labels: DocumentCommentsLabels): InlineTextDiffSegment[] {
  if (isObjectsOnly(suggestion)) return objectsOf(suggestion, labels);
  const deleted = blocksShown(suggestion.deleted, labels);
  const inserted = blocksShown(suggestion.inserted, labels);
  if (deleted && inserted && (deleted !== suggestion.deleted || inserted !== suggestion.inserted))
    return createInlineWordDiff(deleted, inserted);
  const shown = (text: string) => (text.trim() === '' ? labels.whitespace(text) : text);
  return [
    ...(deleted ? [{ kind: 'removed' as const, text: shown(deleted) }] : []),
    ...(inserted ? [{ kind: 'added' as const, text: shown(inserted) }] : []),
  ];
}

// How many blocks a suggestion's text spans, and the text without the breaks between them.
const blocksOf = (text: string) => ({
  count: text.split('\n').length,
  flat: text.replaceAll('\n', ''),
});

// What a suggestion of objects alone does: adds or deletes one kind of object, named, or changes
// several, as an insertion, a deletion or a replacement.
function objectsAction(suggestion: Suggestion, labels: DocumentCommentsLabels): string {
  const changes = new Set(suggestion.objects.map((object) => object.change));
  const names = new Set(suggestion.objects.map((object) => labels.objectName(object.type)));
  const [change] = changes;
  const [name] = names;
  if (changes.size === 1 && names.size === 1 && change && name !== undefined)
    return labels.objectChange(change, name);
  if (changes.size > 1) return labels.replace;
  return change === 'insert' ? labels.insert : labels.remove;
}

// What a formatting suggestion does, type by type: "Bold", "Remove bold, italic"
// (DOCE-COMMENTS-2.49); one that names no type changes the formatting.
function formatAction({ formats }: Suggestion, labels: DocumentCommentsLabels): string {
  const phrases = formats.map(({ change, type }) =>
    labels.formatChange(change, labels.formatName(type)),
  );
  return phrases.length ? labels.formatList(phrases) : labels.format;
}

// Whether a suggestion only adds or takes away paragraph breaks, the text staying as it is.
const isBreaksOnly = (suggestion: Suggestion) =>
  suggestion.breaks.length > 0 &&
  !suggestion.inserted &&
  !suggestion.deleted &&
  !suggestion.objects.length &&
  !suggestion.formatted;

// What a suggestion does, and whether it shows no text change: a split or a join keeps the text
// and only moves the breaks between blocks.
function summaryOf(suggestion: Suggestion, { labels }: CardContext) {
  if (isObjectsOnly(suggestion)) return { split: false, action: objectsAction(suggestion, labels) };
  if (isBreaksOnly(suggestion))
    return {
      split: true,
      action: suggestion.breaks.includes('delete') ? labels.join : labels.split,
    };
  const [inserted, deleted] = [blocksOf(suggestion.inserted), blocksOf(suggestion.deleted)];
  const moved = suggestion.inserted !== '' && inserted.flat === deleted.flat;
  const join = moved && inserted.count < deleted.count;
  const formatOnly = suggestion.formatted && !suggestion.inserted && !suggestion.deleted;
  const action = join
    ? labels.join
    : moved
      ? labels.split
      : formatOnly
        ? formatAction(suggestion, labels)
        : suggestion.deleted && suggestion.inserted
          ? labels.replace
          : suggestion.deleted
            ? labels.remove
            : labels.insert;
  return { split: moved || formatOnly, action };
}

// Accept and Reject, as icons in the card's header, for a reader who may decide.
function DecisionButtons({
  canDecide,
  onDecide,
  labels,
}: {
  canDecide: { readonly accept: boolean; readonly reject: boolean };
  onDecide: (accept: boolean) => void;
  labels: DocumentCommentsLabels;
}) {
  if (!canDecide.accept && !canDecide.reject) return null;
  return (
    <ButtonGroup aria-label={labels.decide}>
      {canDecide.accept ? (
        <Button
          size="sm"
          icon={CheckGlyph}
          label={labels.accept}
          tooltip={labels.accept}
          onPress={() => onDecide(true)}
        />
      ) : null}
      {canDecide.reject ? (
        <Button
          size="sm"
          icon={CloseGlyph}
          label={labels.reject}
          tooltip={labels.reject}
          onPress={() => onDecide(false)}
        />
      ) : null}
    </ButtonGroup>
  );
}

/**
 * The post a suggestion opens its card with: who made it, when its thread started, what it does,
 * and the reactions to the thread as a whole.
 */
function SuggestionPost({
  suggestion,
  thread,
  context,
}: {
  suggestion: Suggestion;
  thread: StoredThread | null;
  context: CardContext;
}) {
  const { labels, comments } = context;
  const { split, action } = summaryOf(suggestion, context);
  const change = split ? [] : changeOf(suggestion, labels);
  const person = suggestion.author ? comments.people.get(suggestion.author) : undefined;
  return (
    <CommentThreadReply
      author={person ?? { name: labels.someone }}
      time={thread?.createdAt ?? null}
      text={action}
      reactions={thread ? <Reactions thread={thread} context={context} /> : undefined}
      {...hooks.slot('change')}
    >
      <p>{action}</p>
      {change.length > 0 ? <InlineTextDiff segments={change} /> : null}
    </CommentThreadReply>
  );
}

/**
 * A suggestion: who made it and what it changes, Accept and Reject for a reader who may decide, and
 * its discussion, whose composer shows on the active card.
 */
export function SuggestionCard({
  suggestion,
  thread,
  isActive,
  context,
  canDecide,
  onDecide,
  onReply,
}: {
  suggestion: Suggestion;
  thread: StoredThread | null;
  isActive: boolean;
  context: CardContext;
  /** Whether the reader may accept the suggestion, and reject it. */
  canDecide: { readonly accept: boolean; readonly reject: boolean };
  onDecide: (accept: boolean) => void;
  onReply: (text: string) => Promise<StoredThread | null>;
}) {
  const cardId = useId();
  const { canComment, labels, comments } = context;
  return (
    <CommentThread
      aria-label={labels.suggestion}
      {...cardLayout(context)}
      mentions={context.mentions}
      images={context.images}
      headerActions={<DecisionButtons canDecide={canDecide} onDecide={onDecide} labels={labels} />}
      menuItems={context.threadActions?.({ thread, suggestion: suggestion.id })}
      composer={
        canComment ? (
          <DraftComposer
            context={context}
            draftKey={`suggestion:${suggestion.id}`}
            threadId={thread?.id}
            first={false}
            onSubmit={onReply}
          />
        ) : undefined
      }
      isReadOnly={!canComment}
      isSelected={isActive}
      activity={thread ? activityRows(comments.activity.get(thread.id), context) : undefined}
    >
      <SuggestionPost key="suggestion" suggestion={suggestion} thread={thread} context={context} />
      {thread ? renderEntries({ cardId, thread, context }) : null}
    </CommentThread>
  );
}
