// The undo plugin's state, apart from the plugin, so the editor can read how many undos kept a block
// for another writer's text without loading the shared document (DOCE-COLLAB-6.11).

import { type EditorState, PluginKey } from 'prosemirror-state';
import type { LogLink } from './undo-log.js';

/**
 * The undo plugin's state: the last transaction's link in the step log, and how many undos and
 * redos have kept a block for another writer's text.
 */
export interface UndoState {
  readonly link: LogLink;
  readonly kept: number;
}

export const collabUndoKey = new PluginKey<UndoState>('collab-undo');

/**
 * How many undos and redos of the state's shared-document undo have kept a block another writer
 * has written in since, with their text, in place of taking it back, so the editor can say why;
 * 0 without that undo.
 */
export const undoKeptCount = (state: EditorState): number =>
  collabUndoKey.getState(state)?.kept ?? 0;
