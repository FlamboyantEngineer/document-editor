// Reads the stored document format into the editor's document: each section on one page, for the
// editor to lay out, with its footnotes' text in the page's footnote area. A strict read throws at
// the first problem; a lenient one drops or keeps what it cannot read and lists each problem.

import type { Node as ProseMirrorNode, NodeType, Schema } from 'prosemirror-model';
import { type Fields, isMissing } from '../../utils/value-guards.js';
import { cloneJson } from '../clone-json.js';
import { canonicalLanguage } from '../document-values.js';
import { orderDocumentMarks } from '../schema/mark-order.js';
import type {
  DocumentFile,
  DocumentRead,
  DocumentReadOptions,
  StoredNode,
  StoredSection,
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
    footnoteIds: createFootnoteIds(content, reservedIds),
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

// A stored section.
function readSection(stored: StoredSection, at: Located): ProseMirrorNode {
  const context: ReadContext = { ...at.context, footnotes: [] };
  const contentAt = { context, path: `${at.path}.content` };
  const blocks = readContent(childrenIn({ content: stored.content }, contentAt), contentAt, false);
  const { schema } = context;
  const node = (name: string, content?: ProseMirrorNode[]) =>
    schemaNode(schema, name).create(null, content);
  const pageContent = schemaNode(schema, 'page_content');
  const kept = allowedChildren(pageContent, blocks, { context, path: at.path });
  const page = node('page', [
    node('page_header'),
    pageContent.create(null, kept.length ? kept : [node('paragraph')]),
    node('page_footnotes', context.footnotes),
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
const SECTION_KEYS = new Set(['id', 'name', 'editable', 'header', 'footer', 'content']);
// A section's settings as its node's attributes; under a lenient policy, a setting the format does
// not know is left out and listed.
function readSectionAttrs(stored: StoredSection, at: Located): Attrs {
  for (const key of Object.keys(stored))
    if (!SECTION_KEYS.has(key))
      report({ ...at, path: `${at.path}.${key}` }, `unknown setting ${key}`);
  return {
    dataId: stored.id ?? null,
    sectionName: stored.name || null,
    editable: stored.editable ?? true,
    pageHeader: cloneJson(stored.header ?? null),
    pageFooter: cloneJson(stored.footer ?? null),
  };
}

// What a stored document keeps beside its content, as its top node's attributes (DOCE-FORMAT-1.7);
// under a lenient policy, a language that is no language tag is left out and listed.
function readDocumentAttrs(file: DocumentFile, context: ReadContext): Attrs {
  const language = isMissing(file.language) ? null : canonicalLanguage(file.language);
  if (language === null && !isMissing(file.language))
    report({ context, path: 'language' }, 'language has the wrong kind of value');
  return {
    language,
    direction: file.direction ?? null,
    values: file.values ? cloneJson(file.values) : null,
  };
}

/**
 * The editor document of a stored one, `{ doc, problems }`: each section on one page, for the editor
 * to lay out. A stored document that is not one, or, under the strict policy, holds content it
 * cannot read, throws a `DocumentFormatError` naming where (`isDocumentFormatError`).
 */
export function readDocumentFile(
  file: DocumentFile,
  schema: Schema,
  { unknown = 'throw' }: DocumentReadOptions = {},
): DocumentRead {
  const context: ReadContext = {
    schema,
    policy: unknown,
    problems: [],
    footnotes: [],
    footnoteIds: createFootnoteIds(file),
  };
  for (const key of Object.keys(file))
    if (!FILE_KEYS.has(key)) report({ context, path: key }, `unknown key ${key}`);
  const sections = file.sections.map((section, index) =>
    readSection(section, { context, path: `sections[${String(index)}]` }),
  );
  // Overlapping marks of one type read in canonical order, as the editor and a shared room keep them.
  const attrs = readDocumentAttrs(file, context);
  const doc = orderDocumentMarks(schema.topNodeType.create(attrs, sections));
  try {
    doc.check();
  } catch (error) {
    throw formatError('document', error instanceof Error ? error.message : 'invalid content');
  }
  return { doc, problems: context.problems };
}
