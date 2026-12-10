// Reads the stored document format into the editor's document: each section on one page, for the
// editor to lay out, with its footnotes' text in the page's footnote area. A strict read throws at
// the first problem; a lenient one drops or keeps what it cannot read and lists each problem.

import type { Node as ProseMirrorNode, NodeType, Schema } from 'prosemirror-model';
import {
  type Fields,
  isBoolean,
  isFields,
  isMissing,
  isString,
  type JsonValue,
} from '../../utils/value-guards.js';
import { cloneJson } from '../clone-json.js';
import { canonicalLanguage, isDocumentValues, isTextDirection } from '../document-values.js';
import { orderDocumentMarks } from '../schema/mark-order.js';
import { isRegionSettings, isTemplatePin } from './document-file-shape.js';
import {
  DOCUMENT_FORMAT_VERSION,
  type DocumentFile,
  type DocumentRead,
  type DocumentReadOptions,
  type StoredNode,
} from './document-format.js';
import { allowedChildren, childrenIn, isRead, readContent } from './document-format-nodes.js';
import {
  formatError,
  type Located,
  type ReadContext,
  report,
} from './document-format-read-context.js';
import { createFootnoteIds } from './stored-footnote-ids.js';

export { type DocumentFormatError, isDocumentFormatError } from './document-format-read-context.js';

type Attrs = Fields;

/**
 * The editor nodes of stored content outside a section, such as a template's page header. Footnotes
 * in it are read as markers without entries. Content it cannot read throws a `DocumentFormatError`.
 */
export function readStoredContent(
  content: readonly StoredNode[],
  schema: Schema,
  path = 'content',
): ProseMirrorNode[] {
  return readStoredParts(content, schema, { path }).blocks;
}

/** Stored blocks and their footnote entries, kept together for callers building a section. */
export function readStoredParts(
  content: readonly StoredNode[],
  schema: Schema,
  {
    path = 'content',
    reservedIds,
  }: { path?: string; reservedIds?: Iterable<string> | undefined } = {},
) {
  const context: ReadContext = {
    schema,
    policy: 'throw',
    problems: [],
    footnotes: [],
    footnoteIds: createFootnoteIds([{ content }], reservedIds),
  };
  const at = { path, context };
  const blocks = readContent(childrenIn({ content }, at), at, false).filter(isRead);
  return { blocks, footnotes: context.footnotes };
}

function schemaNode(schema: Schema, name: string): NodeType {
  const type = schema.nodes[name];
  if (!type) throw formatError('document', `the schema has no ${name}`);
  return type;
}

// A dropped or kept block may have produced entries while its children were read. Only a
// surviving marker can make its entry visible. Nested markers are read before their outer entry.
function citedFootnotes(body: ProseMirrorNode, entries: ProseMirrorNode[]): ProseMirrorNode[] {
  const cited = new Set<unknown>();
  const cite = (node: ProseMirrorNode) => {
    if (node.type.name === 'footnote_reference') cited.add(node.attrs.footnoteId);
  };
  body.descendants(cite);
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry && cited.has(entry.attrs.footnoteId)) entry.descendants(cite);
  }
  return entries.filter((entry) => cited.has(entry.attrs.footnoteId));
}

// A stored section.
function readSection(stored: Fields, at: Located): ProseMirrorNode {
  const context: ReadContext = { ...at.context, footnotes: [] };
  const problemCount = context.problems.length;
  const contentAt = { context, path: `${at.path}.content` };
  const blocks = readContent(childrenIn({ content: stored.content }, contentAt), contentAt, false);
  const { schema } = context;
  const node = (name: string, content?: ProseMirrorNode[]) =>
    schemaNode(schema, name).create(null, content);
  const pageContent = schemaNode(schema, 'page_content');
  const kept = allowedChildren(pageContent, blocks, { context, path: at.path });
  const body = pageContent.create(null, kept.length ? kept : [node('paragraph')]);
  const footnotes =
    context.footnotes.length && context.problems.length !== problemCount
      ? citedFootnotes(body, context.footnotes)
      : context.footnotes;
  const page = node('page', [
    node('page_header'),
    body,
    node('page_footnotes', footnotes),
    node('page_footer'),
  ]);
  return schemaNode(schema, 'page_section').create(readSectionAttrs(stored, at), [page]);
}

