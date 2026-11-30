// The writer's pauses, heard from the editor's store rather than from a state its caller draws, so
// the comments' upkeep follows every key without drawing anything for it (DOCE-COMMENTS-3.7).

import type { EditorState } from 'prosemirror-state';
import type { EditorContext, ShownStore } from '../document-editor/document-editor.js';

/** What a pause is heard for. */
interface PauseOptions {
  /** How long the editor shows no change before it counts as a pause, in milliseconds. */
  readonly delay: number;
  /** Whether a new state is a change that restarts the wait; any other state by default. */
  readonly isChange?: ((before: EditorState, after: EditorState) => boolean) | undefined;
  /**
   * Called with the state the editor shows at the pause. Returning true waits for another pause,
   * as for work to look at again later.
   */
  readonly onPause: (state: EditorState) => boolean | undefined;
}

const anyOther = (before: EditorState, after: EditorState) => before !== after;

/**
 * Calls `onPause` once the editor has shown no change for `delay`: counted from now, and again
 * from each change it shows. Returns the way to stop.
 */
export function followPauses(
  editor: ShownStore<EditorContext>,
  { delay, isChange = anyOther, onPause }: PauseOptions,
): () => void {
  let seen = editor.get().state;
  let timer: ReturnType<typeof setTimeout>;
  const fire = () => {
    if (onPause(editor.get().state)) timer = setTimeout(fire, delay);
  };
  timer = setTimeout(fire, delay);
  const stop = editor.subscribe(() => {
    const next = editor.get().state;
    if (!isChange(seen, next)) return;
    seen = next;
    clearTimeout(timer);
    timer = setTimeout(fire, delay);
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
}
