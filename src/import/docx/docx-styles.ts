// What a word processing document's paragraph styles mean in a stored document, by the mapping the
// library's writer uses (`Heading1`, `Title`, `ParagraphLevel2`, `Quote`, `Code`, `Caption`,
// `Custom_<key>`), by Word's built-in style names, and by an outline level a style or its parents
// set. Headings deeper than six levels are read at the sixth; a table of contents' styles mark
// paragraphs to skip. Any other style is read as a plain paragraph.

import { childElement, childElements, childValue, type XmlElement } from '../xml-read.js';

/** Whether a Word on/off property is enabled, including a toggle with no explicit value. */
export const isOn = (element: XmlElement | null) =>
  !!element && !['0', 'false', 'off', 'none'].includes(element.attrs['w:val'] ?? 'true');

/** What a paragraph style makes a paragraph. */
export type ParagraphRole =
  /** A heading; `clamped` when the document had it deeper than the sixth level. */
  | { readonly kind: 'heading'; readonly level: number; readonly clamped?: boolean }
  | { readonly kind: 'title' }
  | { readonly kind: 'paragraph'; readonly level: number }
  | { readonly kind: 'quote' }
  /** A code block; `lines` when each of its lines is a paragraph of its own, as other editors write. */
  | { readonly kind: 'code'; readonly lines?: boolean }
  /** A rule when the paragraph is empty, else a plain paragraph. */
  | { readonly kind: 'rule' }
  | { readonly kind: 'caption' }
  | { readonly kind: 'custom'; readonly key: string; readonly level: number | null }
  /** A table of contents' entry or heading, which the template's lists of contents replace. */
  | { readonly kind: 'contents' }
  /** A style the stored format has no place for, read as a plain paragraph. */
  | { readonly kind: 'other'; readonly name: string };

interface Style {
  readonly id: string;
  readonly name: string;
  readonly basedOn: string | null;
  readonly outline: number | null;
  readonly numPr: XmlElement | null;
  readonly font: string | null;
}

/** A document's styles, as the roles they give paragraphs. */
export interface DocxStyles {
  readonly roleOf: (styleId: string | null) => ParagraphRole;
  /** The numbering a paragraph style gives, itself or through the styles it is based on. */
  readonly numberingOf: (styleId: string | null) => XmlElement | null;
  /** The font a character style sets, itself or through the styles it is based on. */
  readonly fontOf: (styleId: string | null) => string | null;
  /** Whether a character style is one the writer's caption label runs carry. */
  readonly isCaptionLabel: (styleId: string | null) => boolean;
  /** Whether a paragraph style is Word's list paragraph style, which list items carry. */
  readonly isListParagraph: (styleId: string | null) => boolean;
  /** The names of a paragraph style and the styles it is based on, in lower case. */
  readonly namesOf: (styleId: string | null) => string[];
}

const PLAIN: ParagraphRole = { kind: 'paragraph', level: 1 };

// The character styles the writer's caption labels carry, a figure's, a table's and a code block's.
const CAPTION_LABEL_STYLES = new Set(['CaptionLabel', 'TableCaptionLabel', 'CodeCaptionLabel']);

// Built-in styles by their lower-case names, which Word keeps whatever the style id, and the names
// other word processors give the same styles.
const NAMED: ReadonlyMap<string, ParagraphRole> = new Map<string, ParagraphRole>([
  ['normal', PLAIN],
  ['title', { kind: 'title' }],
  ['quote', { kind: 'quote' }],
  ['intense quote', { kind: 'quote' }],
  ['block text', { kind: 'quote' }],
  ['quotations', { kind: 'quote' }],
  ['block quotation', { kind: 'quote' }],
  ['code', { kind: 'code' }],
  ['html preformatted', { kind: 'code', lines: true }],
  ['preformatted text', { kind: 'code', lines: true }],
  ['horizontal line', { kind: 'rule' }],
  ['caption', { kind: 'caption' }],
]);

// Styles that are plain paragraphs in the stored format: Word's text styles and the writer's own.
const PLAIN_NAMES = new Set([
  'list paragraph',
  'body text',
  'no spacing',
  'footnote text',
  'endnote text',
  'comment text',
  'header',
  'footer',
  'table header',
  'table paragraph',
  'plain text',
  'default paragraph style',
  'default style',
  'text body',
  'table contents',
  'table heading',
  'footnote',
  'endnote',
  'frame contents',
]);