// The keys a stored document and a stored section hold.
const FILE_KEYS = new Set([
  'formatVersion',
  'template',
  'language',
  'direction',
  'values',
  'sections',
]);
// The section settings the format knows.
const SECTION_KEYS = new Set(['id', 'name', 'editable', 'header', 'footer', 'content']);

// A stored setting; null, listed, when it is set to the wrong kind of value.
function settingOf<V>(
  stored: Fields,
  key: string,
  { is, at }: { is: (value: unknown) => value is V; at: Located },
): V | null {
  const value = stored[key];
  if (isMissing(value)) return null;
  if (is(value)) return value;
  const path = at.path ? `${at.path}.${key}` : key;
  report({ ...at, path }, `${key} has the wrong kind of value`);
  return null;
}

// A section's settings as its node's attributes; under a lenient policy, a setting the format does
// not know or of the wrong kind is left out and listed.
function readSectionAttrs(stored: Fields, at: Located): Attrs {
  for (const key of Object.keys(stored))
    if (!SECTION_KEYS.has(key))
      report({ ...at, path: `${at.path}.${key}` }, `unknown setting ${key}`);
  const header = settingOf(stored, 'header', { is: isRegionSettings, at });
  const footer = settingOf(stored, 'footer', { is: isRegionSettings, at });
  return {
    dataId: settingOf(stored, 'id', { is: isString, at }),
    sectionName: settingOf(stored, 'name', { is: isString, at }) || null,
    editable: settingOf(stored, 'editable', { is: isBoolean, at }) ?? true,
    pageHeader: header && cloneJson(header),
    pageFooter: footer && cloneJson(footer),
  };
}

// What a stored document keeps beside its content, as its top node's attributes (DOCE-FORMAT-1.7);
// under a lenient policy, a setting of the wrong kind or a language that is no language tag is
// left out and listed.
function readDocumentAttrs(file: Fields, context: ReadContext): Attrs {
  const at = { context, path: '' };
  const tag = settingOf(file, 'language', { is: isString, at });
  const language = canonicalLanguage(tag);
  if (language === null && tag !== null)
    report({ context, path: 'language' }, 'language has the wrong kind of value');
  const values = settingOf(file, 'values', { is: isDocumentValues, at });
  return {
    language,
    direction: settingOf(file, 'direction', { is: isTextDirection, at }),
    values: values && cloneJson(values),
  };
}

/**
 * The editor document of a stored one, `{ doc, problems }`: each section on one page, for the editor
 * to lay out. It reads any parsed value and throws nothing but a `DocumentFormatError` naming where
 * (`isDocumentFormatError`): for a value that is no record of the current version holding a list
 * of sections, and, under the strict policy, for anything it cannot read. A lenient read leaves
 * out or keeps what it cannot read and lists it (DOCE-FORMAT-1.5).
 */
export function readDocumentFile(
  file: DocumentFile | JsonValue,
  schema: Schema,
  { unknown = 'throw' }: DocumentReadOptions = {},
): DocumentRead {
  if (!isFields(file)) throw formatError('document', 'a stored document must be an object');
  const listed: unknown = file.sections;
  if (!Array.isArray(listed)) throw formatError('sections', 'sections must be an array');
  if (file.formatVersion !== DOCUMENT_FORMAT_VERSION)
    throw formatError('formatVersion', 'the stored document must use the current format version');
  const stored: readonly unknown[] = listed;
  const context: ReadContext = {
    schema,
    policy: unknown,
    problems: [],
    footnotes: [],
    footnoteIds: createFootnoteIds(stored.filter(isFields)),
  };
  for (const key of Object.keys(file))
    if (!FILE_KEYS.has(key)) report({ context, path: key }, `unknown key ${key}`);
  settingOf(file, 'template', { is: isTemplatePin, at: { context, path: '' } });
  const sections: ProseMirrorNode[] = [];
  stored.forEach((section, index) => {
    const at = { context, path: `sections[${String(index)}]` };
    if (isFields(section)) sections.push(readSection(section, at));
    else report(at, 'a section must be an object');
  });
  // Overlapping marks of one type read in canonical order, as the editor and a shared room keep them.
  const attrs = readDocumentAttrs(file, context);
  try {
    const doc = orderDocumentMarks(schema.topNodeType.create(attrs, sections));
    doc.check();
    return { doc, problems: context.problems };
  } catch (error) {
    throw formatError('document', error instanceof Error ? error.message : 'invalid content');
  }
}
