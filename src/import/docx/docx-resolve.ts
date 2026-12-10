// What is resolved once a whole document is read: cross-references and links to bookmarks pointed
// at the blocks their bookmarks mark, pictures fitted to their pages, and how many headings,
// tables, images and footnotes it holds, with its title.

import type { StoredNode, StoredSection } from '../../model/format/document-format.js';
import { isString } from '../../utils/value-guards.js';
import type { ImportWarnings } from '../import-warnings.js';
import { joinText } from '../stored-inline.js';
import { BOOKMARK_TARGET } from './docx-fields.js';
import type { ImportedPage } from './docx-sections.js';

/** How many of each kind of object a read document holds. */
export interface DocxCounts {
  readonly headings: number;
  readonly tables: number;
  readonly images: number;
  readonly footnotes: number;
}

/** What resolving cross-references needs. */
interface References {
  /** Each bookmark's block. */
  readonly bookmarks: ReadonlyMap<string, StoredNode>;
  readonly warnings: ImportWarnings;
  /** Makes the element id a cited block is given. */
  readonly newId: () => string;
}

// The kind of reference a cross-reference to a block is, by the block's type.
const TARGET_KINDS = new Map<string, string>([
  ['heading', 'heading'],
  ['figure', 'figure'],
  ['table', 'table'],
  ['codeBlock', 'codeblock'],
  ['mathBlock', 'equation'],
]);

// Each node of a stored document, footnotes, headers and footers included, in order. An inherited
// header or footer shares its content with the preceding section and is visited once.
function eachNode(sections: readonly StoredSection[], visit: (node: StoredNode) => void): void {
  const walk = (nodes: readonly StoredNode[] | null | undefined) => {
    for (const node of nodes ?? []) {
      visit(node);
      walk(node.content);
    }
  };
  const visitedRegions = new Set<readonly StoredNode[]>();
  const walkRegion = (nodes: readonly StoredNode[] | null | undefined) => {
    if (!nodes || visitedRegions.has(nodes)) return;
    visitedRegions.add(nodes);
    walk(nodes);
  };
  for (const section of sections) {
    walkRegion(section.header?.content);
    walk(section.content);
    walkRegion(section.footer?.content);
  }
}

// Cross-references pointed at the blocks their bookmarks mark, each such block given an element id;
// a cross-reference to anything else keeps its text, with a `field-as-text` warning.
function resolveReferences(
  sections: readonly StoredSection[],
  { bookmarks, warnings, newId }: References,
): void {
  eachNode(sections, (node) => {
    const reference = node.marks?.find(
      (mark) =>
        mark.type === 'reference' && String(mark.attrs?.target ?? '').startsWith(BOOKMARK_TARGET),
    );
    if (!reference) return;
    const block = bookmarks.get(String(reference.attrs?.target).slice(BOOKMARK_TARGET.length));
    const kind = block ? TARGET_KINDS.get(block.type) : undefined;
    if (!block || !kind) {
      node.marks = node.marks?.filter((mark) => mark !== reference);
      if (!node.marks?.length) delete node.marks;
      warnings.add('field-as-text', 'REF');
      return;
    }
    if (!isString(block.attrs?.id)) block.attrs = { ...block.attrs, id: newId() };
    node.marks = node.marks?.map((mark) =>
      mark === reference
        ? {
            type: 'reference',
            attrs: { referenceType: `internal-${kind}`, target: block.attrs?.id },
          }
        : mark,
    );
  });
}

/**
 * Links to a bookmark (`#<name>`) pointed at the element id of the block the bookmark marks, the
 * block given one; a link to a bookmark no block holds keeps its text without the link, with a
 * `content-left-out` warning `bookmark link`, as nothing would answer it.
 */
