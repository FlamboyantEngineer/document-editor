// The paragraph sign a suggested break draws (DOCE-SUGGESTIONS-1.4): a ¶ at the end of the block
// before the break, underlined when the break is added and struck when it is taken away, in the
// suggestion's colours. Each is a widget whose spec names its sign (`insertedText`), so the pages'
// text layout lays it out on the block's last line as it lays out its text, and only in the markup
// that shows every suggestion (`insertedMarkup`): a markup that shows suggestions as decided shows
// the break as it would be, with no sign (DOCE-PAGINATION-11.11, DOCE-PAGINATION-11.12).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from 'prosemirror-transform';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { breakOf, type SuggestedBreak } from './suggested-breaks.js';

/** The hook class of a suggested break's paragraph sign. */
export const SUGGESTED_BREAK_SIGN_CLASS = 'de-suggested-break';

/** The sign a suggested break draws. */
const SUGGESTED_BREAK_SIGN = '¶';

const suggestedBreakSignsKey = new PluginKey<DecorationSet>('suggested-break-signs');

// The sign of one break, at the end of the text block before it, or at the start of its own block
// where no text block stands before it.
function signOf(doc: ProseMirrorNode, pos: number, record: SuggestedBreak): Decoration {
  const before = doc.resolve(pos).nodeBefore;
  const at = before?.isTextblock ? pos - 1 : pos + 1;
  return Decoration.widget(
    at,
    (view) => {
      const sign = view.dom.ownerDocument.createElement('span');
      sign.className = SUGGESTED_BREAK_SIGN_CLASS;
      sign.textContent = SUGGESTED_BREAK_SIGN;
      sign.setAttribute('data-suggestion-break-sign', record.change);
      sign.setAttribute('data-suggestion-break-id', record.id);
      if (record.author) sign.setAttribute('data-author', record.author);
      sign.setAttribute('aria-hidden', 'true');
      return sign;
    },
    {
      insertedText: SUGGESTED_BREAK_SIGN,
      insertedGroup: `break-${record.id}`,
      insertedMarkup: 'all',
      // After every other widget at the end of the block, before one at the start of its own.
      side: before?.isTextblock ? 1000 : -1000,
      key: `break-${record.change}-${record.id}-${record.author ?? ''}`,
    },
  );
}

/** The signs of every suggested break in a document. */
function suggestedBreakSigns(doc: ProseMirrorNode): DecorationSet {
  const signs: Decoration[] = [];
  doc.descendants((node, pos) => {
    const record = node.isTextblock ? breakOf(node) : null;
    if (record) signs.push(signOf(doc, pos, record));
    return !node.isTextblock;
  });
  return signs.length ? DecorationSet.create(doc, signs) : DecorationSet.empty;
}

// Whether a change only edits inline content inside text blocks, which moves the signs but adds,
// changes or takes away none: typing, deleting inside a block, formatting.
function editsInline(tr: Transaction): boolean {
  return tr.steps.every((step, index) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    const doc = tr.docs[index];
    if (!doc) return false;
    const $from = doc.resolve(step.from);
    let inline = true;
    step.slice.content.forEach((child) => (inline &&= child.isInline));
    return inline && $from.parent.isTextblock && $from.sameParent(doc.resolve(step.to));
  });
}

/** Draws the paragraph sign of each suggested break in a document. */
export function createSuggestedBreakSigns(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: suggestedBreakSignsKey,
    state: {
      init: (_config, state: EditorState) => suggestedBreakSigns(state.doc),
      apply: (tr, signs) => {
        if (!tr.docChanged) return signs;
        return editsInline(tr) ? signs.map(tr.mapping, tr.doc) : suggestedBreakSigns(tr.doc);
      },
    },
    props: { decorations: (state) => suggestedBreakSignsKey.getState(state) },
  });
}

/** The document editing entry of the signs (DOCE-SUGGESTIONS-1.4). */
export const SUGGESTED_BREAK_SIGNS_PLUGIN = {
  name: 'suggested-break-signs',
  priority: 499,
  build: () => [createSuggestedBreakSigns()],
};