const isPlain = (role: ParagraphRole) => role.kind === 'paragraph' && role.level === 1;

// A heading at a level from 1, the levels past six read at six.
function headingRole(level: number): ParagraphRole {
  return level > 6 ? { kind: 'heading', level: 6, clamped: true } : { kind: 'heading', level };
}

function byId(id: string): ParagraphRole | null {
  const heading = /^Heading([1-9])$/.exec(id);
  if (heading) return headingRole(Number(heading[1]));
  const level = /^ParagraphLevel([2-6])$/.exec(id);
  if (level) return { kind: 'paragraph', level: Number(level[1]) };
  const custom = /^Custom_(.+)$/.exec(id);
  if (custom) return { kind: 'custom', key: custom[1] ?? '', level: null };
  return null;
}

function byName(name: string): ParagraphRole | null {
  const lower = name.toLowerCase();
  const heading = /^heading ([1-9])$/.exec(lower);
  if (heading) return headingRole(Number(heading[1]));
  if (/^(toc [1-9]|toc heading|table of figures|contents (?:[1-9]|10|heading))$/.test(lower))
    return { kind: 'contents' };
  if (PLAIN_NAMES.has(lower) || /^list( bullet| number)?( \d)?$/.test(lower)) return PLAIN;
  return NAMED.get(lower) ?? null;
}

// The heading an outline level a style sets makes, or null: levels 0 to 8; 9 is body text.
const outlineRole = (style: Style | undefined): ParagraphRole | null =>
  style?.outline !== null && style?.outline !== undefined && style.outline >= 0 && style.outline < 9
    ? headingRole(style.outline + 1)
    : null;

function stylesOf(root: XmlElement | null): Map<string, Style> {
  const styles = new Map<string, Style>();
  for (const element of childElements(root, 'w:style')) {
    const id = element.attrs['w:styleId'] ?? '';
    const pPr = childElement(element, 'w:pPr');
    const outline = childValue(pPr, 'w:outlineLvl');
    styles.set(id, {
      id,
      name: childValue(element, 'w:name') ?? id,
      basedOn: childValue(element, 'w:basedOn'),
      outline: outline === null ? null : Number(outline),
      numPr: childElement(pPr, 'w:numPr'),
      font: childValue(childElement(element, 'w:rPr'), 'w:rFonts', 'w:ascii'),
    });
  }
  return styles;
}

/** The roles of a document's styles, from its styles part (none when it has none). */
export function readStyles(root: XmlElement | null): DocxStyles {
  const styles = stylesOf(root);
  const roleOf = (styleId: string | null, depth = 0): ParagraphRole => {
    const style = styleId ? styles.get(styleId) : undefined;
    if (!styleId || depth > 10) return PLAIN;
    const own = byId(styleId) ?? (style ? byName(style.name) : null) ?? outlineRole(style);
    if (own) return own;
    // A style based on one with a role takes it, a paragraph level below the first included.
    const parent = style?.basedOn ? roleOf(style.basedOn, depth + 1) : PLAIN;
    return isPlain(parent) ? { kind: 'other', name: style?.name ?? styleId } : parent;
  };
  const numberingOf = (styleId: string | null, depth = 0): XmlElement | null => {
    const style = styleId ? styles.get(styleId) : undefined;
    if (!style || depth > 10) return null;
    return style.numPr ?? numberingOf(style.basedOn, depth + 1);
  };
  const fontOf = (styleId: string | null, depth = 0): string | null => {
    const style = styleId ? styles.get(styleId) : undefined;
    if (!style || depth > 10) return null;
    return style.font ?? fontOf(style.basedOn, depth + 1);
  };
  const namesOf = (styleId: string | null): string[] => {
    const names: string[] = [];
    let style = styleId ? styles.get(styleId) : undefined;
    while (style && names.length <= 10) {
      names.push(style.name.toLowerCase());
      style = style.basedOn ? styles.get(style.basedOn) : undefined;
    }
    return names;
  };
  return {
    roleOf: (styleId) => roleOf(styleId),
    namesOf,
    numberingOf: (styleId) => numberingOf(styleId),
    fontOf: (styleId) => fontOf(styleId),
    isCaptionLabel: (styleId) => CAPTION_LABEL_STYLES.has(styleId ?? ''),
    isListParagraph: (styleId) =>
      !!styleId &&
      (styleId === 'ListParagraph' || styles.get(styleId)?.name.toLowerCase() === 'list paragraph'),
  };
}
