// Every symbol of the Unicode blocks a document writes with, by block: letters with accents, Greek
// and Cyrillic, punctuation, currency, letterlike symbols, number forms, arrows, mathematics,
// technical symbols, shapes, symbols and dingbats. Each is named by its code point, which the
// picker's search finds it by.

import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';

/** The Unicode blocks the symbol picker offers, by their first and last code points. */
export const SYMBOL_BLOCKS: readonly (readonly [
  id: string,
  label: string,
  from: number,
  to: number,
])[] = [
  ['latin-1', 'Latin-1 supplement', 0x00_a1, 0x00_ff],
  ['latin-extended-a', 'Latin extended A', 0x01_00, 0x01_7f],
  ['latin-extended-b', 'Latin extended B', 0x01_80, 0x02_4f],
  ['greek-coptic', 'Greek and Coptic', 0x03_70, 0x03_ff],
  ['cyrillic', 'Cyrillic', 0x04_00, 0x04_ff],
  ['punctuation', 'General punctuation', 0x20_10, 0x20_5e],
  ['scripts', 'Superscripts and subscripts', 0x20_70, 0x20_9c],
  ['currency', 'Currency symbols', 0x20_a0, 0x20_c0],
  ['letterlike', 'Letterlike symbols', 0x21_00, 0x21_4f],
  ['number-forms', 'Number forms', 0x21_50, 0x21_8b],
  ['arrows-block', 'Arrows', 0x21_90, 0x21_ff],
  ['operators', 'Mathematical operators', 0x22_00, 0x22_ff],
  ['technical', 'Miscellaneous technical', 0x23_00, 0x23_ff],
  ['enclosed', 'Enclosed alphanumerics', 0x24_60, 0x24_ff],
  ['box-drawing', 'Box drawing', 0x25_00, 0x25_7f],
  ['block-elements', 'Block elements', 0x25_80, 0x25_9f],
  ['shapes', 'Geometric shapes', 0x25_a0, 0x25_ff],
  ['symbols', 'Miscellaneous symbols', 0x26_00, 0x26_ff],
  ['dingbats', 'Dingbats', 0x27_00, 0x27_bf],
  ['math-a', 'Miscellaneous mathematical symbols A', 0x27_c0, 0x27_ef],
  ['arrows-a', 'Supplemental arrows A', 0x27_f0, 0x27_ff],
  ['arrows-b', 'Supplemental arrows B', 0x29_00, 0x29_7f],
  ['math-b', 'Miscellaneous mathematical symbols B', 0x29_80, 0x29_ff],
  ['operators-supplement', 'Supplemental mathematical operators', 0x2a_00, 0x2a_ff],
  ['symbols-arrows', 'Miscellaneous symbols and arrows', 0x2b_00, 0x2b_ff],
];

// A character a writer inserts: a letter, number, punctuation or symbol, never a mark, a control
// or a code point no character holds.
const INSERTABLE = /^[\p{L}\p{N}\p{P}\p{S}]$/u;

/** A character's code point in Unicode notation, such as `U+00A9`. */
export const codePointName = (char: string) =>
  `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/** The symbols of each block, named by their code point unless `names` names them. */
export function symbolBlocks(
  names: ReadonlyMap<string, string> = new Map(),
): CharacterGridCategory[] {
  return SYMBOL_BLOCKS.map(([id, label, from, to]) => {
    const characters = [];
    for (let code = from; code <= to; code += 1) {
      const char = String.fromCodePoint(code);
      if (!INSERTABLE.test(char)) continue;
      const point = codePointName(char);
      const name = names.get(char);
      characters.push({ char, name: name ? `${name} ${point}` : point });
    }
    return { id, label, characters };
  });
}
