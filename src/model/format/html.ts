// A document as HTML and back, for interchange with other applications: written as the schema
// writes each node, read as the schema reads markup, from an inert document so nothing in the
// markup runs or loads. HTML from a word processor is cleaned of its own markup first.

import {
  DOMParser,
  DOMSerializer,
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
} from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';
import type { StoredContent } from './document-format.js';
import { readStoredParts } from './document-format-convert.js';
import { writeStoredContent } from './document-format-write.js';

/** The markup a document's content writes, as HTML text. */
export function writeHtml(doc: ProseMirrorNode, owner: Document): string {
  const inert = owner.implementation.createHTMLDocument('');
  const container = inert.createElement('div');
  container.append(
    DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content, { document: inert }),
  );
  return container.innerHTML;
}

// The body of HTML text parsed in an inert document, where scripts never run and images never load.
function inertBody(html: string, owner: Document): HTMLElement {
  const Parser = owner.defaultView?.DOMParser;
  if (Parser) return new Parser().parseFromString(html, 'text/html').body;
  const inert = owner.implementation.createHTMLDocument('');
  inert.body.innerHTML = html;
  return inert.body;
}

/** A document read from HTML, as the schema reads markup; word processor markup is cleaned. */
export function readHtml(html: string, schema: Schema, owner: Document): ProseMirrorNode {
  const body = inertBody(isWordHtml(html) ? cleanWordHtml(html, owner) : html, owner);
  return DOMParser.fromSchema(schema).parse(body);
}

function readHtmlFootnotes(
  body: HTMLElement,
  parser: DOMParser,
  schema: Schema,
): ProseMirrorNode[] {
  const type = schema.nodes.page_footnotes;
  if (!type) return [];
  const entries: ProseMirrorNode[] = [];
  const areas = body.querySelectorAll(
    ':scope > div.pm-page-footnotes[data-pm-page-footnotes="true"]',
  );
  for (const area of areas) {
    parser.parse(area, { topNode: type.create() }).forEach((entry) => {
      if (isString(entry.attrs.footnoteId) && entry.attrs.footnoteId) entries.push(entry);
    });
    area.remove();
  }
  return entries;
}

function readHtmlParts(html: string, schema: Schema, owner: Document) {
  const body = inertBody(isWordHtml(html) ? cleanWordHtml(html, owner) : html, owner);
  const container = (schema.nodes.page_content ?? schema.topNodeType).create();
  const parser = DOMParser.fromSchema(schema);
  const footnotes = readHtmlFootnotes(body, parser, schema);
  const blocks = parser.parse(body, { topNode: container }).content;
  return { blocks, footnotes };
}

/**
 * Blocks read from HTML, inline text in paragraphs and word processor markup cleaned. Variables
 * stay live, and `{{key}}` tokens stay text.
 */
export function readHtmlBlocks(html: string, schema: Schema, owner: Document): Fragment {
  return readHtmlParts(html, schema, owner).blocks;
}

/** Stored content read from HTML blocks, such as the markup a host keeps for a template section. */
export function readHtmlContent(html: string, schema: Schema, owner: Document): StoredContent {
  const { blocks, footnotes } = readHtmlParts(html, schema, owner);
  return writeStoredContent(blocks, footnotes);
}

/**
 * Stored content, such as a template region's or section's, as the HTML its blocks write, which
 * `readHtmlContent` reads back.
 */
export function writeHtmlContent(content: StoredContent, schema: Schema, owner: Document): string {
  const inert = owner.implementation.createHTMLDocument('');
  const container = inert.createElement('div');
  const { blocks, footnotes } = readStoredParts(content, schema);
  const serializer = DOMSerializer.fromSchema(schema);
  const options = { document: inert };
  container.append(serializer.serializeFragment(Fragment.from(blocks), options));
  const area = schema.nodes.page_footnotes;
  if (area && footnotes.length)
    container.append(serializer.serializeNode(area.create(null, footnotes), options));
  return container.innerHTML;
}

