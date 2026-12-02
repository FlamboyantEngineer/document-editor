// Keeps each stored thread's target and quote to where its text now is: once the writer pauses,
// the threads whose text moved or changed are described again from their anchors and the store
// told, so a reader who finds the threads by their targets (DOCE-COMMENTS-1.12) finds them where
// the text now is, and a thread whose text an edit deleted is stored without a place
// (DOCE-COMMENTS-2.44), so no reader places it on other text.

import type { EditorState } from 'prosemirror-state';
import { useLayoutEffect, useRef } from 'react';
import { lostCommentThreads } from '../../engine/comment-anchors.js';
import { describeCommentTarget } from '../../engine/index.js';
import type { CommentTarget, CommentThread } from '../../host/index.js';
import type { EditorContext, ShownStore } from '../document-editor/document-editor.js';
import type { DocumentCommentsOptions } from './document-comments.js';
import { followPauses } from './editor-pauses.js';
import type { CommentThreads } from './use-comment-threads.js';

// How long the writer pauses before the targets follow the text.
const DELAY = 800;

const keyOf = (target: CommentTarget) => JSON.stringify([target.quote, target.ranges]);

// The quote a thread takes from its target: the target's, unless that is blank, as for a thread on
// an object alone, whose quote names the object (DOCE-COMMENTS-2.47).
const quoteOf = (thread: CommentThread, target: CommentTarget) =>
  target.quote.trim() ? target.quote : thread.quote;

// The target of a thread whose text an edit deleted: its quote, and no place.
function lostTarget(thread: CommentThread): CommentTarget | null {
  if (!thread.target?.ranges.length) return null;
  return { ranges: [], quote: thread.target.quote };
}

/**
 * The threads whose anchors now describe another target than the one stored, with that target, and
 * those whose anchor an edit took away while their stored target still places them, without one.
 */
function movedTargets(
  state: EditorState,
  threads: ReadonlyMap<string, CommentThread>,
): { threadId: string; target: CommentTarget }[] {
  const moved: { threadId: string; target: CommentTarget }[] = [];
  const lost = lostCommentThreads(state);
  for (const thread of threads.values()) {
    if (thread.state === 'deleted' || thread.scope === 'document') continue;
    const target =
      describeCommentTarget(state, thread.id) ?? (lost.has(thread.id) ? lostTarget(thread) : null);
    if (!target) continue;
    const stored = thread.target;
    if (stored && keyOf(stored) === keyOf(target) && quoteOf(thread, target) === thread.quote)
      continue;
    moved.push({ threadId: thread.id, target });
  }
  return moved;
}

/**
 * Writes the moved targets back to the store once the writer pauses, while the reader edits the
 * document and the store can change a thread; each target is asked for once, so a store that
 * refuses it is not asked again until the text moves again.
 */
export function useTargetWriteBack({
  editor,
  comments,
  editable,
  source,
}: {
  /** The editor whose document the threads are in, heard without drawing for each state. */
  editor: ShownStore<EditorContext> | null;
  comments: CommentThreads;
  editable: boolean;
  source: Pick<DocumentCommentsOptions, 'store' | 'documentId'>;
}): void {
  const latest = useRef(comments);
  useLayoutEffect(() => {
    latest.current = comments;
  });
  const asked = useRef(new Map<string, string>());
  const { store, documentId } = source;
  useLayoutEffect(() => {
    asked.current.clear();
  }, [store, documentId]);
  const { threads } = comments;
  const canUpdate = comments.update !== null;
  useLayoutEffect(() => {
    if (!editor || !editable || !canUpdate) return undefined;
    return followPauses(editor, {
      delay: DELAY,
      onPause: (state) => {
        const { update } = latest.current;
        const previous = asked.current;
        asked.current = new Map();
        for (const { threadId, target } of movedTargets(state, threads)) {
          const key = keyOf(target);
          asked.current.set(threadId, key);
          if (previous.get(threadId) === key) continue;
          const thread = threads.get(threadId);
          const quote = thread ? quoteOf(thread, target) : target.quote;
          void update?.(threadId, { target, quote }).catch(() => undefined);
        }
        return false;
      },
    });
  }, [editor, threads, editable, canUpdate, store, documentId]);
}
