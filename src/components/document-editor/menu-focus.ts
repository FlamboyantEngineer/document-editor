// Focus after a menu of the toolbar or the menubar closes. A writer who opens one by pointer and
// closes it (Escape, an outside click, or an entry that leaves the document alone, such as zooming)
// goes on typing in the document; a keyboard user who opened it stays on its button, as the base
// library leaves them, to move on along the bar. A menu opened by pointer is one whose button lost
// focus to it (its menu, list or popover, outside the editor) while the last input was a press.

import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect } from 'react';
import { getComposedActiveElement } from '../../utils/composed-focus.js';
import { focusDocument } from '../../utils/document-focus.js';
import { isElement } from '../../utils/is-element.js';

const BARS = '.de-document-editor__toolbar, .de-document-editor__menubar';

/** Returns focus to the document after a toolbar or menubar menu opened by pointer closes. */
export function useMenuFocusReturn(root: RefObject<HTMLElement | null>, view: EditorView | null) {
  useEffect(() => {
    const element = root.current;
    const owner = element?.ownerDocument;
    const window = owner?.defaultView;
    if (!element || !owner || !window || !view) return undefined;
    let pressed = false;
    // The button whose menu is open, while a press opened it.
    let opened: Element | null = null;
    const onPointerDown = () => (pressed = true);
    const onKeyDown = () => (pressed = false);
    const onFocusOut = (event: FocusEvent) => {
      const { target, relatedTarget } = event;
      // Focus left a bar's button for something outside the editor: its menu, list or popover.
      if (!isElement(target) || !target.closest(BARS) || !isElement(relatedTarget)) return;
      if (element.contains(relatedTarget)) return;
      opened = pressed ? target : null;
    };
    const onFocusIn = (event: FocusEvent) => {
      const button = opened;
      if (event.target !== button || !button) {
        if (isElement(event.target) && element.contains(event.target)) opened = null;
        return;
      }
      if (isElement(event.relatedTarget) && element.contains(event.relatedTarget)) return;
      opened = null;
      // A frame on, once the bar has moved on to another of its menus, if it does.
      window.requestAnimationFrame(() => {
        const still = getComposedActiveElement(owner) === button;
        if (still && button.getAttribute('aria-expanded') !== 'true' && !view.isDestroyed) {
          focusDocument(view);
        }
      });
    };
    owner.addEventListener('pointerdown', onPointerDown, true);
    owner.addEventListener('keydown', onKeyDown, true);
    element.addEventListener('focusout', onFocusOut);
    element.addEventListener('focusin', onFocusIn);
    return () => {
      owner.removeEventListener('pointerdown', onPointerDown, true);
      owner.removeEventListener('keydown', onKeyDown, true);
      element.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('focusin', onFocusIn);
    };
  }, [root, view]);
}
