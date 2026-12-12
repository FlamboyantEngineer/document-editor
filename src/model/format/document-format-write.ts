// Writes the stored document format from the editor's document. The editor's document lays each
// section out on pages; the stored one holds the content alone. A footnote is stored where it is
// cited, with its text, and the editor keeps its text in the page's footnote area.

import type { Fragment, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { type Fields, isFields, isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { cloneJson } from '../clone-json.js';
import { ownDirection, ownLanguage, storedValues } from '../document-values.js';
import { FRAGMENT_RULES, type FragmentRules, joinFragments } from '../pagination/fragments.js';
import { CAPTION_HOLDER_TYPES } from '../schema/caption-content.js';
import {
  DOCUMENT_FORMAT_VERSION,
  type DocumentFile,
  STORED_MARK_TYPES,
  STORED_NODE_TYPES,
  storedAttrName,
  type StoredContent,
  type StoredMark,
  type StoredNode,
  type StoredSection,
  type StoredTypeMapping,
  type StoredTypeSpec,
} from './document-format.js';
import { copyAttribute } from './document-format-attrs.js';
import { convertBlockRecord, writeMarkRecords } from './format-records.js';
import { withHolderSuggestion } from './stored-holder-suggestion.js';
import { isStoredNode } from './stored-node-shape.js';
import type { RegionSettings, TemplatePin } from './template-format.js';

type Attrs = Writable<Fields>;

/** What a stored document is written with. */
export interface DocumentWriteOptions {
  /** The template the document uses, pinned at a revision. */
  template?: TemplatePin | null | undefined;
  /** How split blocks are joined; a host adds rules for its own splittable types. */
  fragmentRules?: FragmentRules | undefined;
}

const MATH_TYPES = new Set(['math_inline', 'math_display']);

// Stored nodes the schema does not know, kept whole by a lenient read (DOCE-FORMAT-1.5).
const KEPT_TYPES = new Set(['kept_block', 'kept_inline']);

function sameValue<V>(left: V, right: V): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

// Stores a reference's baseline under its stored name as the record its JSON holds.
function storeBaseline(stored: Attrs, at: string, value: string): void {
  try {
    const parsed: unknown = JSON.parse(value);
    stored[at] = parsed;
  } catch {
    stored[at] = value;
  }
}

function writeAttrs(
  attrs: Attrs,
  spec: StoredTypeSpec,
  mapping: StoredTypeMapping | undefined,
): Attrs | undefined {
  const stored: Attrs = {};
  const defaults = (spec.attrs ?? {}) as Record<string, { default?: unknown } | undefined>;
  for (const [name, value] of Object.entries(attrs)) {
    const storedName = storedAttrName(mapping, name, spec);
    if (!storedName || sameValue(value, defaults[name]?.default)) continue;
    if (name === 'referenceBaseline' && isString(value)) storeBaseline(stored, storedName, value);
    else stored[storedName] = copyAttribute(value);
  }
  return Object.keys(stored).length ? stored : undefined;
}

function writeMark(mark: Mark): StoredMark {
  const mapping = STORED_MARK_TYPES[mark.type.name];
  const attrs = writeAttrs(mark.attrs, mark.type.spec, mapping);
  if (attrs) writeMarkRecords(attrs, mark.type.schema, writeMark);
  const built: StoredMark = { type: mapping?.type ?? mark.type.name };
  if (attrs) built.attrs = attrs;
  return built;
}

interface WriteContext {
  footnotes: Map<string, ProseMirrorNode>;
}

function writeChildren(node: ProseMirrorNode, context: WriteContext): StoredContent {
  const content: StoredContent = [];
  node.forEach((child) => content.push(writeNode(child, context)));
  return content;
}

// A node's marks, left out when it has none.
const writeMarks = (node: ProseMirrorNode) =>
  node.marks.length ? { marks: node.marks.map(writeMark) } : {};

// A kept node's stored node, as the lenient read kept it.
function keptNode(node: ProseMirrorNode): StoredNode {
  const stored: unknown = node.attrs.stored;
  if (!isStoredNode(stored)) throw new TypeError(`A ${node.type.name} keeps no stored node.`);
  return cloneJson(stored);
}

function writeNode(node: ProseMirrorNode, context: WriteContext): StoredNode {
  if (node.isText) return { type: 'text', text: node.text ?? '', ...writeMarks(node) };
  if (KEPT_TYPES.has(node.type.name)) return keptNode(node);
  if (CAPTION_HOLDER_TYPES.has(node.type.name)) return writeHolder(node, context);
  return { ...writeElement(node, context), ...writeMarks(node) };
}

// A table or a code block and its caption, stored as the object with its caption first.
function writeHolder(node: ProseMirrorNode, context: WriteContext): StoredNode {
  const caption = node.firstChild;
  const object = node.lastChild;
  if (!caption || !object || node.childCount !== 2) return writeElement(node, context);
  const stored = { ...writeElement(object, context), ...writeMarks(object) };
  stored.content = [writeNode(caption, context), ...(stored.content ?? [])];
  // A table or a code block suggested whole keeps the suggestion on the object.
  const attrs = withHolderSuggestion(stored.attrs, node.attrs);
  if (attrs) stored.attrs = attrs;
  return stored;
}

function writeElement(node: ProseMirrorNode, context: WriteContext): StoredNode {
  const name = node.type.name;
  const mapping = STORED_NODE_TYPES[name];
  const attrs = writeAttrs(node.attrs, node.type.spec, mapping);
  if (attrs && isFields(attrs.suggestionFormat)) {
    attrs.suggestionFormat = convertBlockRecord(attrs.suggestionFormat, (shape) => {
      const type = node.type.schema.nodes[shape.type];
      const stored = STORED_NODE_TYPES[shape.type];
      if (!type) return null;
      const written = writeAttrs(shape.attrs ?? {}, type.spec, stored);
      return { type: stored?.type ?? shape.type, attrs: written };
    });
  }
  const stored: StoredNode = { type: mapping?.type ?? name };
  if (attrs) stored.attrs = attrs;
  if (MATH_TYPES.has(name)) {
    stored.attrs = { ...stored.attrs, source: node.textContent };
    return stored;
  }
  if (name === 'footnote_reference') {
    const id = String(node.attrs.footnoteId);
    const entry = context.footnotes.get(id);
    if (entry?.childCount) {
      // An entry parsed from markup can cite itself through another entry.
      context.footnotes.delete(id);
      try {
        stored.content = writeChildren(entry, context);
      } finally {
        context.footnotes.set(id, entry);
      }
    }
    return stored;
  }
  if (name === 'template_variable' || node.isLeaf) return stored;
  const content = writeChildren(node, context);
  if (content.length) stored.content = content;
  return stored;
}

/** The stored form of a block fragment, with the footnote entries provided by its section. */
export function writeStoredContent(
  content: Fragment,
  entries: readonly ProseMirrorNode[] = [],
): StoredContent {
  const context: WriteContext = {
    footnotes: new Map(entries.map((entry) => [String(entry.attrs.footnoteId), entry])),
  };
  const stored: StoredContent = [];
  content.forEach((node) => stored.push(writeNode(node, context)));
  return stored;
}

function sectionContent(section: ProseMirrorNode, footnotes: Map<string, ProseMirrorNode>) {
  const blocks: ProseMirrorNode[] = [];
  section.descendants((node) => {
    if (node.type.name === 'page_content') node.forEach((block) => blocks.push(block));
    if (node.type.name === 'footnote_entry') {
      const id = String(node.attrs.footnoteId);
      if (!footnotes.has(id)) footnotes.set(id, node);
    }
    return node.type.name === 'page' || node.type.name === 'page_footnotes';
  });
  return blocks;
}

// Whether a section's content is only the paragraph an empty section is read with (`readSection`),
// as yet unwritten and without attributes, so an empty section stays empty when written again.
const isPlaceholder = (content: StoredContent) =>
  content.length === 1 &&
  content[0]?.type === 'paragraph' &&
  !content[0].content?.length &&
  !Object.keys(content[0].attrs ?? {}).length;

// A section's stored settings, each left out at its default; content outside any section has none.
function writeSection(section: ProseMirrorNode | null, content: StoredContent): StoredSection {
  const { dataId, sectionName, editable, pageHeader, pageFooter } = section?.attrs ?? {};
  const settings: Omit<StoredSection, 'content'> = {};
  if (isString(dataId) && dataId) settings.id = dataId;
  settings.name = isString(sectionName) && sectionName ? sectionName : null;
  if (editable === false) settings.editable = false;
  if (isRecord(pageHeader)) settings.header = cloneJson(pageHeader);
  if (isRecord(pageFooter)) settings.footer = cloneJson(pageFooter);
  return { ...settings, content };
}

const isRecord = (value: unknown): value is RegionSettings =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// What the document keeps beside its content (DOCE-FORMAT-1.7), each left out when unset.
function documentAttrs(
  doc: ProseMirrorNode,
): Pick<DocumentFile, 'language' | 'direction' | 'values'> {
  const language = ownLanguage(doc);
  const direction = ownDirection(doc);
  const values = storedValues(doc);
  const pick: Pick<DocumentFile, 'language' | 'direction' | 'values'> = {};
  if (language) pick.language = language;
  if (direction) pick.direction = direction;
  if (Object.keys(values).length) pick.values = { ...values };
  return pick;
}

/**
 * The stored form of an editor document: its sections' content in order, with every block split
 * across pages joined whole, and the content outside any section as unnamed sections.
 */
export function writeDocumentFile(
  doc: ProseMirrorNode,
  { template = null, fragmentRules = FRAGMENT_RULES }: DocumentWriteOptions = {},
): DocumentFile {
  const sections: StoredSection[] = [];
  let loose: ProseMirrorNode[] = [];
  const write = (
    blocks: ProseMirrorNode[],
    section: ProseMirrorNode | null,
    footnotes = new Map<string, ProseMirrorNode>(),
  ) => {
    const context: WriteContext = { footnotes };
    const content = joinFragments(blocks, fragmentRules).map((block) => writeNode(block, context));
    sections.push(writeSection(section, isPlaceholder(content) ? [] : content));
  };
  doc.forEach((child) => {
    if (child.type.name !== 'page_section') {
      loose.push(child);
      return;
    }
    if (loose.length) write(loose, null);
    loose = [];
    const footnotes = new Map<string, ProseMirrorNode>();
    const blocks = sectionContent(child, footnotes);
    write(blocks, child, footnotes);
  });
  if (loose.length) write(loose, null);
  return {
    formatVersion: DOCUMENT_FORMAT_VERSION,
    template: template ? { ...template } : null,
    ...documentAttrs(doc),
    sections,
  };
}
