// The pieces of a Word equation (Office Math, OMML) as XML: its runs of text in their math styles
// and its structures, each with its properties in the schema's order.

import { escapeXml } from './word-xml.js';

/** How an equation's text is drawn: as plain text (`nor`), or in a math alphabet and style. */
export interface MathRunStyle {
  readonly nor?: boolean | undefined;
  /** The alphabet: `double-struck`, `script`, `fraktur`, `sans-serif` or `monospace`. */
  readonly scr?: string | undefined;
  /** Upright (`p`), bold (`b`), italic (`i`) or bold italic (`bi`). */
  readonly sty?: string | undefined;
}

/** A piece of an equation: text in a style, which joins the text beside it, or a structure. */
export type MathPiece =
  { readonly text: string; readonly style: MathRunStyle } | { readonly xml: string };

/** A property element with its value. */
export const mathValue = (name: string, value: string): string =>
  `<m:${name} m:val="${escapeXml(value)}"/>`;

/** An argument element of a structure, such as `m:e` or `m:num`. */
export const mathArgument = (name: string, xml: string): string => `<m:${name}>${xml}</m:${name}>`;

/** A structure with its properties, when it has any, before its arguments. */
export const mathStructure = (name: string, args: string, properties = ''): string =>
  `<m:${name}>${properties ? `<m:${name}Pr>${properties}</m:${name}Pr>` : ''}${args}</m:${name}>`;

/** A run of an equation's text in its style. */
export function mathRun(text: string, style: MathRunStyle): string {
  const scripted = `${style.scr ? mathValue('scr', style.scr) : ''}${style.sty ? mathValue('sty', style.sty) : ''}`;
  const properties = style.nor ? '<m:nor/>' : scripted;
  return `<m:r>${properties ? `<m:rPr>${properties}</m:rPr>` : ''}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

const styleKey = (style: MathRunStyle) =>
  `${style.nor ? 'n' : ''}|${style.scr ?? ''}|${style.sty ?? ''}`;

/** Pieces as XML, the text of neighbouring pieces in one style joined into one run. */
export function mathPiecesXml(pieces: readonly MathPiece[]): string {
  let xml = '';
  let text = '';
  let style: MathRunStyle | null = null;
  const flush = () => {
    if (style && text) xml += mathRun(text, style);
    text = '';
    style = null;
  };
  for (const piece of pieces) {
    if ('xml' in piece) {
      flush();
      xml += piece.xml;
    } else {
      if (style && styleKey(style) !== styleKey(piece.style)) flush();
      style = piece.style;
      text += piece.text;
    }
  }
  flush();
  return xml;
}
