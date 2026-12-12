// A paragraph's inline content as Markdown: text in its formats and link, line breaks, math,
// footnote references, abbreviations, mentions, variables and images.

import { joinText } from '../../../import/stored-inline.js';
import { isMissing, isString } from '../../../utils/value-guards.js';
import { storedCaptionOf } from '../../schema/caption-content.js';
import { safeHref } from '../../schema/dom-attributes.js';
import { type StoredMark, storedMathSource, type StoredNode } from '../document-format.js';
import { fixedVariableKey } from '../fixed-values.js';
import { isLeftOut, writtenFormats } from '../left-out.js';
import { getAssetAddress, getVariableValue } from '../writer-values.js';
import { codeSpan, escapeText, linkAddress, linkTitle, mathText } from './escape.js';
import { needsMathHtml, writeMathHtml } from './math-html.js';
import { text, type Writing } from './writing.js';

const MARKS = new Map<string, readonly [string, string]>([
  ['bold', ['**', '**']],
  ['italic', ['*', '*']],
  ['strike', ['~~', '~~']],
  ['underline', ['<u>', '</u>']],
  ['superscript', ['<sup>', '</sup>']],
  ['subscript', ['<sub>', '</sub>']],
]);
const HTML_EMPHASIS = new Map<string, readonly [string, string]>([
  ['bold', ['<strong>', '</strong>']],
  ['italic', ['<em>', '</em>']],
  ['strike', ['<s>', '</s>']],
]);

// The formats a suggested format change changes.
const FORMATS = new Set([...MARKS.keys(), 'code']);

// Code or math as a table's cell holds it: a pipe there ends the cell unless it is escaped.
const inCell = (value: string, writing: Writing) =>
  writing.inTable ? value.replaceAll('|', String.raw`\|`) : value;

// A text's spaces at its edges and the text between them, found without a pattern that tries the
// end of every run of spaces inside the text again, which grows with the square of the run.
function edges(value: string): readonly [string, string, string, string] {
  const start = value.length - value.trimStart().length;
  const core = value.slice(start).trimEnd();
  return ['', value.slice(0, start), core, value.slice(start + core.length)];
}

const writtenMarks = (node: StoredNode, writing: Writing) =>
  writtenFormats(node, writing.suggestions).filter(
    (mark) =>
      FORMATS.has(mark.type) ||
      (mark.type === 'link' && isString(mark.attrs?.href) && safeHref(mark.attrs.href)),
  );

// A text node's Markdown, in its marks and its link.
function markedText(node: StoredNode, writing: Writing, htmlEmphasis = false): string {
  const marks = node.marks ?? [];
  const isCode = marks.some((mark) => mark.type === 'code');
  // The spaces at the edges stay outside the markers: `**Hello **world` is not emphasis. Code
  // keeps its own spaces.
  const [, lead = '', core = '', trail = ''] = isCode
    ? ['', '', text(node.text), '']
    : edges(text(node.text));
  if (!core) return lead;
  let value = isCode ? codeSpan(inCell(core, writing)) : escapeText(core);
  for (const mark of marks) {
    const wrap = (htmlEmphasis ? HTML_EMPHASIS.get(mark.type) : undefined) ?? MARKS.get(mark.type);
    if (wrap) value = `${wrap[0]}${value}${wrap[1]}`;
  }
  return `${lead}${linked(value, marks, writing)}${trail}`;
}

// Text in its link, when it has one whose address a link may hold; otherwise the text alone.
function linked(value: string, marks: readonly StoredMark[], writing: Writing): string {
  const link = marks.find((mark) => mark.type === 'link');
  const stored = link?.attrs?.href;
  const href = safeHref(isString(stored) ? stored : null);
  if (!href) return value;
  const title = text(link?.attrs?.title);
  const destination = linkAddress(href) + (title ? linkTitle(title) : '');
  return `[${value}](${inCell(destination, writing)})`;
}

/** A figure or inline image as Markdown. An inline image with no address keeps its alternative text. */
export function imageOf(node: StoredNode, writing: Writing): string {
  const address = getAssetAddress(node, writing.values);
  const alt = escapeText(text(node.attrs?.alt));
  if (!address) return node.type === 'image' ? alt : '';
  return `![${alt}](${inCell(linkAddress(address), writing)})`;
}

// Inline math between dollar signs; empty math is left out, as two dollar signs alone would read
// back as text.
function mathOf(node: StoredNode, writing: Writing): string {
  const source = storedMathSource(node);
  if (needsMathHtml(source)) return writeMathHtml(source);
  return source ? `$${inCell(mathText(source), writing)}$` : '';
}

// Prefer a host's text, then the stored text for resolved output, else a reusable token.
function variableOf(node: StoredNode, writing: Writing): string {
  const key = text(node.attrs?.key);
  const value = getVariableValue(
    node,
    writing.values,
    fixedVariableKey(node) ? writing.storedValues : undefined,
  );
  const token = `{{${key}}}`;
  if (isMissing(value) && /^[\w.-]+$/.test(key)) return token;
  const escaped = escapeText(value ?? token);
  return writing.storedValues ? escaped.replaceAll(/\r\n?|\n/g, '<br>') : escaped;
}

