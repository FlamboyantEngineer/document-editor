// The document editor's own keys beside the document's: starting a comment, copying a link to the
// selection, and the reference, figure, display math and script dialogs, each while it can act.
// The find bar's keys are the editor root's (`useFindBar`), so they work outside the document too.

import type { Command, EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useCallback, useEffect, useState } from 'react';
import {
  canInsertReference,
  canStartComment,
  findScriptBlockAt,
  getShortcuts,
  insertMath,
  insertScriptBlock,
  isShortcutPress,
  setFigure,
  type ShortcutId,
} from '../../engine/index.js';
import { editorComments } from '../document-comments/document-comments.js';
import type { DocumentEditorProps } from './document-editor.js';
import type { ToolbarMenus } from './document-toolbar.js';
import type { ObjectDialog } from './editor-context.js';
import type { CommentRefs } from './editor-handle.js';

/**
 * The editor's own keys beside the document's, by their ids in the shortcut table, while each can
 * act at the selection of `state`: starting a comment, copying a link, and the reference, figure,
 * display math and script dialogs.
 */
export function editorKeys({
  startComment,
  cannotComment,
  onDialog,
  scripts,
  copyLink,
  state,
  run,
}: {
  startComment: (() => void) | null;
  /** Says why the comment key starts no comment where the selection is (DOCE-COMMENTS-2.47). */
  cannotComment?: (() => void) | undefined;
  onDialog: ((dialog: ObjectDialog) => void) | null;
  scripts: boolean;
  copyLink: (() => void) | null;
  state: EditorState;
  /** Runs a command on the view, as the script key's insertion. */
  run: (command: Command) => void;
}): (readonly [ShortcutId, () => void])[] {
  // Outside a script block the script key puts an empty one in at once, then edits it there.
  const editing = findScriptBlockAt(state) !== null;
  const insertScript = editing ? null : insertScriptBlock('');
  const dialogs: (readonly [ShortcutId, ObjectDialog, boolean, Command | null])[] = onDialog
    ? [
        ['reference', { kind: 'reference' }, canInsertReference(state), null],
        [
          'figure',
          { kind: 'figure' },
          setFigure({ src: 'about:blank', width: 1, height: 1 })(state),
          null,
        ],
        [
          'display-math',
          { kind: 'math', display: true },
          insertMath('x', { display: true })(state),
          null,
        ],
        [
          'script',
          { kind: 'script' },
          scripts && (editing || Boolean(insertScript?.(state))),
          insertScript,
        ],
      ]
    : [];
  return [
    ...(startComment
      ? [
          [
            'comment',
            canStartComment(state) ? startComment : (cannotComment ?? startComment),
          ] as const,
        ]
      : []),
    ...(copyLink ? [['copy-link', copyLink] as const] : []),
    ...dialogs.flatMap(([id, dialog, can, before]) =>
      can
        ? [
            [
              id,
              () => {
                if (before) run(before);
                onDialog?.(dialog);
              },
            ] as const,
          ]
        : [],
    ),
  ];
}

/**
 * The dialogs the editor's keys open, but the toolbar's reference menu instead of the reference
 * dialog while the toolbar shows it enabled, so the writer picks the kind of reference there
 * (DOCE-EDITOR-6.2); and where the toolbar's menus say how to open them.
 */
export function useKeyDialog(openDialog: (dialog: ObjectDialog) => void) {
  const [toolbarMenus] = useState<ToolbarMenus>(() => new Map());
  const keyDialog = useCallback(
    (dialog: ObjectDialog) => {
      const menu = dialog.kind === 'reference' ? toolbarMenus.get('reference') : undefined;
      if (menu) menu();
      else openDialog(dialog);
    },
    [toolbarMenus, openDialog],
  );
  return { toolbarMenus, keyDialog };
}

/** Whether the reader may comment on a document they may not edit (DOCE-COMMENTS-2.6). */
export function isCommentsOnly({ isEditable = true, comments, host }: DocumentEditorProps) {
  const shown = editorComments(comments, host);
  return !isEditable && shown !== undefined && shown.canComment !== false;
}

/**
 * The comment key on a document the reader may not edit, whose keys the engine does not hear: it
 * starts a thread on the selection while the reader may comment (DOCE-COMMENTS-2.6).
 */
export function useReadOnlyCommentKey(
  view: EditorView | null,
  startCommentRef: CommentRefs['startCommentRef'],
  isActive: boolean,
) {
  useEffect(() => {
    if (!view || !isActive) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const start = startCommentRef.current;
      if (view.editable || event.defaultPrevented || !start) return;
      if (!isShortcutPress(getShortcuts(view.state), 'comment', event)) return;
      event.preventDefault();
      start();
    };
    view.dom.addEventListener('keydown', onKeyDown);
    return () => view.dom.removeEventListener('keydown', onKeyDown);
  }, [view, startCommentRef, isActive]);
}
