// Records each decision the editor's own transactions make on the threads of the suggestions it
// decided, whichever way it was made: a card, the context menu, the handle or a host's command.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  getSuggestionDecision,
  isLocalEdit,
  isUndoOrRedo,
  type SuggestionDecisionReport,
} from '../../engine/index.js';
import { listSuggestions, type Suggestion } from '../../engine/suggestion-decisions.js';
import type { CommentThread } from '../../host/index.js';
import type { ThreadDecision } from './comment-thread-actions.js';
import { suggestionThreadOf } from './suggestion-thread-lookup.js';
import type { CommentThreads } from './use-comment-threads.js';

/** The transactions an editor applies, to follow. */
export interface TransactionSource {
  subscribe(listener: (tr: Transaction) => void): () => void;
}

/**
 * The decision each thread of a report's suggestions takes, those the decision removed too: the
 * thread naming the suggestion, else the one its marks name (`suggestionThreadOf`).
 */
export function threadDecisions(
  report: SuggestionDecisionReport,
  threads: ReadonlyMap<string, CommentThread> = new Map(),
): ThreadDecision[] {
  const { decision } = report;
  const threadOf = (suggestion: Suggestion) =>
    suggestionThreadOf(suggestion, threads)?.id ?? suggestion.thread;
  const decided = report.suggestions.flatMap((suggestion) => {
    const threadId = threadOf(suggestion);
    return threadId ? [{ threadId, suggestion: suggestion.id, decision }] : [];
  });
  const dependents = report.dependents.flatMap(({ suggestion, dependsOn }) => {
    const threadId = threadOf(suggestion);
    return threadId ? [{ threadId, suggestion: suggestion.id, decision, dependsOn }] : [];
  });
  return [...decided, ...dependents];
}

/** Records a report's decisions on the store, or, while it records none, resolves the threads. */
export function recordDecision(comments: CommentThreads, report: SuggestionDecisionReport): void {
  for (const decision of threadDecisions(report, comments.threads)) {
    const recorded = comments.decide
      ? comments.decide(decision)
      : comments.threads.has(decision.threadId)
        ? comments.setState(decision.threadId, 'resolved')
        : null;
    // A refusal shows on the thread, with Retry while the store records decisions.
    void recorded?.catch(() => undefined);
  }
}

/** The decisions an undo took back, by suggestion, to record again when a redo makes them. */
type TakenBack = Map<string, ThreadDecision>;

// The decision a thread records for a suggestion that is back in the document.
function recordedFor(suggestion: Suggestion, threads: CommentThreads['threads']) {
  const thread = suggestionThreadOf(suggestion, threads);
  const decision = thread?.decision;
  if (!thread || decision?.suggestion !== suggestion.id) return null;
  return { threadId: thread.id, ...decision };
}
const ids = (list: readonly Suggestion[]) => new Set(list.map((each) => each.id));

/**
 * Follows an undo or a redo of the reader's on the threads (DOCE-COMMENTS-2.42): a suggestion it
 * brings back whose thread records a decision on it has the decision taken back and its thread
 * opened again, and a suggestion whose decision was taken back that a redo decides again has the
 * decision recorded again. Resolving, opening, starting and deleting threads are never undone.
 */
function followUndo(
  comments: CommentThreads,
  { before, after }: { before: ProseMirrorNode; after: ProseMirrorNode },
  taken: TakenBack,
): void {
  const [was, now] = [listSuggestions(before), listSuggestions(after)];
  const [wasIds, nowIds] = [ids(was), ids(now)];
  for (const suggestion of now) {
    const recorded = wasIds.has(suggestion.id) ? null : recordedFor(suggestion, comments.threads);
    if (!recorded) continue;
    const { threadId, decision, dependsOn } = recorded;
    taken.set(suggestion.id, { threadId, suggestion: suggestion.id, decision, dependsOn });
    const asked = comments.undecide
      ? comments.undecide(threadId)
      : comments.setState(threadId, 'open');
    void asked.catch(() => undefined);
  }
  for (const suggestion of was) {
    const decision = nowIds.has(suggestion.id) ? undefined : taken.get(suggestion.id);
    if (!decision) continue;
    taken.delete(suggestion.id);
    if (comments.threads.get(decision.threadId)?.decision) continue;
    const recorded = comments.decide
      ? comments.decide(decision)
      : comments.setState(decision.threadId, 'resolved');
    void recorded.catch(() => undefined);
  }
}

/**
 * Records on the threads the decisions the reader's transactions from `source` make, and follows
 * their undos and redos (`followUndo`).
 */
export function useDecisionRecords(
  comments: CommentThreads,
  source: TransactionSource | undefined,
): void {
  const latest = useRef(comments);
  useLayoutEffect(() => {
    latest.current = comments;
  });
  useEffect(() => {
    const taken: TakenBack = new Map();
    return source?.subscribe((tr) => {
      // Another writer's decision is recorded by that writer's editor.
      if (!isLocalEdit(tr)) return;
      const report = getSuggestionDecision(tr);
      if (report) recordDecision(latest.current, report);
      else if (isUndoOrRedo(tr))
        followUndo(latest.current, { before: tr.before, after: tr.doc }, taken);
    });
  }, [source]);
}
