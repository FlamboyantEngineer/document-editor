// Markdown's inline content, as markdown-it tokenizes it, read into stored inline content:
// emphasis, strong, strikethrough, code, links and images, inline math, footnote references, line
// breaks, the HTML tags for underline, superscript, subscript, strikethrough, emphasis, strong and
// code, and `{{key}}` variables. Other HTML tags are left out with a warning, keeping their text.

import type { Token } from 'markdown-it';
import { joinText, textNode, withMark } from '../../import/stored-inline.js';
import { type Fields, isFields, isNumber } from '../../utils/value-guards.js';
import type { ImageSize } from '../schema/image-size.js';
import type { StoredMark, StoredNode } from './document-format.js';
import { deeperThanStored } from './markdown-read-depth.js';
import type { SourceWarnings } from './markdown-read-warnings.js';
import { MAX_IMAGE_PIXELS, MAX_NAME_LENGTH } from './stored-attr-rules.js';

/** What inline reading needs from the whole document. */
export interface InlineContext {
  /** Each footnote definition's tokens, by the footnote plugin's id. */
  readonly notes: ReadonlyMap<number, readonly Token[]>;
  /** Each footnote's stored text once read, by the same id. */
  readonly noteText: Map<number, StoredNode[]>;
  readonly warnings: SourceWarnings;
  /** An image's natural size by its address, or null for one the reader leaves out. */
  readonly imageSize: (src: string) => ImageSize | null;
  /** Whether footnote references are read; not inside a footnote's own text. */
  readonly inNote?: boolean | undefined;
}

const HTML_MARKS: ReadonlyMap<string, StoredMark> = new Map([
  ['u', { type: 'underline' }],
  ['ins', { type: 'underline' }],
  ['sup', { type: 'superscript' }],
  ['sub', { type: 'subscript' }],
  ['s', { type: 'strike' }],
  ['del', { type: 'strike' }],
  ['strike', { type: 'strike' }],
  ['em', { type: 'italic' }],
  ['i', { type: 'italic' }],
  ['strong', { type: 'bold' }],
  ['b', { type: 'bold' }],
  ['code', { type: 'code' }],
]);

const FORMATS = new Map<string, StoredMark>([
  ['em_open', { type: 'italic' }],
  ['strong_open', { type: 'bold' }],
  ['s_open', { type: 'strike' }],
]);

const TAG = /^<(\/?)([a-zA-Z][\w-]*)[^>]*>$/;

interface Tag {
  readonly closing: boolean;
  readonly name: string;
}

const tagOf = (token: Token): Tag | null => {
  const tag = token.type === 'html_inline' ? TAG.exec(token.content) : null;
  return tag ? { closing: tag[1] === '/', name: (tag[2] ?? '').toLowerCase() } : null;
};

// For each opening formatting tag among the tokens, the index of the tag that closes it.
function closingTags(tokens: readonly Token[]): Map<number, number> {
  const open = new Map<string, number[]>();
  const pairs = new Map<number, number>();
  tokens.forEach((token, index) => {
    const tag = tagOf(token);
    if (!tag || !HTML_MARKS.has(tag.name)) return;
    const stack = open.get(tag.name) ?? [];
    open.set(tag.name, stack);
    if (!tag.closing) stack.push(index);
    else {
      const opening = stack.pop();
      if (opening !== undefined) pairs.set(opening, index);
    }
  });
  return pairs;
}

const linkMark = (token: Token): StoredMark => {
  const title = token.attrGet('title');
  const attrs: NonNullable<StoredMark['attrs']> = { href: token.attrGet('href') ?? '' };
  if (title) attrs.title = title;
  return { type: 'link', attrs };
};

// A footnote's text: its paragraphs' content, one space between them, and the text of any other
// block it holds, since a footnote holds no blocks. Read once, where it is first cited, its
// warnings given at the lines it is written on; each citation gets its own copy.
function noteContent(id: number, context: InlineContext): StoredNode[] {
  const known = context.noteText.get(id);
  if (known) return structuredClone(known);
  const inner = { ...context, inNote: true };
  const tokens = context.notes.get(id) ?? [];
  const citedAt = context.warnings.at(tokens[0]?.map?.[0]);
  if (deeperThanStored(tokens)) context.warnings.add('content-left-out', 'nesting');
  const parts = tokens.flatMap((token) => {
    context.warnings.at(token.map?.[0]);
    if (token.type === 'inline') return [readInline(token.children ?? [], inner)];
    if (isStandaloneBreak(token)) return [[{ type: 'lineBreak' }]];
    if (token.type === 'fence' || token.type === 'code_block' || token.type === 'math_block')
      return [[textNode(token.content.trim(), [])]];
    return [];
  });
  context.warnings.at(citedAt);
  const content = joinText(parts.flatMap((part, at) => (at ? [textNode(' ', []), ...part] : part)));
  context.noteText.set(id, content);
  return structuredClone(content);
}

