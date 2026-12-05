// What a run's properties do to the text it shows, beyond its marks: hidden text is not shown, all
// capitals show its letters upper-case, and a symbol font (`docx-symbols.ts`) shows its own
// characters for the codes of others.

import type { ImportWarnings } from '../import-warnings.js';
import { childElement, childValue, type XmlElement } from '../xml-read.js';
import { isOn } from './docx-styles.js';
import { symbolFont, symbolText } from './docx-symbols.js';

/** How a run shows its text. */
export interface RunText {
  readonly hidden: boolean;
  readonly caps: boolean;
  readonly font: ReturnType<typeof symbolFont>;
}

/**
 * The script raised or lowered text (`w:position`) set in a size of its own is, as other word
 * processors write superscript and subscript; null for text at its own size.
 */
export function scriptOf(rPr: XmlElement | null): 'superscript' | 'subscript' | null {
  const position = Number(childValue(rPr, 'w:position') ?? 0);
  if (!position || !childElement(rPr, 'w:sz')) return null;
  return position > 0 ? 'superscript' : 'subscript';
}

/** How a run's direct properties (`w:rPr`) show its text. */
export function runTextOf(rPr: XmlElement | null): RunText {
  return {
    hidden: isOn(childElement(rPr, 'w:vanish')) || isOn(childElement(rPr, 'w:specVanish')),
    caps: isOn(childElement(rPr, 'w:caps')),
    font: symbolFont(
      childValue(rPr, 'w:rFonts', 'w:ascii') ?? childValue(rPr, 'w:rFonts', 'w:hAnsi'),
    ),
  };
}

const unmatched = (warnings: ImportWarnings, font: string, code: number) =>
  warnings.add('content-left-out', `${font} character ${code.toString(16).toUpperCase()}`);

/** A run's text as it shows: in its symbol font's characters, upper-case under all capitals. */
export function shownText(
  text: string,
  run: RunText | undefined,
  warnings: ImportWarnings,
): string {
  const mapped = run?.font
    ? Array.from(text)
        .map((character) => {
          const code = character.codePointAt(0) ?? 0;
          const shown = symbolText(run.font ?? 'symbol', code);
          if (shown === null) unmatched(warnings, run.font ?? '', code);
          return shown ?? '';
        })
        .join('')
    : text;
  return run?.caps ? mapped.toUpperCase() : mapped;
}

/**
 * A symbol's (`w:sym`) character: in Symbol or Wingdings the character the font shows, with a
 * `content-left-out` warning where Unicode has none; in another font the code's own character,
 * its private-use form (0xF020 to 0xF0FF) read as the code below it. Null for no character.
 */
export function symbolCharacter(element: XmlElement, warnings: ImportWarnings): string | null {
  const code = Number.parseInt(element.attrs['w:char'] ?? '', 16);
  if (!Number.isInteger(code) || code < 0 || code > 0x10_ff_ff) return null;
  const font = symbolFont(element.attrs['w:font']);
  if (!font)
    return String.fromCodePoint(code >= 0xf0_20 && code <= 0xf0_ff ? code - 0xf0_00 : code);
  const shown = symbolText(font, code);
  if (shown === null) unmatched(warnings, font, code);
  return shown;
}
