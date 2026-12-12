// A document's sections, each in its template section's scope. A plugin sets each section's own
// template values on it as `--doc-*` properties, so its pages take their own size, margins, styles
// and numbering, marks where numbering restarts and which sections the writer cannot edit, and
// keeps every page's header and footer those of its section.
// Commands start a section at the caret and join a section into the one before.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { ReplaceStep } from 'prosemirror-transform';
import { Decoration, DecorationSet } from 'prosemirror-view';
import {
  type DocumentSection,
  findRegionAt,
  findTemplateSection,
  getRegionKind,
  getTemplateProperties,
  hasNumberingRestart,
  isStructureNode,
  listDocumentSections,
  listSectionRegions,
  readStoredContent,
  type RegionKind,
  setPageRegions,
  type TemplateFile,
  type TemplateSection,
} from '../model/index.js';
import type { DomAttributes } from '../model/schema/dom-attributes.js';
import { sectionRegionOverrides } from '../model/templates/section-region-overrides.js';
import { createViewOnlyWidget } from '../utils/view-only-decorations.js';
import { citedEntries } from './footnote-model.js';
import { notePlacement } from './placement.js';
import { editsRegions, getRegionEdits } from './region-editing.js';
import { startingContent } from './template-section-content.js';
import { isInlineTextOnly, isRemoteTransaction } from './transaction-kind.js';

/** How a document's sections are shown. */
export interface DocumentSectionsOptions {
  /** The document's resolved template, whose sections set their own values. */
  template: () => TemplateFile;
  /** Whether a change came from elsewhere, its regions already set there. Defaults to `isRemoteTransaction`. */
  isRemote?: ((tr: Transaction) => boolean) | undefined;
  /**
   * Whether this editor sets the page headers and footers; always by default. In a room, the editor
   * passes whether its writer edits directly: a writer who may only comment or suggest may not
   * change them (DOCE-COLLAB-7.2), and sees them as an editor or the room's seed set them. While not,
   * a change of the writer's own that reaches a page header or footer, as a block format over
   * everything does, leaves them as they were.
   */
  enabled?: (() => boolean) | undefined;
}

/** The sections plugin; a transaction with its meta sets every section's values again. */
export const documentSectionsKey = new PluginKey<DecorationSet>('document-sections');

const CONTENT: ReadonlySet<RegionKind> = new Set(['content']);
const FOOTNOTES: ReadonlySet<RegionKind> = new Set(['footnotes']);
const HEADER_FOOTER: ReadonlySet<RegionKind | null> = new Set(['header', 'footer']);

// The attributes a section's element takes from its template section.
function sectionAttrs(template: TemplateFile, section: TemplateSection): DomAttributes {
  const properties = Object.entries(getTemplateProperties(template, { section }));
  const attrs: DomAttributes = {
    style: properties.map(([name, value]) => `${name}: ${value}`).join('; '),
  };
  if (hasNumberingRestart(section)) attrs['data-numbering'] = 'restart';
  if (section.editable === false) attrs.contenteditable = 'false';
  return attrs;
}

function decorate(doc: ProseMirrorNode, template: TemplateFile): DecorationSet {
  const known = new WeakMap<TemplateSection, DomAttributes>();
  const decorations: Decoration[] = [];
  for (const each of listDocumentSections(doc)) {
    const { node, pos, name } = each;
    const section = sectionRegionOverrides(template, node) ?? findTemplateSection(template, name);
    if (!section) continue;
    const attrs = known.get(section) ?? sectionAttrs(template, section);
    known.set(section, attrs);
    decorations.push(Decoration.node(pos, pos + node.nodeSize, attrs));
    const placeholder = placeholderOf(each, section);
    if (placeholder) decorations.push(placeholder);
  }
  return DecorationSet.create(doc, decorations);
}

// The text of a section's placeholder, drawn in its first block while the section is empty: one
// content region holding one empty text block.
function placeholderOf(section: DocumentSection, template: TemplateSection): Decoration | null {
  const contents = listSectionRegions(section, CONTENT);
  const content = contents.length === 1 ? contents[0] : null;
  const block = content?.node.childCount === 1 ? content.node.firstChild : null;
  if (!content || !template.placeholder?.length || !block?.isTextblock || block.content.size > 0)
    return null;
  const text = readStoredContent(template.placeholder, section.node.type.schema)
    .map((node) => node.textContent)
    .join(' ');
  const at = content.pos + 2;
  const { pos } = section;
  return createViewOnlyWidget(
    at,
    (view) => {
      const hint = view.dom.ownerDocument.createElement('span');
      hint.className = 'de-section-placeholder';
      hint.textContent = text;
      hint.setAttribute('aria-hidden', 'true');
      return hint;
    },
    { side: 1, key: `placeholder-${String(pos)}-${text}` },
  );
}

