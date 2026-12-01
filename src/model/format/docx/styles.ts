// The styles part: the template's styles as Word's paragraph and character styles, by the ids the
// writer and the reader share (FORMAT §5): Normal, Title, Heading1 to Heading6, ParagraphLevel2 to
// ParagraphLevel6, the block styles, and each custom style as `Custom_<key>`; and the document's
// defaults: the language its text is in, and the direction its paragraphs run in.

import { blockPixels, templateBlockNumbers } from '../../templates/block-numbers.js';
import { resolveFootnoteSettings } from '../../templates/template-scopes.js';
import {
  resolveContentsList,
  type ResolvedContentsLevel,
} from '../../templates/template-settings.js';
import type { TemplateFile, TemplateStyles, TextSettings } from '../template-format.js';
import { FOOTNOTE_TEXT_SIZE, footnoteAreaLength } from './notes.js';
import { type ParagraphExtras, paragraphProperties, runProperties } from './word-properties.js';
import { escapeXml, toTwips, WORD_NAMESPACES, XML_DECLARATION } from './word-xml.js';

/** What a paragraph style is: its id, name and parent, and what it sets. */
export interface ParagraphStyle {
  readonly id: string;
  readonly name: string;
  readonly text?: TextSettings | null | undefined;
  readonly extras?: ParagraphExtras | undefined;
  readonly basedOn?: string | null | undefined;
  readonly next?: string | undefined;
  readonly isDefault?: boolean | undefined;
}

// The size of a scope's paragraphs in CSS pixels, which a block number in `em` is of; the editor's
// when the template states none it reads.
const PARAGRAPH_SIZE = 12;

/** How far a scope's quotes stand in on each side, in twips, as the editor lays them out. */
export function quoteIndent(styles: TemplateStyles): number {
  const em = (toTwips(styles.paragraph?.size) ?? PARAGRAPH_SIZE * 15) / 15;
  return Math.round(blockPixels(templateBlockNumbers(styles).quoteIndent, em) * 15);
}

/** The style a custom style key is written as. */
export function customStyleId(key: string): string {
  return `Custom_${key}`;
}

/** The style a paragraph level is written as: Normal at level 1, ParagraphLevelN below it. */
export function paragraphLevelStyleId(level: number): string {
  return level > 1 ? `ParagraphLevel${String(level)}` : 'Normal';
}

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

/** The document's defaults beside its styles, and the styles of the section scopes that differ. */
interface DocumentStyleSettings {
  /** The direction the document's paragraphs run in. */
  readonly direction: 'ltr' | 'rtl';
  /** The language the document's text is in, a language tag. */
  readonly language: string;
  /** Each differing section scope's paragraph styles, written after the template's. */
  readonly sectionStyles?: readonly ParagraphStyle[] | undefined;
}

/** A paragraph style element. */
export function writeParagraphStyle(style: ParagraphStyle): string {
  const paragraph = paragraphProperties(style.text, style.extras);
  const run = runProperties(style.text);
  return [
    `<w:style w:type="paragraph"${style.isDefault ? ' w:default="1"' : ''} w:styleId="${escapeXml(style.id)}">`,
    `<w:name w:val="${escapeXml(style.name)}"/>`,
    style.basedOn === null ? '' : `<w:basedOn w:val="${style.basedOn ?? 'Normal'}"/>`,
    style.next ? `<w:next w:val="${style.next}"/>` : '',
    '<w:qFormat/>',
    paragraph ? `<w:pPr>${paragraph}</w:pPr>` : '',
    run ? `<w:rPr>${run}</w:rPr>` : '',
    '</w:style>',
  ].join('');
}

const characterStyle = (id: string, name: string, run: string) =>
  `<w:style w:type="character" w:styleId="${id}"><w:name w:val="${name}"/>${run ? `<w:rPr>${run}</w:rPr>` : ''}</w:style>`;

// The paragraph levels below the first, indented as the editor indents them unless a level sets
// where its text starts.
function levelStyles(styles: TemplateStyles): ParagraphStyle[] {
  const levels = styles.paragraph?.numbering?.levels ?? [];
  return [2, 3, 4, 5, 6].map((level) => ({
    id: paragraphLevelStyleId(level),
    name: `Paragraph Level ${String(level)}`,
    extras: { indent: levels[level - 1]?.textIndent ?? `${String((level - 1) * 20)}pt` },
  }));
}

// Each kind's caption style: a figure's is Word's own, a table's and a code block's based on it.
function captionStyles(styles: TemplateStyles): ParagraphStyle[] {
  return [
    { id: 'Caption', name: 'caption', text: styles.figure?.caption?.text },
    {
      id: 'TableCaption',
      name: 'Table Caption',
      text: styles.table?.caption?.text,
      basedOn: 'Caption',
    },
    {
      id: 'CodeCaption',
      name: 'Code Caption',
      text: styles.codeBlock?.caption?.text,
      basedOn: 'Caption',
    },
  ];
}

