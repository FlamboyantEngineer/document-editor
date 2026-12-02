// A click on an atom set in the text as one piece, such as a mention, would focus the atom itself:
// it carries `tabindex="-1"` so assistive technology names it. Focus would then leave the
// editable text, and the keys typed next would go nowhere. Focus goes back to the text instead,
// the caret beside the atom on the side the reader clicked (DOCE-EDITOR-6.36).

import { type RefObject, useEffect } from 'react';
import { isElement } from '../../utils/is-element.js';

// The editable text an atom sits in, while the atom itself is not editable: none for a control
// in a part of the document that is not text, such as a table of contents' rows.
function editableAround(atom: Element): HTMLElement | null {
  const parent = atom.parentElement;
  if (!parent?.isContentEditable || atom.getAttribute('tabindex') !== '-1') return null;
  if (atom.getAttribute('contenteditable') !== 'false') return null;
  return parent.closest<HTMLElement>('[contenteditable="true"]');
}

/** Keeps focus in the document's text when a click lands on an atom in it. */
export function useAtomFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const owner = element.ownerDocument;
    let pressedAt: number | null = null;
    const onPointerDown = (event: PointerEvent) => {
      pressedAt = event.clientX;
    };
    const onFocusIn = (event: FocusEvent) => {
      const atom = event.target;
      const text = isElement(atom) ? editableAround(atom) : null;
      if (!isElement(atom) || !text) return;
      const box = atom.getBoundingClientRect();
      const before = pressedAt !== null && pressedAt < box.left + box.width / 2;
      text.focus({ preventScroll: true });
      const range = owner.createRange();
      if (before) range.setStartBefore(atom);
      else range.setStartAfter(atom);
      range.collapse(true);
      const selection = owner.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    element.addEventListener('pointerdown', onPointerDown, true);
    element.addEventListener('focusin', onFocusIn);
    return () => {
      element.removeEventListener('pointerdown', onPointerDown, true);
      element.removeEventListener('focusin', onFocusIn);
    };
  }, [root]);
}