function resolveBookmarkLinks(
  sections: readonly StoredSection[],
  { bookmarks, warnings, newId }: References,
): void {
  const pointed = (node: StoredNode): StoredNode => {
    const link = node.marks?.find(
      (mark) => mark.type === 'link' && String(mark.attrs?.href ?? '').startsWith('#'),
    );
    if (!link) return node;
    const block = bookmarks.get(String(link.attrs?.href).slice(1));
    if (!block) {
      warnings.add('content-left-out', 'bookmark link');
      const { marks, ...rest } = node;
      const kept = (marks ?? []).filter((mark) => mark !== link);
      return kept.length ? { ...rest, marks: kept } : rest;
    }
    if (!isString(block.attrs?.id)) block.attrs = { ...block.attrs, id: newId() };
    const href = `#${String(block.attrs?.id)}`;
    return {
      ...node,
      marks: node.marks?.map((mark) =>
        mark === link ? { ...mark, attrs: { ...mark.attrs, href } } : mark,
      ),
    };
  };
  eachNode(sections, (node) => {
    if (!node.content?.some((child) => child.type === 'text')) return;
    node.content = joinText(node.content.map(pointed));
  });
}

function retainedBookmarks(
  sections: readonly StoredSection[],
  bookmarks: ReadonlyMap<string, StoredNode>,
): ReadonlyMap<string, StoredNode> {
  if (!bookmarks.size) return bookmarks;
  const targets = new Set(bookmarks.values());
  const retained = new Set<StoredNode>();
  eachNode(sections, (node) => {
    if (targets.has(node)) retained.add(node);
  });
  return new Map([...bookmarks].filter(([, target]) => retained.has(target)));
}

/** Resolve references and links only to bookmarks whose blocks were retained by the reader. */
export function resolveBookmarks(sections: readonly StoredSection[], references: References): void {
  const bookmarks = retainedBookmarks(sections, references.bookmarks);
  const resolved = { ...references, bookmarks };
  resolveReferences(sections, resolved);
  resolveBookmarkLinks(sections, resolved);
}

/** The text width a page leaves a picture, in CSS pixels, when a section sets no page: 6.5 in. */
const DEFAULT_TEXT_WIDTH = 624;
const points = (length: string | null | undefined) => Number.parseFloat(length ?? '') || 0;

// The width between a page's margins in CSS pixels, from its lengths in points.
function textWidth(page: ImportedPage | null): number {
  const width = page
    ? (points(page.width) - points(page.margins?.left) - points(page.margins?.right)) * (96 / 72)
    : 0;
  return width >= 48 ? Math.floor(width) : DEFAULT_TEXT_WIDTH;
}

/**
 * Pictures wider than their section's page leaves them made as wide as it, their proportions
 * kept, each with a `formatting-left-out` warning `picture size`; a section that sets no page
 * takes a 6.5 in text width.
 */
export function fitPictures(
  sections: readonly StoredSection[],
  pages: readonly (ImportedPage | null)[],
  warnings: ImportWarnings,
): void {
  sections.forEach((section, index) => {
    const most = textWidth(pages[index] ?? null);
    eachNode([section], (node) => {
      if (node.type !== 'image' && node.type !== 'figure') return;
      const width = Number(node.attrs?.width);
      const height = Number(node.attrs?.height);
      if (!(width > most) || !(height > 0)) return;
      node.attrs = {
        ...node.attrs,
        width: most,
        height: Math.max(1, Math.round((height * most) / width)),
      };
      warnings.add('formatting-left-out', 'picture size');
    });
  });
}

const textOf = (node: StoredNode): string =>
  node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(textOf).join('');

/** A body's title text and how many headings, tables, images and footnotes it holds. */
interface DocxSummary {
  title: string | null;
  counts: DocxCounts;
}

// How many headings, tables, images and footnotes the body holds, and its title's text.
export function readSummary(sections: readonly StoredSection[]): DocxSummary {
  const counts = { headings: 0, tables: 0, images: 0, footnotes: 0 };
  let title: string | null = null;
  const walk = (nodes: readonly StoredNode[] | undefined) => {
    for (const node of nodes ?? []) {
      if (node.type === 'heading' && node.attrs?.title === true) title ??= textOf(node).trim();
      else if (node.type === 'heading') counts.headings += 1;
      if (node.type === 'table') counts.tables += 1;
      if (node.type === 'image' || node.type === 'figure') counts.images += 1;
      if (node.type === 'footnote') counts.footnotes += 1;
      walk(node.content);
    }
  };
  for (const section of sections) walk(section.content);
  return { title, counts };
}
