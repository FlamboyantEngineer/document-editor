// An input method composing over a selection while suggesting (DOCE-SUGGESTIONS-3.9). The browser
// takes the text it will replace when the composition starts. Suggesting keeps that text, struck,
// and draws the paragraph again around it, which leaves the browser composing inside the struck
// text: its next step starts a composition of its own beside the first, whose text stays. So the
// key an input method sends before it composes first suggests deleting the selection, as Delete
// does, and the composition starts at a caret, where it ends as typing the same text does.

import type { EditorView } from 'prosemirror-view';

// The key code a browser gives every key an input method takes, where `key` names none, as on
// Android's keyboards.
const INPUT_METHOD_KEY_CODE = 229;

/**
 * Whether a key press is the one an input method sends before it composes: `Process` (key code
 * 229) for an input method, `Dead` for a dead key's accent. A key event ProseMirror makes up from a
 * DOM change, which carries a key and a key code only, is a plain key.
 */
export function startsComposing(event: Pick<KeyboardEvent, 'key' | 'keyCode'>): boolean {
  return event.key === 'Process' || event.key === 'Dead' || event.keyCode === INPUT_METHOD_KEY_CODE;
}

/**
 * Deletes the selection through the view's dispatch, which suggests the deletion while
 * suggesting, before an input method composes over it. Never takes the key, which the input
 * method goes on with.
 */
export function deleteBeforeComposing(view: EditorView, event: KeyboardEvent): void {
  if (view.composing || view.state.selection.empty || !startsComposing(event)) return;
  view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
}