/** What markdown-it's plugins keep on a token, such as a footnote's id and label or a variable's key. */
export function tokenMeta(token: Token): Fields {
  const meta: unknown = token.meta;
  return isFields(meta) ? meta : {};
}

/** A lone break is a block token in CommonMark, but still belongs to the inline content. */
export const isStandaloneBreak = (token: Token): boolean =>
  token.type === 'html_block' && /^<br\s*\/?>$/i.test(token.content.trim());

function footnoteOf(token: Token, marks: readonly StoredMark[], context: InlineContext) {
  const { id, label } = tokenMeta(token);
  if (context.inNote || label === undefined || !isNumber(id)) {
    return [textNode(`[^${String(label ?? '')}]`, marks)];
  }
  const content = noteContent(id, context);
  return [content.length ? { type: 'footnote', content } : { type: 'footnote' }];
}

function htmlOf(token: Token, context: InlineContext): StoredNode[] {
  const tag = tagOf(token);
  if (tag?.name === 'br') return [{ type: 'lineBreak' }];
  context.warnings.add('content-left-out', tag ? `<${tag.name}>` : 'HTML');
  return [];
}

// An image's label as plain text, with escapes and character references already read by markdown-it.
function imageDescription(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === 'image') return imageDescription(token.children ?? []);
      if (token.type === 'softbreak' || token.type === 'hardbreak') return '\n';
      if (token.type === 'variable') return `{{${String(tokenMeta(token).key)}}}`;
      if (token.type === 'math_inline') return token.markup + token.content + token.markup;
      if (token.type === 'footnote_ref') return `[^${String(tokenMeta(token).label)}]`;
      return token.content;
    })
    .join('');
}

// Keep the natural size when possible and scale both sides together to fit the stored format.
function imageOf(token: Token, context: InlineContext): StoredNode[] {
  const src = String(token.attrGet('src') ?? '');
  const size = context.imageSize(src);
  if (!size) {
    const name = src.startsWith('data:') ? 'inline image' : src || 'image';
    context.warnings.add('image-left-out', `${name} (no size)`);
    return [];
  }
  const alt = imageDescription(token.children ?? []);
  const attrs: NonNullable<StoredNode['attrs']> = { src };
  if (alt) attrs.alt = alt;
  const scale = Math.min(1, MAX_IMAGE_PIXELS / Math.max(size.width, size.height));
  if (scale < 1) context.warnings.add('formatting-left-out', 'picture size');
  attrs.width = Math.max(1, Math.round(size.width * scale));
  attrs.height = Math.max(1, Math.round(size.height * scale));
  return [{ type: 'image', attrs }];
}

function leafOf(token: Token, marks: readonly StoredMark[], context: InlineContext): StoredNode[] {
  switch (token.type) {
    case 'text':
      return [textNode(token.content, marks)];
    case 'softbreak':
      return [textNode(' ', marks)];
    case 'hardbreak':
      return [{ type: 'lineBreak' }];
    case 'code_inline':
      return [textNode(token.content, withMark(marks, { type: 'code' }))];
    case 'math_inline':
      return [{ type: 'math', attrs: { source: token.content } }];
    case 'variable': {
      const key = String(tokenMeta(token).key);
      if (key.length <= MAX_NAME_LENGTH) return [{ type: 'variable', attrs: { key } }];
      context.warnings.add('content-left-out', 'variable key too long');
      return [textNode('{{' + key + '}}', marks)];
    }
    case 'image':
      return imageOf(token, context);
    case 'footnote_ref':
      return footnoteOf(token, marks, context);
    case 'html_inline':
      return htmlOf(token, context);
    default:
      return [];
  }
}

/** markdown-it inline tokens as stored inline content, each in `marks` and those it adds. */
export function readInline(
  tokens: readonly Token[],
  context: InlineContext,
  marks: readonly StoredMark[] = [],
): StoredNode[] {
  const pairs = closingTags(tokens);
  const closes = new Set<number>();
  const outer: (readonly StoredMark[])[] = [];
  let current = marks;
  const out: StoredNode[] = [];
  tokens.forEach((token, index) => {
    const format = FORMATS.get(token.type);
    const tagMark = HTML_MARKS.get(tagOf(token)?.name ?? '');
    const closing = pairs.get(index);
    if (format || token.type === 'link_open' || (tagMark && closing !== undefined)) {
      if (closing !== undefined) closes.add(closing);
      outer.push(current);
      current = withMark(current, format ?? tagMark ?? linkMark(token));
    } else if (token.nesting === -1 || closes.has(index)) current = outer.pop() ?? marks;
    else out.push(...leafOf(token, current, context));
  });
  return joinText(out);
}
