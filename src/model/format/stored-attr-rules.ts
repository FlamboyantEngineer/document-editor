// What a stored attribute's value may be beyond the kind its type takes: a whole number in a range,
// a size in pixels, a flag, a short name, or a colour (DOCE-FORMAT-1.8). The reader checks every attribute it
// reads against this one table, so a value out of range is a problem, as a cell span past its limit
// is, never kept and written back.

import { isBoolean, isNumber, isString } from '../../utils/value-guards.js';
import { isCssColor } from '../schema/css-color.js';
import { MAX_PARAGRAPH_LEVEL } from '../schema/element-attributes.js';

/** The longest id, writer, session, thread or style name a stored attribute holds. */
export const MAX_NAME_LENGTH = 256;
/** The largest number a list starts at. */
const MAX_LIST_START = 999_999;
/** The largest line number a linked code block starts at. */
const MAX_START_LINE = 999_999;
/** The largest size of an image, in pixels. */
export const MAX_IMAGE_PIXELS = 100_000;
/** The tallest a table row is set, in pixels. */
const MAX_ROW_HEIGHT = 10_000;

// What a value may be, and how a problem says it.
interface AttrRule {
  holds<V>(value: V): boolean;
  readonly says: string;
}

const whole = (min: number, max: number): AttrRule => ({
  holds: <V>(value: V) =>
    isNumber(value) && Number.isInteger(value) && value >= min && value <= max,
  says: `a whole number from ${String(min)} to ${String(max)}`,
});

const pixels = (max: number): AttrRule => ({
  holds: <V>(value: V) => isNumber(value) && value >= 1 && value <= max,
  says: `a number of pixels from 1 to ${String(max)}`,
});

const FLAG: AttrRule = { holds: isBoolean, says: 'true or false' };

const NAME: AttrRule = {
  holds: <V>(value: V) => isString(value) && value.length <= MAX_NAME_LENGTH,
  says: `text of at most ${String(MAX_NAME_LENGTH)} characters`,
};

// A colour as the colour controls write it: a hex colour, a colour's name or a colour function.
const COLOR: AttrRule = {
  holds: isCssColor,
  says: 'a colour: a hex colour, a colour’s name or a colour function of numbers',
};

// An attribute whose default is null: null, or its rule.
const orNull = (rule: AttrRule): AttrRule => ({
  holds: <V>(value: V) => value === null || rule.holds(value),
  says: `${rule.says}, or null`,
});

const NAME_OR_NULL = orNull(NAME);
const HEADING_LEVEL = whole(1, 6);
const IMAGE_SIZE = pixels(MAX_IMAGE_PIXELS);

// Rules by attribute name.
const rulesOf = (entries: [string, AttrRule][]): ReadonlyMap<string, AttrRule> => new Map(entries);

// The identity and authorship every element and every attributed mark keeps.
const IDENTITY = rulesOf([
  ['dataId', NAME_OR_NULL],
  ['dataAuthor', NAME_OR_NULL],
  ['dataAiSession', NAME_OR_NULL],
  ['commentId', NAME_OR_NULL],
  ['suggestionSplitId', NAME_OR_NULL],
]);

const CELL = rulesOf([
  ['rowHeight', orNull(pixels(MAX_ROW_HEIGHT))],
  ['textColor', orNull(COLOR)],
  ['backgroundColor', orNull(COLOR)],
]);

// Each type's own rules, by its schema name and its attributes' schema names.
const RULES = new Map<string, ReadonlyMap<string, AttrRule>>([
  [
    'paragraph',
    rulesOf([
      ['paragraphLevel', whole(1, MAX_PARAGRAPH_LEVEL)],
      ['className', NAME],
    ]),
  ],
  [
    'heading',
    rulesOf([
      ['level', HEADING_LEVEL],
      ['docTitle', FLAG],
      ['numbered', FLAG],
      ['className', NAME],
    ]),
  ],
  ['ordered_list', rulesOf([['order', whole(0, MAX_LIST_START)]])],
  [
    'code_block',
    rulesOf([
      ['captionEnabled', FLAG],
      ['language', NAME],
    ]),
  ],
  [
    'linked_code_block',
    rulesOf([
      ['startLine', whole(1, MAX_START_LINE)],
      ['language', NAME],
    ]),
  ],
  [
    'figure',
    rulesOf([
      ['captionEnabled', FLAG],
      ['width', IMAGE_SIZE],
      ['height', IMAGE_SIZE],
    ]),
  ],
  [
    'image',
    rulesOf([
      ['templateImageWidth', IMAGE_SIZE],
      ['templateImageHeight', IMAGE_SIZE],
      ['templateImageConstrain', FLAG],
    ]),
  ],
  ['table', rulesOf([['captionEnabled', FLAG]])],
  ['table_cell', CELL],
  ['table_header', CELL],
  [
    'toc_block',
    rulesOf([
      ['minLevel', HEADING_LEVEL],
      ['tocType', NAME],
    ]),
  ],
  ['layout_section', rulesOf([['preset', NAME]])],
  ['mention', rulesOf([['userId', NAME]])],
  ['signature', rulesOf([['userId', NAME]])],
  ['template_variable', rulesOf([['variableKey', NAME]])],
  ['abbreviation_reference', rulesOf([['entryId', NAME]])],
  [
    'reference',
    rulesOf([
      ['broken', FLAG],
      ['includeRevision', FLAG],
    ]),
  ],
]);

/**
 * What is wrong with a stored attribute's value by the type's rules, or null: one out of its
 * range, of another kind than its rule's, or a name too long (DOCE-FORMAT-1.8).
 */
export function valueProblem<V>(type: string, name: string, value: V): string | null {
  const rule = RULES.get(type)?.get(name) ?? IDENTITY.get(name);
  return !rule || rule.holds(value) ? null : `it must be ${rule.says}`;
}
