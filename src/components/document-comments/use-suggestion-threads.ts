// Threads the editor starts for the reader's own suggestions, so each suggestion can be discussed
// and decided on its thread: planned once the reader pauses, then kept to what the suggestion does
// as it changes.

import type { Command, EditorState } from 'prosemirror-state';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { linkSuggestionThread } from '../../engine/index.js';
import { listSuggestions, type Suggestion } from '../../engine/suggestion-decisions.js';
import type { CommentChange, CommentThread } from '../../host/index.js';
import { createElementId } from '../../model/element-id.js';
import type { EditorContext, ShownStore } from '../document-editor/document-editor.js';
import type { DocumentCommentsOptions } from './document-comments.js';
import { followPauses } from './editor-pauses.js';
import { suggestionThreadOf } from './suggestion-thread-lookup.js';
import type { CommentThreads } from './use-comment-threads.js';

/** What the editor does to keep the threads of the reader's suggestions. */
interface SuggestionThreadPlan {
  /** Suggestions of the reader's with no thread yet, with the thread to start for each. */
  readonly start: { suggestion: Suggestion; quote: string; change: CommentChange }[];
  /** Threads the editor started whose suggestion now does something else. */
  readonly update: { threadId: string; quote: string; change: CommentChange }[];
  /** Suggestions naming a thread the store does not have, whose thread to start again. */
  readonly recreate: { suggestion: Suggestion; quote: string; change: CommentChange }[];
  /** The reader's open automatic threads whose suggestion went from the document. */
  remove: readonly string[];
}

// Only a change of the document restarts the wait for a pause, not a move of the selection.
const otherDocument = (before: EditorState, after: EditorState) => before.doc !== after.doc;

// How long the reader pauses before the threads follow their suggestions, by default.
const DEFAULT_DELAY = 800;

/**
 * What a suggestion does, as its thread records it: a change of formatting alone is `format`, and
 * one of objects alone, such as an added picture, is by what it does to them (DOCE-COMMENTS-2.48).
 */
function suggestionChange({ inserted, deleted, formatted, objects }: Suggestion): CommentChange {
  if (inserted && deleted) return { kind: 'replace', inserted, deleted };
  if (inserted) return { kind: 'insert', inserted };
  if (deleted) return { kind: 'delete', deleted };
  const changes = new Set(objects.map((object) => object.change));
  if (changes.size > 1) return { kind: 'replace', inserted, deleted };
  if (changes.has('insert')) return { kind: 'insert', inserted };
  return formatted && changes.size === 0 ? { kind: 'format' } : { kind: 'delete', deleted };
}

const sameChange = (a: CommentChange | null | undefined, b: CommentChange) =>
  a?.kind === b.kind &&
  (a.inserted ?? '') === (b.inserted ?? '') &&
  (a.deleted ?? '') === (b.deleted ?? '');

// Whether a thread is the reader's own open, undecided automatic thread whose suggestion went.
const isLeftBehind = (thread: CommentThread, me: string, gone: ReadonlySet<string>) =>
  Boolean(
    thread.automatic &&
    thread.state === 'open' &&
    (thread.author ?? thread.entries[0]?.author) === me &&
    !thread.decision &&
    thread.suggestion &&
    gone.has(thread.suggestion),
  );

interface PlanOptions {
  readonly threads: ReadonlyMap<string, CommentThread>;
  readonly me: string;
  readonly textOf?: ((suggestion: Suggestion) => string) | undefined;
  /** Whether the store listed its threads, so a thread it lacks is missing, not yet to come. */
  readonly listed?: boolean | undefined;
  /** The suggestions that were in the document at the last pause and no longer are. */
  readonly gone?: ReadonlySet<string> | undefined;
}

// Files one suggestion under what its thread needs: started, updated or started again.
function classify(suggestion: Suggestion, options: PlanOptions, plan: SuggestionThreadPlan): void {
  const { threads, me, textOf } = options;
  const change = suggestionChange(suggestion);
  const quote = suggestion.inserted || suggestion.deleted || (textOf?.(suggestion) ?? '');
  // A thread naming the suggestion is its thread, whether the suggestion's marks name it or not.
  const thread = suggestionThreadOf(suggestion, threads);
  // Any writer's suggestion whose thread went missing gets it back.
  if (suggestion.thread && !thread && options.listed)
    plan.recreate.push({ suggestion, quote, change });
  if (suggestion.author !== me) return;
  if (!suggestion.thread && !thread) plan.start.push({ suggestion, quote, change });
  else if (thread?.automatic && thread.state === 'open' && !sameChange(thread.change, change))
    plan.update.push({ threadId: thread.id, quote, change });
}

/**
 * The threads to start for the reader's suggestions without one, and the threads the editor
 * started to bring up to date; another writer's suggestions, and their threads, are theirs to
 * plan. A suggestion that changes formatting alone quotes the text it formats (`textOf`).
 */
