// Lists as Word's: each item's first paragraph numbered at the list's depth on the template's
// bullets and numbers, its other blocks under its text, its nested lists one level deeper. A
// checklist item shows its box where the bullet would be, and a ticked item's text is struck
// through, as the editor shows it.

import { isBoolean, isNumber } from '../../../utils/value-guards.js';
import type { StoredNode } from '../document-format.js';
import { keepAcceptedContent } from '../left-out.js';
import { strikeRuns } from './direct-properties.js';
import { inlines, run } from './inline.js';
import { addNumberedList, numberingProperties } from './numbering.js';
import { listIndent } from './numbering-levels.js';
import { paragraph, styled } from './paragraphs.js';
import type { Writing } from './writing.js';

/** How a list writes the blocks of its items other than paragraphs and lists. */
type ItemBlocks = (content: readonly StoredNode[] | undefined, writing: Writing) => string;

/** The boxes a checklist item leads with in Word, ticked and clear, which the reader reads back. */
const CHECKLIST_BOXES = { ticked: '☒', clear: '☐' } as const;

const isList = (node: StoredNode) => node.type === 'bulletList' || node.type === 'orderedList';

const isChecklistItem = (item: StoredNode) => isBoolean(item.attrs?.checked);

// A checklist item's box, as a character before its text; nothing for a plain item.
function checklistBox(item: StoredNode): string {
  if (!isChecklistItem(item)) return '';
  return run(`${item.attrs?.checked === true ? CHECKLIST_BOXES.ticked : CHECKLIST_BOXES.clear} `);
}

interface ListPlace {
  readonly blocks: ItemBlocks;
  readonly depth: number;
}

interface ItemPlace extends ListPlace {
  readonly writing: Writing;
  readonly number: number;
  /** Whether the paragraph is the item's first, which shows its number. */
  readonly first: boolean;
}

// An item's paragraph: its first numbered, the others under its text. In a quote, the first states
// its level's indent too, which the quote adds its own to (`indentBlocks`).
function itemParagraph(child: StoredNode, item: StoredNode, place: ItemPlace): string {
  const { writing, first } = place;
  const level = Math.min(place.depth, 8);
  const indent = listIndent(writing.counting.styles.list, level);
  const numbering = first ? numberingProperties(place.number, level) : '';
  const left = `w:left="${String(indent.left)}"`;
  let own = first ? '' : `<w:ind ${left}/>`;
  if (first && writing.paragraphStyle === 'Quote') {
    own = `<w:ind ${left} w:hanging="${String(indent.hanging)}"/>`;
  }
  const runs = inlines(child.content, writing);
  const text = item.attrs?.checked === true ? strikeRuns(runs) : runs;
  const box = first ? checklistBox(item) : '';
  return paragraph(box + text, styled('ListParagraph', numbering + own));
}

/** A list, its nested lists one level deeper; every ordered list has its own starting number. */
export function writeList(node: StoredNode, writing: Writing, place: ListPlace): string {
  const { numbering, numbers } = writing.counting;
  const start = isNumber(node.attrs?.start) ? node.attrs.start : 1;
  const level = Math.min(place.depth, 8);
  const listNumber =
    node.type === 'bulletList'
      ? numbers.bullets
      : addNumberedList(numbering, numbers, { start, level });
  const inner = { ...writing, structural: false };
  return keepAcceptedContent(node.content, writing.suggestions)
    .map((item) => {
      const number = isChecklistItem(item) ? numbers.checklist : listNumber;
      return keepAcceptedContent(item.content, writing.suggestions)
        .map((child, index) => {
          if (isList(child)) return writeList(child, writing, { ...place, depth: place.depth + 1 });
          if (child.type !== 'paragraph') return place.blocks([child], inner);
          return itemParagraph(child, item, {
            ...place,
            writing: inner,
            number,
            first: index === 0,
          });
        })
        .join('');
    })
    .join('');
}
