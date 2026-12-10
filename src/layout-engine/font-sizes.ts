// A font's two sizes (DOCE-PAGINATION-9.5): the one text is measured at, to the layout unit, and
// the one CSS draws it at, which an `em` length and the font's ascent and descent are read at.

import { snap } from './layout-units.js';
import type { FontStyle } from './typography.js';

type Sizes = Pick<FontStyle, 'size' | 'cssSize'>;

/** A font's sizes at the size CSS draws it at; the CSS size kept only where it is not the other. */
export function fontSizes(size: number): Sizes {
  const snapped = snap(size);
  return snapped === size ? { size } : { size: snapped, cssSize: size };
}

/** The size CSS draws a font at. */
export function cssSizeOf(font: Sizes): number {
  return font.cssSize ?? font.size;
}

/** Chromium's ratio for `font-size: smaller`, which subscript and superscript use. */
const SMALLER_RATIO = 1.2;

/** A font at `font-size: smaller`, as subscript, superscript and a footnote marker's `sup` take. */
export function smallerFont(font: FontStyle): FontStyle {
  return { ...font, size: snap(font.size / SMALLER_RATIO), cssSize: undefined };
}
