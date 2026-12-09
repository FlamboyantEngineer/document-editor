// The items a template variable puts on the lines (DOCE-PAGINATION-9.5 and 11.13).

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { type BodyVariables, PAGE_VARIABLES } from './body-variables.js';
import { type CodeItem, markedBox, markedItem } from './code-boxes.js';
import type { ValueBoxAt } from './line-table.js';
import { pageBoxWidth } from './page-box.js';
import type { ReserveCluster, ReservedBox } from './reserved-boxes.js';
import { type BlockTypography, fontString, markedFont } from './typography.js';
import { holdsReserved, valueLines, type ValueWord, variableText } from './variable-pieces.js';

interface VariableItem {
  readonly item: CodeItem;
  readonly offset: number;
  /** Whether the text in this item can grow its line. */
  readonly shown: boolean;
  readonly side?: number;
  readonly node?: number;
  readonly words?: readonly ValueWord[];
  readonly feed?: boolean;
  readonly reserved?: ReservedBox;
  readonly valueBox?: ValueBoxAt;
}

interface VariablePlace {
  readonly offset: number;
  readonly typography: BlockTypography;
  readonly variables?: ReadonlyMap<string, string> | undefined;
  readonly bodyVariables?: BodyVariables | undefined;
  readonly reserve?: ReserveCluster | undefined;
  readonly widthOfText?: ((text: string, font: string) => number) | undefined;
}

function valueItems(
  value: string,
  {
    offset,
    reserve,
    widthOfText,
    marks,
    font,
  }: VariablePlace & {
    readonly marks: readonly Mark[];
    readonly font: string;
  },
): VariableItem[] {
  return valueLines(value).map(({ text, words, feed }) => {
    const side = words[0]?.side ?? 0;
    const at = offset + 1;
    const place = { offset: at, side, feed, shown: text !== '' };
    if (widthOfText && holdsReserved(text, font, reserve)) {
      const width = widthOfText(text, font);
      const valueBox = { at, side, through: words.at(-1)?.side ?? side, width };
      return { ...place, item: markedBox(width, marks), valueBox };
    }
    const item = text ? markedItem({ text, font }, marks) : { width: 0 };
    return { ...place, item, words };
  });
}

/** A page number's box, the projected value's rows, or the text a variable node stores. */
export function variableItems(child: ProseMirrorNode, place: VariablePlace): VariableItem[] {
  const { offset, variables, bodyVariables: body } = place;
  const { marks, nodeSize } = child;
  const key = String(child.attrs.variableKey ?? '');
  const font = fontString(markedFont(place.typography, marks));
  const counter = variables ? variables.get(key) : body?.digits();
  if (PAGE_VARIABLES.has(key) && counter) {
    const width = pageBoxWidth(counter, font, place.widthOfText);
    const reserved = { from: offset, to: offset + nodeSize, width };
    return [{ item: markedBox(width, marks), offset, reserved, shown: true }];
  }
  const { text, value } = variableText(child, { key, variables, body });
  if (value) return valueItems(text, { ...place, marks, font });
  const item = text ? markedItem({ text, font, break: 'never' }, marks) : { width: 0 };
  return [{ item, offset, node: nodeSize, shown: text !== '' }];
}