/** Whether HTML comes from a word processor that writes its own Office markup. */
export function isWordHtml(html: string): boolean {
  if (!/mso|urn:schemas-microsoft-com:office:/i.test(html)) return false;
  const tags = /<!--[\s\S]*?-->|<[a-z][\w:-]*(?=[\s/>])(?:[^<>'"]|"[^"]*"|'[^']*')*>/gi;
  const attributes = /([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g;
  for (const [tag] of html.matchAll(tags)) {
    if (tag.startsWith('<!--')) continue;
    for (const [, name, quoted, single, bare] of tag.matchAll(attributes)) {
      if (isWordAttribute(name ?? '', quoted ?? single ?? bare ?? '')) return true;
    }
  }
  return false;
}

function isWordAttribute(name: string, value: string): boolean {
  const attribute = name.toLowerCase();
  if (attribute === 'class') return /(?:^|\s)mso\S*/i.test(value);
  if (attribute === 'style') return /(?:^|;)\s*mso-[a-z-]+\s*:/i.test(value);
  return /^xmlns(?::[\w-]+)?$/.test(attribute) && /^urn:schemas-microsoft-com:office:/i.test(value);
}

/** The list a Word paragraph is an item of: the list and its instance, its level and its kind. */
interface WordListItem {
  list: string;
  level: number;
  ordered: boolean;
  start: number;
}

function listItemOf(paragraph: Element): WordListItem | null {
  const style = paragraph.getAttribute('style') ?? '';
  const match = /mso-list:\s*(l\d+)\s+level(\d+)(?:\s+(lfo\d+))?/i.exec(style);
  if (!match) return null;
  const marker = paragraph.querySelector('[style*="mso-list:Ignore"], [style*="mso-list: Ignore"]');
  const text = (marker?.textContent ?? '').trim();
  const number = Number.parseInt(text, 10);
  return {
    // A list numbered again from its start is another instance (`lfo`) of the same list.
    list: `${match[1] ?? ''} ${match[3] ?? ''}`,
    level: Number(match[2]) || 1,
    ordered: /^(\d+|[a-z]|[ivxlc]+)[.)]$/i.test(text),
    start: Number.isSafeInteger(number) ? number : 1,
  };
}

type ListLevel = WordListItem & { element: HTMLElement };

// The list an item of a level goes in: the open list of its level when it is the item's own list
// and kind, or a new one, nested in the last item of the list above it, or placed before the
// paragraph that starts it. Without the comparison a numbered list directly after a bulleted one
// would join it, and a second numbered list would go on counting from the first.
function listFor(
  stack: ListLevel[],
  item: WordListItem,
  { paragraph, owner }: { paragraph: Element; owner: Document },
): ListLevel {
  while (stack.length && (stack.at(-1)?.level ?? 0) > item.level) stack.pop();
  const open = stack.at(-1);
  if (open?.level === item.level) {
    if (open.list === item.list && open.ordered === item.ordered) return open;
    stack.pop();
  }
  const element = owner.createElement(item.ordered ? 'ol' : 'ul');
  if (item.ordered && item.start !== 1) {
    element.setAttribute('start', String(item.start));
  }
  const parentItem = stack.at(-1)?.element.lastElementChild;
  if (parentItem) parentItem.append(element);
  else paragraph.before(element);
  const list = { ...item, element };
  stack.push(list);
  return list;
}

// Turns runs of Word list paragraphs into nested lists, each item its paragraph's content.
function rebuildLists(body: HTMLElement, owner: Document) {
  let stack: ListLevel[] = [];
  let next: Element | null = null;
  for (const paragraph of body.querySelectorAll('p')) {
    const item = listItemOf(paragraph);
    if (!item || paragraph !== next) stack = [];
    next = paragraph.nextElementSibling;
    if (!item) continue;
    for (const marker of paragraph.querySelectorAll('[style*="mso-list"]')) marker.remove();
    const list = listFor(stack, item, { paragraph, owner });
    const li = owner.createElement('li');
    li.append(paragraph);
    list.element.append(li);
  }
}

// A word processor's tracked changes and comments, which never become suggestions or comments
// (D12): the changes read as accepted, so deleted runs go and inserted runs keep their text, and the
// comments' references, ranges and texts go.
const reviewDropped = [
  'del',
  '.msoDel',
  '.MsoCommentReference',
  'a[href^="#_msocom"]',
  '[style*="mso-element:comment"]',
  '[style*="mso-element: comment"]',
].join(', ');
const reviewUnwrapped = 'ins, .msoIns';

function dropReviewMarkup(body: HTMLElement) {
  for (const element of body.querySelectorAll(reviewDropped)) element.remove();
  for (const element of body.querySelectorAll(reviewUnwrapped)) {
    element.replaceWith(...element.childNodes);
  }
}

/**
 * HTML from a word processor without its own markup: conditional comments, Office elements and
 * styles, class names and the styles they carry are dropped, its tracked changes read as accepted
 * and its comments left out, and its list paragraphs become lists.
 */
export function cleanWordHtml(html: string, owner: Document): string {
  const stripped = html
    .replaceAll(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replaceAll(/<!\[if !supportLists\]>|<!\[endif\]>/gi, '')
    .replaceAll(/<\/?o:p>/gi, '');
  const body = inertBody(stripped, owner);
  for (const element of body.querySelectorAll('style, meta, link, xml, script, title'))
    element.remove();
  dropReviewMarkup(body);
  rebuildLists(body, owner);
  for (const element of body.querySelectorAll('*')) {
    const name = element.tagName.toLowerCase();
    if (name.includes(':')) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    if (/^Mso/.test(element.getAttribute('class') ?? '')) element.removeAttribute('class');
    const style = element.getAttribute('style');
    if (style) {
      const kept = style
        .split(';')
        .filter((rule) => rule.trim() && !/^\s*mso-/i.test(rule))
        .join(';');
      if (kept) element.setAttribute('style', kept);
      else element.removeAttribute('style');
    }
  }
  return body.innerHTML;
}
