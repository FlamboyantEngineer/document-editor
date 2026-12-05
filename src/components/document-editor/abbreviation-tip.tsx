// The tooltip of an abbreviation reached from the keyboard: while the writer has an abbreviation
// selected in the focused editor, or a reader tabs to one, it shows the abbreviation and its
// expansion below it, as hovering shows them in the abbreviation's title.

import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { memo, useEffect, useState } from 'react';
import { getComposedActiveElement } from '../../utils/composed-focus.js';
import { createHooks } from '../../utils/hooks.js';
import { isElement } from '../../utils/is-element.js';
import type { MeasuredStyle } from '../measured-style.js';
import type { EditorContext } from './editor-context.js';
import { useEditorPart } from './editor-store.js';

const hooks = createHooks('document-editor', ['abbreviation-tip']);

/** What the tooltip tells, and where it shows: below its abbreviation's left edge in the body. */
interface AbbreviationTipShown {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

const ABBREVIATION = '[data-abbreviation-ref]';

// The abbreviation the keyboard is on: the one focused, or the one selected while the view has
// focus.
function abbreviationOnKeyboard(view: EditorView): HTMLElement | null {
  const focused = getComposedActiveElement(view.dom.ownerDocument);
  const element = isElement(focused) ? focused.closest<HTMLElement>(ABBREVIATION) : null;
  if (element && view.dom.contains(element)) return element;
  if (!view.hasFocus()) return null;
  return view.dom.querySelector<HTMLElement>(`.ProseMirror-selectednode${ABBREVIATION}`);
}

function measureTip(view: EditorView): AbbreviationTipShown | null {
  const element = view.isDestroyed ? null : abbreviationOnKeyboard(view);
  const body = element?.closest('.de-document-editor__body');
  const text = element?.querySelector('[data-abbr-tooltip]')?.getAttribute('data-abbr-tooltip');
  if (!element || !body || !text) return null;
  const box = element.getBoundingClientRect();
  const frame = body.getBoundingClientRect();
  return { text, x: box.left - frame.left, y: box.bottom - frame.top };
}

// The state while an abbreviation is selected, and nothing otherwise: the tooltip is measured again
// with each such state, and with focus moving, which is how a reader reaches one.
const selectedAbbreviation = ({ state }: EditorContext) =>
  state.selection instanceof NodeSelection &&
  state.selection.node.type.name === 'abbreviation_reference'
    ? state
    : null;

const URGENT = { urgent: true } as const;

/** The tooltip of the abbreviation the keyboard is on, measured again as the state changes. */
export const AbbreviationTip = memo(function AbbreviationTip({
  view,
}: {
  readonly view: EditorView | null;
}) {
  const state = useEditorPart(selectedAbbreviation, Object.is, URGENT);
  const [tip, setTip] = useState<AbbreviationTipShown | null>(null);
  useEffect(() => {
    if (!view || view.isDestroyed) return undefined;
    const owner = view.dom.ownerDocument.defaultView;
    let frame = 0;
    const measure = () => {
      owner?.cancelAnimationFrame(frame);
      frame = owner?.requestAnimationFrame(() => setTip(measureTip(view))) ?? 0;
    };
    measure();
    const dom = view.dom;
    dom.addEventListener('focusin', measure);
    dom.addEventListener('focusout', measure);
    return () => {
      owner?.cancelAnimationFrame(frame);
      dom.removeEventListener('focusin', measure);
      dom.removeEventListener('focusout', measure);
    };
  }, [view, state]);
  if (!tip) return null;
  const style: MeasuredStyle = {
    '--de-abbreviation-tip-x': `${String(tip.x)}px`,
    '--de-abbreviation-tip-y': `${String(tip.y)}px`,
  };
  return (
    <div {...hooks.slot('abbreviation-tip')} role="tooltip" style={style}>
      {tip.text}
    </div>
  );
});