export function planSuggestionThreads(
  suggestions: readonly Suggestion[],
  options: PlanOptions,
): SuggestionThreadPlan {
  const plan: SuggestionThreadPlan = { start: [], update: [], recreate: [], remove: [] };
  for (const suggestion of suggestions) classify(suggestion, options, plan);
  const gone = options.gone ?? new Set();
  const remove: string[] = [];
  for (const thread of options.threads.values()) {
    if (isLeftBehind(thread, options.me, gone)) remove.push(thread.id);
  }
  plan.remove = remove;
  return plan;
}

type Plan = ReturnType<typeof planSuggestionThreads>;

/** What carries a plan out: the store, the editor's commands, and who hears of a new link. */
interface Carrying {
  readonly comments: CommentThreads;
  readonly run: (command: Command) => void;
  readonly linked?: (() => void) | undefined;
}

// Starts, updates, starts again and removes the threads a plan names; a suggestion whose thread is
// being started is left to that start.
interface Upkeep {
  starting: Set<string>;
  seen: Set<string>;
  missing: Set<string>;
  lifetime: AbortController;
}

function carryOut(plan: Plan, { comments, run, linked }: Carrying, upkeep: Upkeep) {
  const { starting, lifetime } = upkeep;
  for (const { suggestion, quote, change } of plan.start) {
    if (starting.has(suggestion.id)) continue;
    starting.add(suggestion.id);
    const id = createElementId();
    const thread = { id, quote, text: '', suggestion: suggestion.id, change, automatic: true };
    void comments
      .create(thread)
      .then(() => {
        if (lifetime.signal.aborted) return;
        // Out of the reader's history: undoing their edit should not first undo the link.
        run(linkSuggestionThread(suggestion.id, id));
        linked?.();
      })
      .catch(() => undefined)
      .finally(() => starting.delete(suggestion.id));
  }
  for (const { threadId, quote, change } of plan.update)
    void comments.update?.(threadId, { quote, change }).catch(() => undefined);
  for (const { suggestion, quote, change } of plan.recreate) {
    // Asked once: a store refuses an id it holds, a deleted thread's included.
    const id = suggestion.thread;
    if (!id || starting.has(`again:${id}`)) continue;
    starting.add(`again:${id}`);
    const thread = { id, quote, text: '', suggestion: suggestion.id, change, automatic: true };
    void comments.create(thread).catch(() => undefined);
  }
  for (const threadId of plan.remove) void comments.remove(threadId).catch(() => undefined);
}

/**
 * Starts a thread for each of the reader's suggestions once they pause, and keeps the threads it
 * started to what their suggestions do, while the margin's `suggestionThreads` asks. While the
 * reader may edit, a suggestion naming a thread the store lacks gets its thread back, and the
 * reader's automatic thread whose suggestion went from the document (withdrawn or undone) is
 * deleted.
 */
export function useSuggestionThreads({
  editor,
  comments,
  run,
  options,
  editable,
}: {
  /** The editor whose document the suggestions are in, heard without drawing for each state. */
  editor: ShownStore<EditorContext> | null;
  comments: CommentThreads;
  run: (command: Command) => void;
  options: Pick<
    DocumentCommentsOptions,
    'suggestionThreads' | 'identity' | 'documentId' | 'store'
  > & {
    onSuggestionLinked?: (() => void) | undefined;
  };
  editable: boolean;
}): void {
  const asked = options.suggestionThreads;
  const delay = asked ? ((asked === true ? null : asked.delay) ?? DEFAULT_DELAY) : null;
  const enabled = editable && delay !== null;
  const me = options.identity.currentPerson().id;
  const linked = options.onSuggestionLinked;
  const latest = useRef<Carrying>({ comments, run, linked });
  useLayoutEffect(() => {
    latest.current = { comments, run, linked };
  });
  // The suggestions whose threads are being started, so a later pause does not start another,
  // and those the document held at the last pause.
  const scope = useRef<Upkeep | null>(null);
  const { documentId, store } = options;
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    scope.current = { lifetime, starting: new Set(), seen: new Set(), missing: new Set() };
    return () => lifetime.abort();
  }, [store, documentId, enabled]);
  const { threads, listed = false } = comments;
  useEffect(() => {
    const upkeep = scope.current;
    if (!editor || !upkeep || !editable || delay === null) return undefined;
    return followPauses(editor, {
      delay,
      isChange: otherDocument,
      onPause: ({ doc }) => {
        if (upkeep.lifetime.signal.aborted) return false;
        const textOf = ({ from, to }: Suggestion) => doc.textBetween(from, to, ' ');
        const suggestions = listSuggestions(doc);
        const now = new Set(suggestions.map((each) => each.id));
        // Gone at two pauses in a row, so a decision being recorded on its thread meanwhile wins.
        const gone = new Set([...upkeep.missing].filter((id) => !now.has(id)));
        upkeep.missing = new Set([...upkeep.seen].filter((id) => !now.has(id)));
        upkeep.seen = now;
        const plan = planSuggestionThreads(suggestions, {
          threads,
          me,
          textOf,
          listed,
          gone,
        });
        carryOut(plan, latest.current, upkeep);
        // A suggestion just gone is looked at again after another pause.
        return upkeep.missing.size > 0;
      },
    });
  }, [editor, threads, listed, me, delay, editable, store, documentId]);
}
