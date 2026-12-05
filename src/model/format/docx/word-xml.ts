// The XML a word processing document is written in: its declaration, the namespaces its parts use,
// escaped text, and the units its lengths, sizes and colors are written in.

import { isString } from '../../../utils/value-guards.js';
import { lengthToCssPx } from '../../templates/template-css-values.js';

/** The declaration every part starts with. */
export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** The namespaces of the main document parts; the 2010 and 2012 extensions may be ignored. */
export const WORD_NAMESPACES =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14 w15"';

/**
 * Text as XML character data or an attribute value. XML holds no control character but the tab and
 * the line breaks, and a word processor reports a part that holds another as damaged.
 */
export function escapeXml(value: string): string {
  return value
    .replaceAll(/[^\P{Cc}\t\n\r]|[￾￿]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// CSS pixels in a length, or null for one that is not an absolute length.
function pixels(length: string | null | undefined): number | null {
  const css = lengthToCssPx(length);
  return css === null ? null : Number.parseFloat(css);
}

/** A length in twentieths of a point, as Word writes spacing and indents; null when unreadable. */
export function toTwips(length: string | undefined | null): number | null {
  const value = pixels(length);
  return value === null ? null : Math.round(value * 15);
}

/** A length in half points, as Word writes font sizes; null when unreadable. */
export function toHalfPoints(length: string | null | undefined): number | null {
  const value = pixels(length);
  return value === null ? null : Math.round(value * 1.5);
}

const channel = (value: string) =>
  Math.max(0, Math.min(255, Math.round(Number(value))))
    .toString(16)
    .padStart(2, '0');

/**
 * A template's color as Word writes it, `1F2937`, from a hex color or an `rgb()` color of
 * numbers; null for anything else, which Word leaves to its default.
 */
export function toWordColor<V>(color: V): string | null {
  if (!isString(color)) return null;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/][\s\d.%]*)?\)$/i.exec(color.trim());
  if (rgb)
    return rgb
      .slice(1, 4)
      .map((value) => channel(value))
      .join('')
      .toUpperCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full =
    hex.length === 3
      ? Array.from(hex)
          .map((digit) => digit + digit)
          .join('')
      : hex;
  return full.toUpperCase();
}

const GENERIC_FONTS = new Map<string, string>([
  ['serif', 'Times New Roman'],
  ['sans-serif', 'Arial'],
  ['monospace', 'Courier New'],
  ['ui-serif', 'Times New Roman'],
  ['ui-sans-serif', 'Arial'],
  ['ui-monospace', 'Courier New'],
  ['system-ui', 'Arial'],
]);

/** The font family Word uses for a template font: its first family, a generic one named. */
export function toWordFont(font: string | null | undefined): string | null {
  if (!isString(font)) return null;
  const first = font.split(',')[0]?.replaceAll(/["']/g, '').trim() ?? '';
  if (!first) return null;
  return GENERIC_FONTS.get(first.toLowerCase()) ?? first;
}
