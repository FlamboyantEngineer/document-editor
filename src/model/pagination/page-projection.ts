// Builds the paged document from the whole document and each section's page layout: every page gets
// its section's header and footer numbered through the document, its blocks, and the entries of the
// footnotes its blocks are first to cite, or of all they cite when footnotes are numbered on each
// page; a section's first page also holds, after those, the entries with text that no marker of the
// section cites, which two changes at once can leave (DOCE-PAGINATION-7.29). The footnote numbers
// are not content: the view of the pages draws them.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** The blocks on each of a section's pages, in order, as the page layout placed them. */
export type SectionPages = readonly (readonly ProseMirrorNode[])[];

/** How the paged document numbers what follows its pages. */
export interface ProjectionOptions {
  /**
   * Whether footnotes are numbered through the document, by default, each entry on the first page
   * citing it, or on each page, each page holding the entries of all it cites.
   */
  footnoteNumbering?: 'document' | 'page' | undefined;
  /**
   * The suggestion mark the pages' markup hides: a footnote cited only under it has no entry on the
   * page, as the layout leaves it no room (DOCE-PAGINATION-11.12).
   */
  hidden?: string | null | undefined;
}

interface SectionParts {
  readonly page: ProseMirrorNode;
  readonly regions: ReadonlyMap<string, ProseMirrorNode>;
  readonly blocks: ProseMirrorNode[];
  readonly entries: ReadonlyMap<string, ProseMirrorNode>;
  /** The entries with text no marker of the section cites, by id, in the area's order. */
  readonly stranded: readonly string[];
}

function footnoteId(node: ProseMirrorNode): string | null {
  const id = node.attrs.footnoteId as unknown;
  return typeof id === 'string' && id ? id : null;
}

// A section's first page and its regions, its blocks on every page, and its footnote entries by id.
function sectionParts(section: ProseMirrorNode): SectionParts | null {
  const page = section.firstChild;
  if (page?.type.name !== 'page') return null;
  const regions = new Map(page.children.map((region) => [region.type.name, region]));
  const blocks: ProseMirrorNode[] = [];
  const entries = new Map<string, ProseMirrorNode>();
  section.forEach((each) => {
    each.forEach((region) => {
      if (region.type.name === 'page_content') blocks.push(...region.children);
      if (region.type.name !== 'page_footnotes') return;
      region.forEach((entry) => {
        const id = footnoteId(entry);
        if (id && !entries.has(id)) entries.set(id, entry);
      });
    });
  });
  return { page, regions, blocks, entries, stranded: strandedFootnotes(blocks, entries.values()) };
}

const citations = new WeakMap<ProseMirrorNode, readonly string[]>();

// The footnotes a block cites, under any mark; remembered by block, which most changes keep.
function citedIn(block: ProseMirrorNode): readonly string[] {
  const known = citations.get(block);
  if (known) return known;
  const ids: string[] = [];
  block.descendants((node) => {
    const id = node.type.name === 'footnote_reference' ? footnoteId(node) : null;
    if (id) ids.push(id);
  });
  citations.set(block, ids);
  return ids;
}

/**
 * The footnote entries with text that none of a section's blocks cites, by id, in order: what two
 * writers' changes at once can leave when one takes a marker another just added. The pages draw
 * them, without a number, after the entries of the section's first page (DOCE-PAGINATION-7.29).
 */
export function strandedFootnotes(
  blocks: Iterable<ProseMirrorNode>,
  entries: Iterable<ProseMirrorNode>,
): string[] {
  const candidates: string[] = [];
  for (const entry of entries) {
    const id = footnoteId(entry);
    if (id && entry.content.size && !candidates.includes(id)) candidates.push(id);
  }
  if (!candidates.length) return [];
  const cited = new Set<string>();
  for (const block of blocks) for (const id of citedIn(block)) cited.add(id);
  return candidates.filter((id) => !cited.has(id));
}

// The footnotes blocks cite where the markup shows it: not under the suggestion mark it hides.
function citedFootnotes(blocks: readonly ProseMirrorNode[], hidden: string | null): string[] {
  const ids = new Set<string>();
  for (const block of blocks) {
    block.descendants((node) => {
      const id = node.type.name === 'footnote_reference' ? footnoteId(node) : null;
      if (id && !node.marks.some((mark) => mark.type.name === hidden)) ids.add(id);
    });
  }
  return [...ids];
}

function withAttrs(node: ProseMirrorNode, attrs: Record<string, unknown>): ProseMirrorNode {
  const changed = Object.entries(attrs).some(([name, value]) => node.attrs[name] !== value);
  return changed ? node.type.create({ ...node.attrs, ...attrs }, node.content, node.marks) : node;
}

// Where the pages are: the page count so far and the footnotes whose entries are placed.
interface Placing {
  readonly perPage: boolean;
  readonly hidden: string | null;
  readonly placed: Set<string>;
  page: number;
  readonly totalPages: number;
}

function footnoteEntries(parts: SectionParts, ids: readonly string[]) {
  const type = parts.page.type.schema.nodes.footnote_entry;
  return ids.flatMap((id) => {
    const entry = parts.entries.get(id) ?? type?.create({ footnoteId: id });
    return entry ? [entry] : [];
  });
}

function projectPage(
  parts: SectionParts,
  blocks: readonly ProseMirrorNode[],
  { placing, first }: { placing: Placing; first: boolean },
) {
  placing.page += 1;
  if (placing.perPage) placing.placed.clear();
  // A footnote's entry goes on the first page that cites it, or on each page numbered on its own.
  const cited = citedFootnotes(blocks, placing.hidden).filter((id) => !placing.placed.has(id));
  for (const id of cited) placing.placed.add(id);
  const ids = first ? [...cited, ...parts.stranded] : cited;
  const pageNumbers = { pageNumber: placing.page, totalPages: placing.totalPages };
  const regions = parts.page.children.map((region) => {
    const name = region.type.name;
    if (name === 'page_header' || name === 'page_footer') return withAttrs(region, pageNumbers);
    const content = name === 'page_content' ? blocks : footnoteEntries(parts, ids);
    return region.type.create(region.attrs, content, region.marks);
  });
  return parts.page.type.create(parts.page.attrs, regions, parts.page.marks);
}

/**
 * The paged document of a whole document, with each section's blocks on the pages `sections` gives
 * it, by section in order. A section without pages keeps its blocks on one page.
 */
export function projectDocument(
  whole: ProseMirrorNode,
  sections: readonly SectionPages[],
  { footnoteNumbering = 'document', hidden = null }: ProjectionOptions = {},
): ProseMirrorNode {
  const parts: (SectionParts | null)[] = [];
  whole.forEach((child) => {
    if (child.type.name === 'page_section') parts.push(sectionParts(child));
  });
  const pagesFor = (index: number) => {
    const pages = sections[index];
    return pages?.length ? pages : [parts[index]?.blocks ?? []];
  };
  const totalPages = parts.reduce((sum, _part, index) => sum + pagesFor(index).length, 0);
  const placing: Placing = {
    perPage: footnoteNumbering === 'page',
    hidden,
    placed: new Set(),
    page: 0,
    totalPages,
  };
  let sectionIndex = 0;
  const content = whole.children.map((child) => {
    if (child.type.name !== 'page_section') return child;
    const index = sectionIndex;
    sectionIndex += 1;
    const section = parts[index];
    if (!section) return child;
    const pages = pagesFor(index).map((blocks, page) =>
      projectPage(section, blocks, { placing, first: page === 0 }),
    );
    return child.type.create(child.attrs, pages, child.marks);
  });
  return whole.type.create(whole.attrs, content, whole.marks);
}