// A section of the template's that stored a lock when it was made, but that the template now lets
// the writer edit, drops its lock: the template's sections follow the template as it is now.
function followTemplateLocks(tr: Transaction, template: TemplateFile) {
  for (const { node, pos, name } of listDocumentSections(tr.doc)) {
    const section = findTemplateSection(template, name);
    if (section && section.editable !== false && node.attrs.editable === false)
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, editable: true });
  }
}

/**
 * Whether a change only types or deletes text in the pages' content, in blocks that hold text
 * before and after it: it changes no section, no page region and no section placeholder, so the
 * plugin skips its walk over the document.
 */
function isBodyTyping(tr: Transaction): boolean {
  if (!isInlineTextOnly(tr)) return false;
  return tr.steps.every((step, index) => {
    const doc = tr.docs[index];
    if (!doc || !(step instanceof ReplaceStep)) return false;
    const $from = doc.resolve(step.from);
    for (let depth = $from.depth; depth > 0; depth -= 1)
      if (HEADER_FOOTER.has(getRegionKind($from.node(depth)))) return false;
    const before = $from.parent.content.size;
    const after = before - (step.to - step.from) + step.slice.size;
    return before > 0 && after > 0;
  });
}

// The page headers and footers of a document, in order.
function headersAndFooters(doc: ProseMirrorNode) {
  const found: { node: ProseMirrorNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (HEADER_FOOTER.has(getRegionKind(node))) found.push({ node, pos });
    else return isStructureNode(node);
    return false;
  });
  return found;
}

// The writer's own changes put back as they were in each page header and footer they reached, in
// the same step of the history; none after a change from elsewhere, which may set them.
function keepHeadersAndFooters(
  transactions: readonly Transaction[],
  { before, after, isRemote }: { before: EditorState; after: EditorState; isRemote: Remote },
): Transaction | null {
  const changes = transactions.filter((tr) => tr.docChanged);
  if (changes.length === 0 || changes.some(isRemote)) return null;
  const was = headersAndFooters(before.doc);
  const now = headersAndFooters(after.doc);
  if (was.length !== now.length) return null;
  const tr = after.tr;
  for (const [index, { node, pos }] of [...now.entries()].reverse()) {
    const kept = was[index]?.node;
    if (kept && !kept.eq(node)) tr.replaceWith(pos, pos + node.nodeSize, kept);
  }
  return tr.docChanged ? tr : null;
}

type Remote = (tr: Transaction) => boolean;

/**
 * Shows each named section in its template section's scope, in every view it runs in, and keeps
 * each page's header and footer its section's (`setPageRegions`), outside the history, while
 * `enabled`; while not, keeps them as they were through the writer's own changes. After the
 * template changes, a host dispatches a transaction with `documentSectionsKey` meta.
 */
export function createDocumentSections({
  template,
  isRemote = isRemoteTransaction,
  enabled = () => true,
}: DocumentSectionsOptions): Plugin {
  // A change the regions follow: one asking for them, or the writer's own change but typing.
  const asked = (tr: Transaction) =>
    Boolean(tr.getMeta(documentSectionsKey)) ||
    (tr.docChanged && !isRemote(tr) && !isBodyTyping(tr));
  return new Plugin<DecorationSet>({
    key: documentSectionsKey,
    state: {
      init: (_config, state) => decorate(state.doc, template()),
      apply: (tr, value) => {
        if (tr.getMeta(documentSectionsKey)) return decorate(tr.doc, template());
        if (!tr.docChanged) return value;
        return isBodyTyping(tr) ? value.map(tr.mapping, tr.doc) : decorate(tr.doc, template());
      },
    },
    appendTransaction(transactions, before, after) {
      if (!enabled()) return keepHeadersAndFooters(transactions, { before, after, isRemote });
      if (!transactions.some(asked)) return null;
      const tr = setPageRegions(after.tr, template(), {
        editable: editsRegions(after),
        edits: getRegionEdits(after),
      });
      followTemplateLocks(tr, template());
      return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
    },
    props: { decorations: (state) => documentSectionsKey.getState(state) ?? null },
  });
}

// The content region holding a position, with its section and the index of its top-level block
// there.
function contentAt(doc: ProseMirrorNode, pos: number) {
  const $pos = doc.resolve(pos);
  const region = findRegionAt($pos);
  if (region?.kind !== 'content' || $pos.depth <= region.depth) return null;
  return { region, section: region.section, block: $pos.index(region.depth) };
}

// The content of a whole section: its one content region.
export const contentOf = (section: DocumentSection | undefined) =>
  section ? (listSectionRegions(section, CONTENT)[0]?.node.content ?? null) : null;

// The footnote entries of a whole section, from each of its footnote areas.
export const footnotesOf = (section: DocumentSection) =>
  listSectionRegions(section, FOOTNOTES).reduce(
    (entries, area) => entries.append(area.node.content),
    Fragment.empty,
  );

