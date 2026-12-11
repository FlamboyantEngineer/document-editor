// An input method composing over a selection while suggesting (DOCE-SUGGESTIONS-3.9). The browser
// takes the text it will replace when the composition starts. Suggesting keeps that text, struck,
// and draws the paragraph again around it, which leaves the browser composing inside the struck
// text: its next step starts a composition of its own beside the first, whose text stays. So the
// key an input method sends before it composes, or compositionstart when the key is omitted,
// first suggests deleting the selection, as Delete does, and the composition starts at a caret.
// Outside suggesting, a selection of text is deleted first the same way (DOCE-EDITING-2.16): the
// browser's own deletion of one that runs from one block into another would join blocks the pages
// draw as parts of others, or redraw a block the composition stands in, so composed text would
// differ from typed text; and a selection within one block on the canonical state may run between
// blocks on the pages, as from a table's header row into its copy on the next page. Selected cells
// are left to the browser.

import type { Selection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import type { EditorProps, EditorView } from 'prosemirror-view';
import { readDomSelection } from '../utils/dom-selection.js';
import { isFields, isNumber, isString } from '../utils/value-guards.js';
import { deleteAcrossHomes } from './delete-in-place.js';

// The key code a browser gives every key an input method takes, where `key` names none, as on
// Android's keyboards.
const INPUT_METHOD_KEY_CODE = 229;

// The first input of a composition that began without a key and replaced a selection, by view.
const firstInput = new WeakSet<HTMLElement>();

/**
 * Whether a key press is the one an input method sends before it composes: `Process` (key code
 * 229) for an input method, `Dead` for a dead key's accent. A key event ProseMirror makes up from a
 * DOM change, which carries a key and a key code only, is a plain key.
 */
export function startsComposing(event: Pick<KeyboardEvent, 'key' | 'keyCode'>): boolean {
  return event.key === 'Process' || event.key === 'Dead' || event.keyCode === INPUT_METHOD_KEY_CODE;
}

/** Which selections are deleted before an input method composes: any, or all but selected cells. */
export type ComposesAtCaret = 'any' | 'not-cells';

/** Whether a selection is one an input method composes over only once it is deleted. */
function deletedBeforeComposing(selection: Selection, scope: ComposesAtCaret): boolean {
  return !selection.empty && (scope === 'any' || !(selection instanceof CellSelection));
}

/**
 * Deletes the selection through the view's dispatch before an input method composes over it.
 * The view dispatches a suggested deletion, with a caret for the composition.
 */
export function deleteBeforeComposing(view: EditorView): void {
  if (!view.editable || view.composing || view.state.selection.empty) return;
  // ProseMirror gives the upcoming DOM transactions this id. The deletion and the composed
  // text must share it so the history restores the text and its selection together.
  const input = 'input' in view ? view.input : undefined;
  const composition = isFields(input) ? input['compositionID'] : undefined;
  const dispatch: EditorView['dispatch'] = (tr) => {
    if (isNumber(composition)) tr.setMeta('composition', composition);
    view.dispatch(tr);
  };
  if (deleteAcrossHomes(view.state, dispatch)) return;
  dispatch(view.state.tr.deleteSelection().scrollIntoView());
}

/**
 * Deletes the selection before an input method composes over it, on the key it sends first, where
 * `scope` names the selection.
 */
export function deleteOnComposingKey(
  view: EditorView,
  event: Pick<KeyboardEvent, 'key' | 'keyCode'>,
  scope: ComposesAtCaret,
): void {
  if (startsComposing(event) && deletedBeforeComposing(view.state.selection, scope))
    deleteBeforeComposing(view);
}

// The text the browser inserted at its stated target, once its input has changed the DOM.
function insertedAt(range: StaticRange, text: string) {
  const { startContainer, startOffset } = range;
  const inText = startContainer.nodeType === 3;
  const node = inText ? startContainer : startContainer.childNodes[startOffset];
  const start = inText ? startOffset : 0;
  const end = start + text.length;
  return node?.nodeType === 3 && node.nodeValue?.slice(start, end) === text
    ? { node, start, end }
    : null;
}

// Chromium can give the first input a caret in the old text, although the composition was
// inserted at its new target. Point ProseMirror at the active composition so it keeps that DOM
// node intact. Redrawing it would end the composition and leave the preedit in the document.
function keepCompositionCaret(view: EditorView, range: StaticRange, text: string): void {
  const inserted = insertedAt(range, text);
  const selection = view.dom.ownerDocument.getSelection();
  if (!inserted || !selection || !view.dom.contains(inserted.node)) return;
  const { node, start, end } = inserted;
  const inside = (point: Node | null, offset: number) =>
    point === node && offset >= start && offset <= end;
  if (
    !inside(selection.anchorNode, selection.anchorOffset) ||
    !inside(selection.focusNode, selection.focusOffset)
  )
    selection.collapse(node, end);
}

// Read the edit before ProseMirror's observer can flush it against the wrong selection. The
// browser delivers this input in the same task as its beforeinput event.
function watchCompositionInput(view: EditorView, range: StaticRange): void {
  const owner = view.dom.ownerDocument;
  const read = (event: Event) => {
    if (event.target !== view.dom || !('data' in event) || !isString(event.data) || !event.data)
      return;
    keepCompositionCaret(view, range, event.data);
  };
  owner.addEventListener('input', read, { capture: true, once: true });
  owner.defaultView?.setTimeout(() => owner.removeEventListener('input', read, true), 0);
}

/**
 * Handles input methods that send `compositionstart` without a key first: deletes the selections
 * `scope` names before the composition starts.
 */
export function compositionStartEvents(scope: ComposesAtCaret) {
  return {
    compositionstart(view, event) {
      if (!view.editable || event.target !== view.dom || view.composing) return false;
      readDomSelection(view);
      if (!deletedBeforeComposing(view.state.selection, scope)) return false;
      deleteBeforeComposing(view);
      if (view.state.selection.empty) firstInput.add(view.dom);
      return false;
    },
    beforeinput(view, event) {
      if (event.inputType !== 'insertCompositionText' || !firstInput.delete(view.dom)) return false;
      const [range] = event.getTargetRanges?.() ?? [];
      if (range) watchCompositionInput(view, range);
      return false;
    },
    compositionend(view) {
      firstInput.delete(view.dom);
      return false;
    },
  } satisfies NonNullable<EditorProps['handleDOMEvents']>;
}
