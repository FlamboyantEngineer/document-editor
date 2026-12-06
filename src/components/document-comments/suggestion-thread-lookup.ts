// Which thread discusses a suggestion. The store records the suggestion on its thread
// (`thread.suggestion`), for every kind of suggestion and every reader; the suggestion's marks may
// name the thread too (`commentId`), but only text marks can, and only a reader who may change the
// document writes them. So the store's record comes first and the marks second.

import type { Suggestion } from '../../engine/suggestion-decisions.js';
import type { CommentThread } from '../../host/index.js';

/** The threads that name a suggestion, by the suggestion's id; a deleted thread names none. */
type SuggestionThreadIndex = ReadonlyMap<string, readonly CommentThread[]>;

// The index of each map of threads, which every state of the document reads again.
const indexes = new WeakMap<ReadonlyMap<string, CommentThread>, SuggestionThreadIndex>();

// Indexes a store's threads by the suggestion each discusses.
function indexSuggestionThreads(
  threads: ReadonlyMap<string, CommentThread>,
): SuggestionThreadIndex {
  const kept = indexes.get(threads);
  if (kept) return kept;
  const index = new Map<string, CommentThread[]>();
  for (const thread of threads.values()) {
    if (!thread.suggestion || thread.state === 'deleted') continue;
    const named = index.get(thread.suggestion);
    if (named) named.push(thread);
    else index.set(thread.suggestion, [thread]);
  }
  indexes.set(threads, index);
  return index;
}

/**
 * The thread a suggestion is discussed in: one that names the suggestion, the one its marks name
 * among several; else the thread its marks name, when the store has it.
 */
export function suggestionThreadOf(
  suggestion: Pick<Suggestion, 'id' | 'thread'>,
  threads: ReadonlyMap<string, CommentThread>,
): CommentThread | null {
  const named = indexSuggestionThreads(threads).get(suggestion.id);
  const marked = suggestion.thread ? threads.get(suggestion.thread) : undefined;
  if (!named) return marked ?? null;
  return named.find((thread) => thread === marked) ?? named[0] ?? null;
}