/** Where the content of a section placed at a position starts. */
export function contentStart(section: ProseMirrorNode, pos: number): number {
  let start = pos + 1;
  section.descendants((node, offset) => {
    if (getRegionKind(node) === 'content') start = pos + offset + 2;
    return start === pos + 1 && isStructureNode(node);
  });
  return start;
}

/** What a section built in the shape of another holds. */
interface SectionParts {
  /** Reuse the reader's resolved page regions when projecting an existing shared section. */
  readonly keepRegions?: boolean;
  readonly attrs: object;
  readonly content: Fragment;
  /** The footnote entries its content may cite; it keeps those it cites. None by default. */
  readonly footnotes?: Fragment | undefined;
}

/**
 * A section in the shape of another, holding the content and the footnote entries the content
 * cites, so a footnote's text stays with its marker; its other regions are empty, and pagination
 * fills them. A section of pages gets one page.
 */
export function sectionOf(like: ProseMirrorNode, parts: SectionParts): ProseMirrorNode {
  const { attrs, content } = parts;
  const cited = citedEntries(parts.footnotes ?? Fragment.empty, content);
  const regionOf = (region: ProseMirrorNode) => {
    const kind = getRegionKind(region);
    if (kind === 'content') return region.type.create(region.attrs, content);
    if (kind === 'footnotes') return region.type.create(region.attrs, cited);
    if (parts.keepRegions) return region;
    return region.type.createAndFill() ?? region.type.create();
  };
  const fill = (holder: ProseMirrorNode) => {
    const regions: ProseMirrorNode[] = [];
    holder.forEach((region) => regions.push(regionOf(region)));
    return regions;
  };
  const first = like.firstChild;
  const paged = first !== null && isStructureNode(first) && getRegionKind(first) === null;
  if (!first) return like.type.create(attrs);
  return like.type.create(attrs, paged ? first.type.create(first.attrs, fill(first)) : fill(like));
}

// Whether a template lets a writer add or remove a section of a name; null names a plain section.
function insertable(template: TemplateFile, name: string | null): TemplateSection | null | false {
  if (name === null) return null;
  const section = findTemplateSection(template, name);
  return section && section.insertable !== false ? section : false;
}

/**
 * Starts a section of a template section's name, or a plain section for null, after the block the
 * caret is in: the blocks after it move to the new section, which starts with its template content
 * when they are none, and the caret moves to its start. Refused for a name the template has no
 * insertable section of.
 */
export function insertDocumentSection(template: TemplateFile, name: string | null): Command {
  return (state, dispatch) => {
    const scope = insertable(template, name);
    if (scope === false) return false;
    const { tr } = state;
    const at = contentAt(tr.doc, state.selection.from);
    const content = at?.region.node.content;
    if (!at || !content) return false;
    if (!dispatch) return true;
    const blocks: ProseMirrorNode[] = [];
    content.forEach((block) => blocks.push(block));
    const after = Fragment.from(blocks.slice(at.block + 1));
    const { node, pos } = at.section;
    const footnotes = footnotesOf(at.section);
    const kept = Fragment.from(blocks.slice(0, at.block + 1));
    const before = sectionOf(node, { attrs: node.attrs, content: kept, footnotes });
    const added = sectionOf(node, {
      attrs: { sectionName: name },
      ...(after.size ? { content: after, footnotes } : startingContent(state.doc, scope)),
    });
    tr.replaceWith(pos, pos + node.nodeSize, [before, added]);
    if (after.size) notePlacement(tr, after.firstChild, (id) => ({ kind: 'split', id, name }));
    const start = contentStart(added, pos + before.nodeSize);
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(start))).scrollIntoView());
    return true;
  };
}

/**
 * Joins the section the caret is in into the one before, its blocks after that section's, keeping
 * the earlier section's name. Refused in the first section and in a section the template requires.
 */
export function joinDocumentSectionBackward(template: TemplateFile): Command {
  return (state, dispatch) => {
    const { tr } = state;
    const at = contentAt(tr.doc, state.selection.from)?.section;
    if (!at || at.index === 0) return false;
    if (findTemplateSection(template, at.name)?.required === true) return false;
    const sections = listDocumentSections(tr.doc);
    const previous = sections[at.index - 1];
    const earlier = contentOf(previous);
    const later = contentOf(sections[at.index]);
    if (!previous || previous.pos + previous.node.nodeSize !== at.pos || !earlier || !later)
      return false;
    if (!dispatch) return true;
    const from = previous.pos;
    const joined = sectionOf(previous.node, {
      attrs: previous.node.attrs,
      content: earlier.append(later),
      footnotes: footnotesOf(previous).append(footnotesOf(at)),
    });
    tr.replaceWith(from, at.pos + at.node.nodeSize, joined);
    notePlacement(tr, later.firstChild, (id) => ({ kind: 'join', id }));
    const caret = contentStart(joined, from) + earlier.size;
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(caret))).scrollIntoView());
    return true;
  };
}
