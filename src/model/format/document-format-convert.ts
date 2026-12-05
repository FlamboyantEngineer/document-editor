// Reads the stored document format into the editor's document: each section on one page, for the
// editor to lay out, with its footnotes' text in the page's footnote area. A strict read throws at
// the first problem; a lenient one drops or keeps what it cannot read and lists each problem.

import type { Node as ProseMirrorNode, NodeType, Schema } from 'prosemirror-model';
import { isBoolean, isMissing, isString } from '../../utils/value-guards.js';
import { cloneJson } from '../clone-json.js';
import { canonicalLanguage, isDocumentValues, isTextDirection } from '../document-values.js';
import { orderDocumentMarks } from '../schema/mark-order.js';
import {
  DOCUMENT_FORMAT_VERSION,
  type DocumentRead,
  type DocumentReadOptions,
} from './document-format.js';
import {
  allowedChildren,
  childrenIn,
  isRead,
  isRecord,
  readContent,
} from './document-format-nodes.js';
import {
  formatError,
  type Located,
  type ReadContext,
  report,
} from './document-format-read-context.js';
import { createFootnoteIds } from './stored-footnote-ids.js';

export { type DocumentFormatError, isDocumentFormatError } from './document-format-read-context.js';

type Attrs = Record<string, unknown>;

// A pin is absent, or an id with an optional revision.
function checkTemplatePin({ template: pin }: Attrs): void {
  if (pin === null || pin === undefined) return;
  const valid =
    isRecord(pin) &&
    isString(pin.id) &&
    (pin.revision === null || pin.revision === undefined || isString(pin.revision));
  if (!valid) throw formatError('template', 'must be an id with an optional revision');
}

/**
 * The editor nodes of stored content outside a section, such as a template's page header. Footnotes
 * in it are read as markers without entries. Content it cannot read throws a `DocumentFormatError`.
 */
export function readStoredContent(
  content: unknown,
  schema: Schema,
  path = 'content',
): ProseMirrorNode[] {
  return readStoredParts(content, schema, { path }).blocks;
}

/** Stored blocks and their footnote entries, kept together for callers building a section. */
export function readStoredParts(
  content: unknown,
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

// A stored section; null, reported, for a value that is not a record.
function readSection(stored: Attrs | null, at: Located): ProseMirrorNode | null {
  if (!stored) {
    report(at, 'a section must be an object');
    return null;
  }
  const context: ReadContext = { ...at.context, footnotes: [] };
  const contentAt = { context, path: `${at.path}.content` };
  const blocks = readContent(childrenIn(stored, contentAt), contentAt, false);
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
const isRegion = (value: unknown): value is Attrs =>
  isRecord(value) && (isMissing(value.content) || Array.isArray(value.content));

// A section's settings as its node's attributes; under a lenient policy, a setting of the wrong
// kind, or one the format does not know, is left out and listed.
function readSectionAttrs(stored: Attrs, at: Located): Attrs {
  const setting = <T>(key: string, valid: (value: unknown) => value is T): T | null => {
    const value = stored[key];
    if (value === undefined || value === null) return null;
    if (valid(value)) return value;
    report({ ...at, path: `${at.path}.${key}` }, `${key} has the wrong kind of value`);
    return null;
  };
  for (const key of Object.keys(stored))
    if (!SECTION_KEYS.has(key))
      report({ ...at, path: `${at.path}.${key}` }, `unknown setting ${key}`);
  return {
    dataId: setting('id', isString),
    sectionName: setting('name', isString) || null,
    editable: setting('editable', isBoolean) ?? true,
    pageHeader: cloneJson(setting('header', isRegion)),
    pageFooter: cloneJson(setting('footer', isRegion)),
  };
}

// What a stored document keeps beside its content, as its top node's attributes (DOCE-FORMAT-1.7);
// under a lenient policy, a value of the wrong kind is left out and listed.
function readDocumentAttrs(file: Attrs, context: ReadContext): Attrs {
  const setting = <T>(key: string, read: (fields: Attrs) => T | null) => {
    if (isMissing(file[key])) return null;
    const kept = read(file);
    if (kept === null) report({ context, path: key }, `${key} has the wrong kind of value`);
    return kept;
  };
  return {
    language: setting('language', ({ language }) => canonicalLanguage(language)),
    direction: setting('direction', ({ direction }) =>
      isTextDirection(direction) ? direction : null,
    ),
    values: setting('values', ({ values }) =>
      isDocumentValues(values) ? cloneJson(values) : null,
    ),
  };
}

/**
 * The editor document of a stored one, `{ doc, problems }`: each section on one page, for the editor
 * to lay out. A stored document that is not one, or, under the strict policy, holds content it
 * cannot read, throws a `DocumentFormatError` naming where (`isDocumentFormatError`).
 */
export function readDocumentFile(
  file: unknown,
  schema: Schema,
  { unknown = 'throw' }: DocumentReadOptions = {},
): DocumentRead {
  if (!isRecord(file)) throw formatError('document', 'must be an object');
  if (file.formatVersion !== DOCUMENT_FORMAT_VERSION) {
    throw formatError('formatVersion', `must be ${String(DOCUMENT_FORMAT_VERSION)}`);
  }
  checkTemplatePin(file);
  if (!Array.isArray(file.sections)) throw formatError('sections', 'must be an array');
  const context: ReadContext = {
    schema,
    policy: unknown,
    problems: [],
    footnotes: [],
    footnoteIds: createFootnoteIds(file),
  };
  for (const key of Object.keys(file))
    if (!FILE_KEYS.has(key)) report({ context, path: key }, `unknown key ${key}`);
  const sections = file.sections
    .map((section, index) =>
      readSection(isRecord(section) ? section : null, {
        context,
        path: `sections[${String(index)}]`,
      }),
    )
    .filter((section): section is ProseMirrorNode => section !== null);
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
