// Page headers and footers as Word's header and footer parts. A region's content is template
// content, whose `{{key}}` tokens are variables, so a page number shows as Word's page field.
// Word carries a section's header on into the next section that names none, so once any section
// has a region, every section names its own part, one part for each distinct content.

import type { StoredNode } from '../document-format.js';
import { writeBlocks } from './blocks.js';
import { unspacedParagraphs } from './direct-properties.js';
import { WORD_NAMESPACES, XML_DECLARATION } from './word-xml.js';
import type { Writing } from './writing.js';

/** A written header or footer part: its content, the links it holds and the pictures it draws. */
interface RegionPart {
  readonly data: string;
  readonly links: readonly string[];
  readonly media: readonly string[];
}

const TOKEN = /\{\{\s*([A-Za-z][\w.-]*)\s*\}\}/g;

// A text node's tokens as variables beside the text around them.
function expandText(node: StoredNode): StoredNode[] {
  const value = node.text ?? '';
  const parts: StoredNode[] = [];
  let last = 0;
  for (const match of value.matchAll(TOKEN)) {
    const at = match.index;
    if (at > last) parts.push({ ...node, text: value.slice(last, at) });
    parts.push({ type: 'variable', attrs: { key: match[1] ?? '' } });
    last = at + match[0].length;
  }
  if (!parts.length) return [node];
  if (last < value.length) parts.push({ ...node, text: value.slice(last) });
  return parts;
}

/** Template content with each `{{key}}` token in its text a variable. */
function expandTokens(content: readonly StoredNode[]): StoredNode[] {
  return content.flatMap((node) => {
    if (node.type === 'text') return expandText(node);
    return node.content ? [{ ...node, content: expandTokens(node.content) }] : [node];
  });
}

// An empty paragraph exactly as tall as the space between a region and the body.
const spacer = (gap: number) =>
  `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${String(gap)}" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>`;

/**
 * A header or footer part with a region's content, which is never counted or numbered: its
 * headings and paragraphs take no number, and its tables, code, figures and equations no label.
 * Its blocks stand with no space around them, as the editor lays them out, and its space to the
 * body follows a header's content and leads a footer's, so the body keeps clear of it.
 */
export function writeRegionPart(
  region: { readonly kind: 'header' | 'footer'; readonly gap: number },
  content: readonly StoredNode[],
  writing: Writing,
): RegionPart {
  const { kind, gap } = region;
  const links: string[] = [];
  const media: string[] = [];
  const style = kind === 'header' ? 'Header' : 'Footer';
  const regionWriting = { ...writing, links, media, structural: false, pageRegion: true };
  const blocks = expandTokens(content).map((node) => {
    const xml = writeBlocks([node], regionWriting);
    return xml.includes('<w:tbl>') ? xml : unspacedParagraphs(xml);
  });
  const space = blocks.length && gap > 0 ? spacer(gap) : '';
  const body =
    (kind === 'header' ? blocks.join('') + space : space + blocks.join('')) ||
    `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr></w:p>`;
  const element = kind === 'header' ? 'w:hdr' : 'w:ftr';
  return {
    data: `${XML_DECLARATION}<${element} ${WORD_NAMESPACES}>${body}</${element}>`,
    links,
    media,
  };
}
