// What the editor reaches the comments by, wherever they show: starting a thread on the selection,
// with Mod-Alt-M, the context menu or the handle, and taking the reader to a thread.

import type { RichTextStateUpdate } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { Command } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type RefObject, useCallback, useContext, useEffect, useRef } from 'react';
import {
  anchorThreads,
  canStartComment,
  getSuggestionDecision,
  listUnplacedThreads,
  startCommentDraft,
} from '../../engine/index.js';
import type { CommentThread } from '../../host/index.js';
import { createElementId } from '../../model/element-id.js';
import { useEditorReader, useEditorStore } from '../document-editor/document-editor.js';
import { type OpenComment, type StartComment, useCommentFocus } from './comment-focus.js';
import { type CommentThreads, SharedCommentThreadsContext } from './use-comment-threads.js';
import { recordDecision } from './use-decision-records.js';

/** The ways in that the comments give the editor, and what they act on. */
interface CommentControlsOptions {
  readonly onStateChange: (update: RichTextStateUpdate) => void;
  /**
   * The editor's view: commands go through its dispatch, so the host hears of them and the edit
   * lock applies; without it they change the state directly.
   */
  readonly view?: EditorView | null | undefined;
  readonly canComment: boolean;
  readonly comments: CommentThreads;
  /** Receives the way to start a thread while the reader may comment. */
  readonly startRef?: RefObject<StartComment | null> | undefined;
  /** Receives the way to take the reader to a thread. */
  readonly openRef?: RefObject<OpenComment | null> | undefined;
  /** Called with the key of the card of a thread just started. */
  readonly onStart?: ((key: string) => void) | undefined;
  /** Hears of a thread the reader is taken to. */
  readonly onOpen?: (() => void) | undefined;
}

/**
 * Runs a command through the view's dispatch, else on the latest state the editor shows. A command
 * that decides suggestions has its decision recorded on their threads once: by the provider that
 * follows the view's transactions, or else here, read from a run on the state shown, since the
 * caller may apply it later and outside the editor's transactions.
 */
function useRunCommand(
  { onStateChange, view }: Pick<CommentControlsOptions, 'onStateChange' | 'view'>,
  comments: CommentThreads,
) {
  const isFollowed = useContext(SharedCommentThreadsContext)?.recordsDecisions ?? false;
  const editor = useEditorReader();
  return (command: Command) => {
    const state = editor()?.state;
    if (state && (!view || !isFollowed)) {
      command(state, (tr) => {
        const report = getSuggestionDecision(tr);
        if (report) recordDecision(comments, report);
      });
    }
    if (view) {
      command(view.state, view.dispatch, view);
      return;
    }
    onStateChange((current) => {
      let next = current;
      command(current, (tr) => {
        next = current.apply(tr);
      });
      return next;
    });
  };
}

// The threads the store keeps with a target and no marks, as a reader who may only comment starts
// them, placed in the document without changing it, for every reader (DOCE-COMMENTS-1.12): again
// whenever the threads change, and whenever the document loses one placed before, as when it is
// replaced. One its target no longer finds stays unplaced until either changes again. The editor's
// states are heard from its store, so typing draws nothing for it.
function usePlacedThreads(
  threads: ReadonlyMap<string, CommentThread>,
  run: (command: Command) => void,
) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  }, [run]);
  const editor = useEditorStore();
  useEffect(() => {
    const listed = [...threads.values()];
    const targeted = listed.filter((thread) => thread.target);
    if (targeted.length === 0) return undefined;
    latest.current(anchorThreads(listed));
    if (!editor) return undefined;
    const lostIn = () => listUnplacedThreads(editor.get().state, targeted).join(' ');
    let lost = lostIn();
    let stopped = false;
    const stop = editor.subscribe(() => {
      const now = lostIn();
      if (now === lost) return;
      lost = now;
      // After the commit that showed the loss, as an effect would.
      if (now)
        queueMicrotask(() => {
          if (!stopped) latest.current(anchorThreads(listed));
        });
    });
    return () => {
      stopped = true;
      stop();
    };
  }, [threads, editor]);
}

/** Gives the editor its ways in to the comments, and returns the way to start a thread. */
export function useCommentControls(options: CommentControlsOptions) {
  const { canComment, comments, startRef, openRef, onStart } = options;
  const focus = useCommentFocus();
  const editor = useEditorReader();
  const run = useRunCommand(options, comments);
  // A thread starts as a draft on the selection, or the caret's block, until the store keeps it.
  const startThread = useCallback<StartComment>(
    (start) => {
      const state = editor()?.state;
      if (!state || !canStartComment(state)) return;
      const id = createElementId();
      focus.setNewText(start?.text ?? null);
      run(startCommentDraft(id));
      onStart?.(`comment:${id}`);
    },
    [editor, focus, run, onStart],
  );
  const { threads } = comments;
  const { onOpen } = options;
  const open = useCallback<OpenComment>(
    (target) => {
      if (!threads.has(target.threadId)) return false;
      focus.open(target);
      onOpen?.();
      return true;
    },
    [threads, focus, onOpen],
  );
  usePlacedThreads(threads, run);
  useEffect(() => {
    if (startRef) startRef.current = canComment ? startThread : null;
    if (openRef) openRef.current = open;
    return () => {
      if (startRef) startRef.current = null;
      if (openRef) openRef.current = null;
    };
  }, [startRef, openRef, canComment, startThread, open]);
  return { run, startThread };
}
