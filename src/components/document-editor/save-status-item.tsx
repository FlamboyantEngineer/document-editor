// The status bar's save and connection items and the save shortcut, over a document session
// (`src/session/`): the session says where its changes and its room connection stand, so the items
// never read a store or a room.

import { SaveStatus } from '@flamboyantengineer/ui-components/save-status';
import type { EditorState } from 'prosemirror-state';
import { type RefObject, useEffect, useRef, useSyncExternalStore } from 'react';
import { undoKeptCount } from '../../collab/undo-kept.js';
import { getShortcuts, isShortcutPress } from '../../engine/index.js';
import type {
  EditorCapabilities,
  FeedbackAdapter,
  HostResult,
  SavedState,
} from '../../host/index.js';
import type { TemplatePin } from '../../model/index.js';
import type { SessionConnection } from '../../session/document-session.js';
import type { SessionStatusStore } from '../../session/status.js';
import type { ValueStore } from '../../session/value-store.js';
import { ConnectionStatus, type ConnectionStatusLabels } from './connection-status.js';

/** What the editor needs of a document session: its status and how to save it. */
export interface EditorSession {
  readonly status: SessionStatusStore;
  /** In room mode, where the room connection is; null, or left out, in store mode. */
  readonly connection?: ValueStore<SessionConnection | null> | undefined;
  /**
   * In room mode, the last time the room refused the reader's change for its merge and the
   * document took the room's content again (DOCE-SESSION-3.11); left out in store mode.
   */
  readonly lastReload?: ValueStore<{ readonly reason: string } | null> | undefined;
  /** Saves now; the status reports the outcome, so a failure needs no handling here. */
  save(): Promise<boolean>;
  /**
   * The document's template pin and a newer saved revision of it, for the editor's offer to move
   * the document to it (DOCE-EDITOR-7.4); left out, the editor offers nothing.
   */
  readonly document?: ValueStore<EditorSessionDocument | null> | undefined;
  /** Moves the document to a template revision, or answers why it could not. */
  setTemplate?: ((pin: TemplatePin | null) => Promise<HostResult<null>>) | undefined;
  /**
   * Adds a commit of what the editor holds back from the document, such as a caption being typed
   * in place, for the session to run before it saves; returns its release.
   */
  holdPendingEdits?: ((commit: () => void) => () => void) | undefined;
}

/** What the editor reads of a session's document to offer a newer template revision. */
export interface EditorSessionDocument {
  readonly pin: TemplatePin | null;
  readonly templateUpdate: SavedState | null;
}

// Asks the session to save. A failure shows in its status (`error`), which offers Retry.
function requestSave(session: EditorSession) {
  void session.save();
}

/** Whether the writer may accept and reject suggestions: editing, not suggesting, and allowed to. */
export function canDecideSuggestions({
  isEditable,
  isSuggesting,
  capabilities,
}: {
  isEditable: boolean;
  isSuggesting: boolean;
  capabilities: EditorCapabilities | undefined;
}): boolean {
  return isEditable && !isSuggesting && (capabilities?.decide ?? true);
}

/**
 * Where the session's changes stand, with Retry after a failed save. In room mode a refusal for
 * the reader's rights reads as `refused`, and Retry opens the room again (DOCE-SESSION-3.12).
 */
export function SaveStatusItem({ session, refused }: { session: EditorSession; refused: string }) {
  const { status } = session;
  const current = useSyncExternalStore(status.subscribe, status.get, status.get);
  const inRoom = session.connection !== undefined && session.connection.get() !== null;
  const denied = inRoom && current.error?.kind === 'denied';
  const reason = current.save === 'error' ? (denied ? refused : current.error?.message) : undefined;
  return (
    <SaveStatus
      phase={current.save}
      labels={reason ? { error: reason } : undefined}
      onRetry={() => requestSave(session)}
    />
  );
}

/** Where the session's room connection is, and nothing without one (store mode). */
export function ConnectionStatusItem({
  connection,
  labels,
}: {
  connection: ValueStore<SessionConnection | null>;
  labels?: ConnectionStatusLabels | undefined;
}) {
  const current = useSyncExternalStore(connection.subscribe, connection.get, connection.get);
  return current ? (
    <ConnectionStatus phase={current.phase} isEditable={current.gate.editable} labels={labels} />
  ) : null;
}

/**
 * Tells the reader through `feedback`, with `text`, each time the session's room refused their
 * change for its merge and the document took the room's content again (DOCE-SESSION-3.11).
 */
export function useRoomReloadNotice(
  session: EditorSession | undefined,
  feedback: FeedbackAdapter | undefined,
  text: string,
) {
  const lastReload = session?.lastReload;
  useEffect(() => {
    if (!lastReload || !feedback) return undefined;
    return lastReload.subscribe((reload) => {
      if (reload) feedback.notify({ tone: 'warning', text });
    });
  }, [lastReload, feedback, text]);
}

/**
 * Tells the reader through `feedback` each time an undo or a redo in a shared room kept a block for
 * another person's text in place of taking it back (DOCE-COLLAB-6.11).
 */
export function useUndoKeptNotice(
  state: EditorState,
  feedback: FeedbackAdapter | undefined,
  text: string,
) {
  const kept = undoKeptCount(state);
  const told = useRef(kept);
  useEffect(() => {
    if (kept > told.current) feedback?.notify({ tone: 'info', text });
    told.current = kept;
  }, [kept, feedback, text]);
}

/**
 * The `save` shortcut (Mod-S) anywhere in the editor, its chrome included, saves the session, or
 * runs the host's `onSave` without one, in place of the browser's save, which never opens.
 */
export function useSaveShortcut(
  root: RefObject<HTMLElement | null>,
  {
    session,
    onSave,
    state,
  }: {
    session?: EditorSession | undefined;
    onSave?: (() => void) | undefined;
    state: EditorState;
  },
) {
  const shortcuts = getShortcuts(state);
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcutPress(shortcuts, 'save', event)) return;
      event.preventDefault();
      if (session) requestSave(session);
      else onSave?.();
    };
    element.addEventListener('keydown', onKeyDown);
    return () => element.removeEventListener('keydown', onKeyDown);
  }, [root, session, onSave, shortcuts]);
}
