// The box a page's number or the page count takes (DOCE-PAGINATION-11.10, 11.13).

import { isString } from '../utils/value-guards.js';
import { PAGE_COUNTER_DIGITS } from './body-variables.js';
import { ceilUnit } from './layout-units.js';
import { textWidth } from './metrics.js';

/**
 * Room for the widest digits the font draws, growing when a known counter needs more room.
 * The renderer uses the same unkerned digits, including in fonts with proportional numerals.
 */
export function pageBoxWidth(
  value: number | string,
  font: string,
  measure: typeof textWidth = textWidth,
): number {
  let widest = 0;
  for (const digit of '0123456789') widest = Math.max(widest, measure(digit, font));
  const digits = isString(value) ? PAGE_COUNTER_DIGITS : Math.max(PAGE_COUNTER_DIGITS, value);
  const reserved = digits * widest;
  if (!isString(value) || value.length <= PAGE_COUNTER_DIGITS) return ceilUnit(reserved);
  let width = 0;
  for (const digit of value) width += measure(digit, font);
  return ceilUnit(Math.max(reserved, width));
}
