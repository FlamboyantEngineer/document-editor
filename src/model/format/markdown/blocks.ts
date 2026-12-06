// A document's blocks as Markdown: headings, paragraphs, lists, quotes, code, math, tables,
// figures, rules, template blocks and lists of abbreviations, as tables. A block a suggestion
// leaves out, a page break and any other list of contents are left out.

import { isBoolean, isNumber } from '../../../utils/value-guards.js';
import { storedBodyOf } from '../../schema/caption-content.js';
import { storedMathSource, type StoredNode } from '../document-format.js';
import { keepAcceptedContent } from '../left-out.js';
import { abbreviationTable } from './abbreviations.js';
import { codeFence, escapeHeadingEnd, escapeLineStart } from './escape.js';
import { captionLine, imageOf, inlines } from './inlines.js';
import { tableOf } from './tables.js';
import { text, type Writing } from './writing.js';

const inlineText = (content: readonly StoredNode[] | undefined) =>
  (content ?? []).map((node) => text(node.text)).join('');

// Prefixes every line of a block, the first with `first`, the others with `rest` and blank ones
// with `blank`: a quote's blank lines keep its marker, so that its blocks stay in it.
const prefixed = (
  block: string,
  [first, rest = ' '.repeat(first.length), blank = '']: readonly [string, string?, string?],
) =>
  block
    .split('\n')
    .map((line, index) => (line ? `${index === 0 ? first : rest}${line}` : blank))
    .join('\n');

// A caption below the block it captions, in italics.
const captioned = (block: string, caption: string) => (caption ? `${block}\n\n${caption}` : block);
// An item whose blocks are all left out, as by a suggestion, is left out with its marker.
// A checklist item leads with its box, as task lists write it: `- [ ] ` or `- [x] `.
const box = (item: StoredNode) =>
  isBoolean(item.attrs?.checked) ? (item.attrs.checked ? '[x] ' : '[ ] ') : '';

function listOf(node: StoredNode, writing: Writing, alternate: boolean): string {
  const ordered = node.type === 'orderedList';
  const bullet = alternate ? '+ ' : '- ';
  const suffix = alternate ? ') ' : '. ';
  const start = isNumber(node.attrs?.start) ? node.attrs.start : 1;
  return (node.content ?? [])
    .map((item) => ({ item, text: blocks(item.content, writing).join('\n\n') }))
    .filter(({ text: written }) => written !== '')
    .map(({ item, text: written }, index) =>
      prefixed(`${box(item)}${written}`, [ordered ? String(start + index) + suffix : bullet]),
    )
    .join('\n');
}

// A figure as an image with its caption; one with no address is written as its caption alone.
function figureOf(node: StoredNode, writing: Writing): string | null {
  const image = imageOf(node, writing);
  const caption = captionLine(node, writing);
  return image ? captioned(image, caption) : caption || null;
}

const fenced = <V>(code: string, language: V) =>
  codeFence(code, text(language) === 'plaintext' ? '' : text(language));

// A paragraph's lines; the spaces it starts with are left out, since Markdown reads a paragraph
// without them, and four of them as code.
const paragraphOf = (node: StoredNode, writing: Writing) =>
  inlines(node.content, writing)
    .replace(/^[ \t]+/, '')
    .split('\n')
    .map(escapeLineStart)
    .join('\n');

// The writers of the blocks a document holds, by stored type; a block of another type writes its
// content's blocks, and one without content is left out.
const BLOCKS = new Map<string, (node: StoredNode, writing: Writing) => string | null>([
  ['paragraph', paragraphOf],
  [
    'heading',
    (node, writing) => {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
      const content = inlines(node.content, { ...writing, inHeading: true });
      return `${'#'.repeat(level)} ${escapeHeadingEnd(content)}`;
    },
  ],
  [
    'blockquote',
    (node, writing) => prefixed(blocks(node.content, writing).join('\n\n'), ['> ', '> ', '>']),
  ],
  [
    'codeBlock',
    (node, writing) =>
      captioned(
        fenced(inlineText(storedBodyOf(node)), node.attrs?.language),
        captionLine(node, writing),
      ),
  ],
  ['linkedCode', (node) => fenced(text(node.attrs?.code), node.attrs?.language)],
  ['mathBlock', (node) => `$$\n${storedMathSource(node)}\n$$`],
  ['table', (node, writing) => tableOf(node, writing, blocks)],
  ['figure', figureOf],
  ['rule', () => '---'],
  ['pageBreak', () => null],
  [
    'contents',
    (node, writing) =>
      node.attrs?.kind === 'abbreviations' ? abbreviationTable(writing.abbreviations()) : null,
  ],
]);

/** A run of blocks, keeping adjacent lists separate by alternating their marker. */
export function blocks(content: readonly StoredNode[] | undefined, writing: Writing): string[] {
  const result: string[] = [];
  let previousList: string | null = null;
  for (const node of keepAcceptedContent(content, writing.suggestions)) {
    const list = node.type === 'bulletList' || node.type === 'orderedList';
    const alternate: boolean = list && previousList === node.type;
    const write = BLOCKS.get(node.type);
    const block = list
      ? listOf(node, writing, alternate)
      : write
        ? write(node, writing)
        : blocks(node.content, writing).join('\n\n');
    if (!block?.trim()) continue;
    result.push(block);
    previousList = list && !alternate ? node.type : null;
  }
  return result;
}
