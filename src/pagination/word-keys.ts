// The browser sees a paragraph fragment as a whole paragraph. At its edge ProseMirror
// suppresses native word deletion, and a word move can stand still or select page chrome.
import { baseKeymap, macBaseKeymap } from 'prosemirror-commands';
import type { ResolvedPos } from 'prosemirror-model';
import { type Command, TextSelection } from 'prosemirror-state';
import { removeSelection } from '../engine/delete-in-place.js';
import type { KeyCommands } from '../engine/key-commands.js';
import { createSectionTextSelection } from '../engine/section-text-selection.js';
import { atomAt, positionText } from '../layout-engine/inline-content.js';
import { SEGMENTATION_LOCALE } from '../utils/segmentation.js';

type Direction = -1 | 1;
type Action = 'move' | 'extend' | 'delete';

// One word or punctuation segment, including any intervening spaces on the caret's side.
// A break or inline object is a separate stop, even when its source takes several positions.
function wordEdge($head: ResolvedPos, direction: Direction): number {
  const { parent, parentOffset } = $head;
  const text = positionText(parent, 0, parent.content.size);
  const words = new Intl.Segmenter(SEGMENTATION_LOCALE, { granularity: 'word' }).segment(text);
  let at = parentOffset;
  while (direction < 0 ? at > 0 : at < text.length) {
    const index = direction < 0 ? at - 1 : at;
    const atom = atomAt(parent, index);
    if (atom) {
      if (at === parentOffset) at = direction < 0 ? atom.from : atom.to;
      break;
    }
    const part = words.containing(index);
    if (!part) break;
    at = direction < 0 ? part.index : part.index + part.segment.length;
    if (!/^[ \t\u00a0]+$/u.test(part.segment)) break;
  }
  return $head.start() + at;
}

const room = ($head: ResolvedPos, direction: Direction) =>
  direction < 0 ? $head.parentOffset : $head.parent.content.size - $head.parentOffset;

/** Keep native word keys inside a fragment. Cross a split on the whole paragraph instead. */
export function wordKeys(run: (command: Command) => boolean): KeyCommands {
  const word =
    (direction: Direction, action: Action): Command =>
    (pages) => {
      const shown = pages.selection;
      if (!(shown instanceof TextSelection)) return false;
      if (!shown.empty && action === 'delete')
        return !shown.$anchor.sameParent(shown.$head) && run(removeSelection);
      if (!shown.empty && action === 'move') return false;
      return run((state, dispatch) => {
        const { selection } = state;
        if (!(selection instanceof TextSelection)) return false;
        const { $head } = selection;
        const available = room(shown.$head, direction);
        if (room($head, direction) <= available) return false;
        const target = wordEdge($head, direction);
        if (Math.abs(target - $head.pos) <= available) return false;
        const tr = state.tr;
        if (action === 'delete') {
          tr.delete(Math.min(target, $head.pos), Math.max(target, $head.pos));
        } else {
          const to = state.doc.resolve(target);
          const from = action === 'extend' ? selection.$anchor : to;
          tr.setSelection(createSectionTextSelection(from, to) ?? new TextSelection(from, to));
        }
        dispatch?.(tr.scrollIntoView());
        return true;
      });
    };
  const modifier = baseKeymap === macBaseKeymap ? 'Alt' : 'Ctrl';
  return {
    [`${modifier}-Backspace`]: word(-1, 'delete'),
    [`${modifier}-Delete`]: word(1, 'delete'),
    [`${modifier}-ArrowLeft`]: word(-1, 'move'),
    [`${modifier}-ArrowRight`]: word(1, 'move'),
    [`Shift-${modifier}-ArrowLeft`]: word(-1, 'extend'),
    [`Shift-${modifier}-ArrowRight`]: word(1, 'extend'),
  };
}