function blockStyles(template: TemplateFile, styles: TemplateStyles): ParagraphStyle[] {
  const list = styles.list;
  const header = styles.table?.header;
  const footnotes = resolveFootnoteSettings(template);
  const entrySpacing = footnoteAreaLength(footnotes.entrySpacing, footnotes.text);
  return [
    {
      id: 'ListParagraph',
      name: 'List Paragraph',
      text: { spaceBefore: list?.spaceBefore, spaceAfter: list?.spaceAfter },
    },
    {
      id: 'Quote',
      name: 'Quote',
      extras: { indent: `${String(quoteIndent(styles) / 20)}pt`, bothSides: true },
    },
    {
      id: 'Code',
      name: 'Code',
      text: styles.codeBlock,
      extras: { shading: styles.codeBlock?.background },
    },
    ...captionStyles(styles),
    {
      id: 'TableHeader',
      name: 'Table Header',
      text: { color: header?.color, weight: header?.weight ?? 700 },
    },
    {
      id: 'FootnoteText',
      name: 'footnote text',
      // Entries stand the template's spacing apart, as the editor's footnote area sets them.
      text: { size: FOOTNOTE_TEXT_SIZE, spaceAfter: entrySpacing, ...footnotes.text },
    },
    { id: 'Header', name: 'header' },
    { id: 'Footer', name: 'footer' },
    { id: 'CommentText', name: 'annotation text' },
  ];
}

// The styles of a list of contents: its title's, each level's of a table of contents, and the
// entries' of the other lists, which Word builds lists of figures with, from the template's lists.
function contentsStyles(styles: TemplateStyles): ParagraphStyle[] {
  const toc = resolveContentsList(styles.contents, 'toc');
  const figures = resolveContentsList(styles.contents, 'figures');
  const entry = (level: ResolvedContentsLevel | undefined) => ({
    text: { ...level?.font, spaceBefore: level?.spaceBefore, spaceAfter: level?.spaceAfter },
    extras: { indent: level?.indentation },
    next: 'Normal',
  });
  return [
    { id: 'TOCHeading', name: 'TOC Heading', text: toc.titleFont, next: 'Normal' },
    ...HEADING_LEVELS.map((level) => ({
      id: `TOC${String(level)}`,
      name: `toc ${String(level)}`,
      ...entry(toc.levels[level - 1]),
    })),
    { id: 'TableofFigures', name: 'table of figures', ...entry(figures.levels[0]) },
  ];
}

/**
 * The paragraph styles of a scope's styles, in the order they are written: the template's own, or
 * a section's over the template's (`templateScopeStyles`).
 */
export function paragraphStyleList(
  template: TemplateFile,
  styles: TemplateStyles,
): ParagraphStyle[] {
  const paragraph = styles.paragraph;
  return [
    { id: 'Normal', name: 'Normal', text: paragraph, basedOn: null, isDefault: true },
    { id: 'Title', name: 'Title', text: styles.title, next: 'Normal' },
    ...HEADING_LEVELS.map((level) => ({
      id: `Heading${String(level)}`,
      name: `heading ${String(level)}`,
      text: styles[`heading${level}`],
      next: 'Normal',
      extras: { keepNext: true, outlineLevel: level },
    })),
    ...levelStyles(styles),
    ...blockStyles(template, styles),
    ...contentsStyles(styles),
    ...Object.entries(styles.custom ?? {}).map(([key, text]) => ({
      id: customStyleId(key),
      name: key,
      text,
    })),
  ];
}

// The language every run is in, and the direction of every paragraph, unless a style says other.
function documentDefaults(settings: DocumentStyleSettings): string {
  const language = escapeXml(settings.language);
  const lang = `<w:lang w:val="${language}" w:eastAsia="${language}" w:bidi="${language}"/>`;
  const bidi =
    settings.direction === 'rtl' ? '<w:pPrDefault><w:pPr><w:bidi/></w:pPr></w:pPrDefault>' : '';
  return `<w:docDefaults><w:rPrDefault><w:rPr>${lang}</w:rPr></w:rPrDefault>${bidi}</w:docDefaults>`;
}

/** The styles part of a document written with a resolved template. */
export function writeStylesPart(template: TemplateFile, settings: DocumentStyleSettings): string {
  const styles = template.styles ?? {};
  const footnotes = template.footnotes;
  const paragraphStyles = paragraphStyleList(template, styles);
  return [
    XML_DECLARATION,
    `<w:styles ${WORD_NAMESPACES}>`,
    documentDefaults(settings),
    ...[...paragraphStyles, ...(settings.sectionStyles ?? [])].map(writeParagraphStyle),
    characterStyle(
      'FootnoteReference',
      'footnote reference',
      `${runProperties(footnotes?.marker)}<w:vertAlign w:val="superscript"/>`,
    ),
    characterStyle('CaptionLabel', 'Caption Label', runProperties(styles.figure?.caption?.label)),
    characterStyle(
      'TableCaptionLabel',
      'Table Caption Label',
      runProperties(styles.table?.caption?.label),
    ),
    characterStyle(
      'CodeCaptionLabel',
      'Code Caption Label',
      runProperties(styles.codeBlock?.caption?.label),
    ),
    // Inline code, in the code's font and size, as the editor sets it.
    characterStyle(
      'InlineCode',
      'Inline Code',
      runProperties({ font: styles.codeBlock?.font ?? 'monospace', size: styles.codeBlock?.size }),
    ),
    characterStyle('Hyperlink', 'Hyperlink', '<w:color w:val="0563C1"/><w:u w:val="single"/>'),
    characterStyle('CommentReference', 'annotation reference', '<w:sz w:val="16"/>'),
    '</w:styles>',
  ].join('');
}
