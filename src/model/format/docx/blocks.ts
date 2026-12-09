// Blocks as Word's paragraphs and tables: paragraphs and headings, lists on the template's bullets
// and numbers, quotes, code, display math with its number, tables, figures as their pictures with their caption, page
// breaks, rules and lists of contents (`contents.ts`).

import { isString } from '../../../utils/value-guards.js';
import { storedBodyOf } from '../../schema/caption-content.js';
import type { StoredNode } from '../document-format.js';
import { keepAcceptedContent, writtenCode } from '../left-out.js';
import { withBookmark } from './bookmarks.js';
import { writeContents } from './contents.js';
import { countObject } from './counting.js';
import { alignParagraphs, indentBlocks } from './direct-properties.js';
import { displayEquation, equationTabs } from './equations.js';
import { run } from './inline.js';
import { writeList } from './lists.js';
import { paragraph, styled, writeHeading, writeParagraph } from './paragraphs.js';
import { pictureRun } from './pictures.js';
import { quoteIndent } from './styles.js';
import { captionParagraph, writeTable } from './tables.js';
import type { Writing } from './writing.js';

// The base page's text width in twips, for blocks written where it is not known.
const BASE_TEXT_WIDTH = 9026;

const text = <V>(value: V): string => (isString(value) ? value : '');

// A quote: its blocks in the quote style, standing in on both sides by the template's indent, a
// quote inside it by its own more, as the editor lays it out.
function quoteOf(node: StoredNode, writing: Writing): string {
  const indent = quoteIndent(writing.counting.styles);
  const width = writing.textWidth === undefined ? undefined : writing.textWidth - 2 * indent;
  const inner: Writing = {
    ...writing,
    structural: false,
    paragraphStyle: 'Quote',
    textWidth: width !== undefined && width > 0 ? width : writing.textWidth,
  };
  return indentBlocks(writeBlocks(node.content, inner), indent);
}

// Code as one paragraph in the code style, its lines parted by line breaks, after its caption.
function codeOf(source: string, node: StoredNode, writing: Writing): string {
  const settings = writing.counting.styles.codeBlock?.caption;
  const caption = captionParagraph(node, 'codeBlock', writing);
  const lines = source
    .split('\n')
    .map((line) => run(line))
    .join('<w:r><w:br/></w:r>');
  const code = paragraph(lines, styled('Code'));
  return settings?.placement === 'below' ? code + caption : caption + code;
}

// Display math as a Word equation, centred, or with its number at the right margin.
function mathOf(node: StoredNode, writing: Writing): string {
  const label = writing.pageRegion ? '' : countObject(writing.counting, 'equation');
  const equation = displayEquation(text(node.attrs?.source), label);
  if (!label) return paragraph(equation, '', writing.paragraphStyle);
  const tabs = equationTabs(writing.textWidth ?? BASE_TEXT_WIDTH);
  return paragraph(equation + run(label), tabs, writing.paragraphStyle);
}

// Where a figure's layout aligns it and its caption, as Word's justification; none at the start.
const FIGURE_ALIGNMENT = new Map<string, string>([
  ['center', 'center'],
  ['right', 'right'],
]);

// A figure as its picture, standing where its layout puts it at its size, or across the text's
// width when it fills it, with its caption aligned beside it.
function figureOf(node: StoredNode, writing: Writing): string {
  const settings = writing.counting.styles.figure?.caption;
  const layout = text(node.attrs?.layout);
  const across = FIGURE_ALIGNMENT.get(layout);
  const written = captionParagraph(node, 'figure', writing);
  const caption = across ? alignParagraphs(written, across) : written;
  const picture = pictureRun(node, writing, { fill: layout === 'fit-page-width' });
  const alignment = across ? `<w:jc w:val="${across}"/>` : '';
  const figure = paragraph(picture, alignment, writing.paragraphStyle);
  return settings?.placement === 'above' ? caption + figure : figure + caption;
}

const BLOCKS = new Map<string, (node: StoredNode, writing: Writing) => string>([
  ['paragraph', writeParagraph],
  ['heading', writeHeading],
  ['bulletList', (node, writing) => writeList(node, writing, { blocks: writeBlocks, depth: 0 })],
  ['orderedList', (node, writing) => writeList(node, writing, { blocks: writeBlocks, depth: 0 })],
  ['blockquote', quoteOf],
  [
    'codeBlock',
    (node, writing) => codeOf(writtenCode(storedBodyOf(node), writing.suggestions), node, writing),
  ],
  ['linkedCode', (node, writing) => codeOf(text(node.attrs?.code), node, writing)],
  ['mathBlock', mathOf],
  ['table', (node, writing) => writeTable(node, writing, writeBlocks)],
  ['figure', figureOf],
  [
    'pageBreak',
    (_node, writing) => paragraph('<w:r><w:br w:type="page"/></w:r>', '', writing.paragraphStyle),
  ],
  [
    'rule',
    (_node, writing) =>
      paragraph(
        '',
        '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>',
        writing.paragraphStyle,
      ),
  ],
  ['contents', writeContents],
]);

/** Blocks as Word's body content, leaving out what the suggestions leave out. */
export function writeBlocks(content: readonly StoredNode[] | undefined, writing: Writing): string {
  return keepAcceptedContent(content, writing.suggestions)
    .map((node) => {
      const write = BLOCKS.get(node.type);
      if (write) return withBookmark(write(node, writing), node, writing.bookmarks);
      // A container the writer does not know is written as its content; one with none is reported.
      if (!node.content) writing.leftOut({ type: node.type, reason: 'unknown' });
      return writeBlocks(node.content, writing);
    })
    .join('');
}