// An abbreviation as it shows: short, or its expansion with the short form after it.
function abbreviationOf(node: StoredNode): string {
  const { abbreviation, expansion, display } = node.attrs ?? {};
  return display === 'short'
    ? escapeText(text(abbreviation))
    : escapeText(`${text(expansion)} (${text(abbreviation)})`);
}

// An inline node's Markdown.
function inlineOf(node: StoredNode, writing: Writing): string {
  switch (node.type) {
    case 'text':
      return markedText(node, writing);
    case 'lineBreak':
      // A table's row and a heading are one line, so a break there is written as HTML.
      return writing.inTable || writing.inHeading ? '<br>' : '\\\n';
    case 'math':
      return mathOf(node, writing);
    case 'image':
      return imageOf(node, writing);
    case 'footnote': {
      writing.footnotes.push(
        inlines(node.content, { ...writing, inTable: false, inHeading: false }),
      );
      return `[^${String(writing.footnotes.length)}]`;
    }
    case 'abbreviation':
      return abbreviationOf(node);
    case 'mention':
      return `@${escapeText(text(node.attrs?.label))}`;
    case 'variable':
      return variableOf(node, writing);
    case 'embed_inline':
      // An inline embed is written as the text it shows, in the text style around it.
      return markedText(
        { ...node, text: text(node.attrs?.text), marks: writtenMarks(node, writing) },
        writing,
      );
    default:
      return inlines(node.content, writing);
  }
}

const hasEmphasis = (node: StoredNode) =>
  node.type === 'text' && node.marks?.some((mark) => HTML_EMPHASIS.has(mark.type));

const OPEN_BEFORE_PUNCTUATION = /^(?:\*+(?!\*)|~~(?!~))[\p{P}\p{S}]/u;
const CLOSE_AFTER_PUNCTUATION = /(?:\\\*|(?!\*)[\p{P}\p{S}])\*+$|(?:\\~|(?!~)[\p{P}\p{S}])~~$/u;
const STARTS_WITH_WORD = /^[\p{L}\p{M}\p{N}]/u;
const ENDS_WITH_WORD = /[\p{L}\p{M}\p{N}]$/u;
const touchesDelimiter = (before: string, after: string) =>
  (before.endsWith('*') && after.startsWith('*')) ||
  (before.endsWith('~~') && after.startsWith('~~'));

// Pandoc-style math cannot close immediately before a literal digit in the source.
const textAfterMath = (math: string, after: string) =>
  math.endsWith('$') ? after.replace(/^\d/, (digit) => `&#${String(digit.charCodeAt(0))};`) : after;

interface InlineParts {
  readonly parts: string[];
  previous?: StoredNode;
}

function appendInline(node: StoredNode, writing: Writing, out: InlineParts): void {
  let source = inlineOf(node, writing);
  if (!source) return;
  const { parts, previous } = out;
  if (previous) {
    const before = parts.at(-1) ?? '';
    const previousEmphasis = hasEmphasis(previous);
    const emphasis = hasEmphasis(node);
    // Touching delimiters may parse as one delimiter. A delimiter between a word outside and
    // punctuation inside also cannot open or close on that side.
    const touches = previousEmphasis && emphasis && touchesDelimiter(before, source);
    if (
      touches ||
      (previousEmphasis && STARTS_WITH_WORD.test(source) && CLOSE_AFTER_PUNCTUATION.test(before))
    ) {
      parts[parts.length - 1] = markedText(previous, writing, true);
    }
    if (
      touches ||
      (emphasis && ENDS_WITH_WORD.test(before) && OPEN_BEFORE_PUNCTUATION.test(source))
    ) {
      source = markedText(node, writing, true);
    }
    if (previous.type === 'math') source = textAfterMath(before, source);
  }
  parts.push(source);
  out.previous = node;
}

/** Inline content as Markdown. */
export function inlines(content: readonly StoredNode[] | undefined, writing: Writing): string {
  const visible = (content ?? [])
    .filter((node) => !isLeftOut(node, writing.suggestions))
    .map((node) => (node.type === 'text' ? { ...node, marks: writtenMarks(node, writing) } : node));
  const out: InlineParts = { parts: [] };
  for (const node of joinText(visible)) appendInline(node, writing, out);
  const { parts } = out;
  // A hard break at the end of a paragraph or note would read as a literal backslash.
  const last = parts.findLastIndex((part) => part.trim() !== '');
  if (parts[last] === '\\\n') parts[last] = '<br>';
  return parts
    .map((part, index) =>
      part.endsWith('!') && parts[index + 1]?.startsWith('[')
        ? part.slice(0, -1) + String.raw`\!`
        : part,
    )
    .join('');
}

// Stored inline content with every text in italics, as a caption is written.
const italicized = (content: readonly StoredNode[]): StoredNode[] =>
  content.map((node) => {
    if (node.type !== 'text' || node.marks?.some((mark) => mark.type === 'italic')) return node;
    return { ...node, marks: [...(node.marks ?? []), { type: 'italic' }] };
  });

/**
 * An object's caption as one line of Markdown in italics, in its formats, with its footnotes,
 * comments and suggestions as any text's.
 */
export function captionLine(node: StoredNode, writing: Writing): string {
  const content = storedCaptionOf(node)?.content ?? [];
  return inlines(italicized(content), { ...writing, inHeading: true }).trim();
}
