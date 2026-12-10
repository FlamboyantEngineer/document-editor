// Reads stored nodes and marks into the editor's: each node by its stored name, with its attributes,
// content and marks. A strict read throws at the first problem; a lenient one drops or keeps what it
// cannot read and lists each problem (DOCE-FORMAT-1.4, 1.5).

import {
  type ContentMatch,
  Mark,
  type Node as ProseMirrorNode,
  type NodeType,
  type Schema,
} from 'prosemirror-model';
import { type Fields, isFields, isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { cloneJson } from '../clone-json.js';
import { compareMarks } from '../schema/mark-order.js';
import {
  schemaAttrName,
  STORED_MARK_TYPES,
  STORED_NODE_TYPES,
  type StoredTypeMapping,
  type StoredTypeSpec,
} from './document-format.js';
import {
  copyAttribute,
  kindProblem,
  lacksRequiredAttrs,
  unreadableMessage,
} from './document-format-attrs.js';
import { formatError, type Located, report } from './document-format-read-context.js';
import { isStoredTyped, readFormatRecords, type StoredTyped } from './format-records.js';
import { misplacedBodyOnly } from './region-content.js';
import { valueProblem } from './stored-attr-rules.js';
import { holderAttrsOf } from './stored-holder-suggestion.js';
import { isStoredNode, storedMathProblem } from './stored-node-shape.js';
import { attributedAttrs, attributedMark, createdMark } from './stored-suggestion-identity.js';
import { settledTable } from './stored-table-widths.js';

const PAGE_TYPES = new Set([
  'page',
  'page_header',
  'page_content',
  'page_footnotes',
  'page_footer',
  'page_section',
  'footnote_entry',
]);
// Stored nodes the schema does not know, kept whole by a lenient read; never stored by name.
const KEPT_TYPES = new Set(['kept_block', 'kept_inline']);
const SCHEMA_NODE_NAMES = new Map(
  Object.entries(STORED_NODE_TYPES).map(([name, mapping]) => [mapping.type, name]),
);
const SCHEMA_MARK_NAMES = new Map(
  Object.entries(STORED_MARK_TYPES).map(([name, mapping]) => [mapping.type, name]),
);

interface ReadTarget {
  type: { name: string; spec: StoredTypeSpec };
  mappings: Readonly<Record<string, StoredTypeMapping>>;
}

// A stored node's or mark's attributes; none, reported, where they are not a record.
function attrsIn({ attrs }: Fields, at: Located): Fields | undefined {
  if (attrs === undefined || isFields(attrs)) return attrs;
  report(at, 'attrs must be an object');
  return undefined;
}

function readAttrs(stored: Fields | undefined, target: ReadTarget, at: Located): Fields {
  if (stored === undefined) return {};
  const { type } = target;
  const mapping = target.mappings[type.name];
  const attrs: Writable<Fields> = {};
  for (const [storedName, given] of Object.entries(stored)) {
    const name = schemaAttrName(mapping, storedName, type.spec);
    const value = name === 'referenceBaseline' && isFields(given) ? JSON.stringify(given) : given;
    const problem = name
      ? (kindProblem(type.spec.attrs?.[name], value) ?? valueProblem(type.name, name, value))
      : null;
    if (!name) report(at, `unknown attribute ${storedName}`);
    // Left out, the attribute takes its default.
    else if (problem) report(at, `attribute ${storedName} cannot be read: ${problem}`);
    else attrs[name] = copyAttribute(value);
  }
  return readFormatRecords(attrs, at.context.schema, {
    readMark: (each) => readMark(each, at),
    readAttrs: (type, stored) => readAttrs(stored, { type, mappings: STORED_NODE_TYPES }, at),
  });
}

type Read = ProseMirrorNode | null;

export const isRead = (node: Read): node is ProseMirrorNode => node !== null;

type ContentLocation = Located & { firstIndex?: number };

// A stored mark; null, reported, for a value that is not a record naming its type.
function readMark(stored: StoredTyped | null, at: Located): Mark | null {
  const { schema } = at.context;
  if (!stored) {
    report(at, 'a mark must have a type');
    return null;
  }
  const type = schema.marks[SCHEMA_MARK_NAMES.get(stored.type) ?? stored.type];
  if (!type) {
    report(at, `unknown mark ${stored.type}`);
    return null;
  }
  const attrs = readAttrs(attrsIn(stored, at), { type, mappings: STORED_MARK_TYPES }, at);
  const mark = createdMark(() => type.create(attrs));
  // A mark without an attribute it needs, such as a link without its address.
  if (!mark) report(at, `a ${stored.type} mark cannot be read`);
  return mark && attributedMark(mark, at);
}

const storedMarkName = (mark: Mark) => STORED_MARK_TYPES[mark.type.name]?.type ?? mark.type.name;

// Whether two marks cannot sit on one node: one mark twice, or types of which one excludes the other.
const excludeEachOther = (one: Mark, other: Mark) =>
  one.eq(other) || one.type.excludes(other.type) || other.type.excludes(one.type);

/**
 * The marks a stored node carries, text or not, in canonical order, without those that cannot be
 * read. A mark that one before it excludes, such as a second mark of a type that excludes itself,
 * is left out and listed: ProseMirror refuses a node that holds both, and the document with it.
 */
function readMarks(stored: Fields, at: Located): Mark[] {
  const paths = new Map<Mark, string>();
  (Array.isArray(stored.marks) ? stored.marks : []).forEach((each, index) => {
    const path = `${at.path}.marks[${String(index)}]`;
    const mark = readMark(isStoredTyped(each) ? each : null, { ...at, path });
    if (mark) paths.set(mark, path);
  });
  const kept: Mark[] = [];
  for (const mark of Mark.setFrom([...paths.keys()].sort(compareMarks))) {
    const first = kept.find((each) => excludeEachOther(each, mark));
    if (!first) kept.push(mark);
    else {
      const names = `a ${storedMarkName(first)} mark excludes this ${storedMarkName(mark)} mark`;
      report({ ...at, path: paths.get(mark) ?? at.path }, names);
    }
  }
  return kept;
}

function readText(stored: Fields, at: Located): ProseMirrorNode | null {
  if (!isString(stored.text) || !stored.text) {
    report(at, 'a text node must have text');
    return null;
  }
  return at.context.schema.text(stored.text, readMarks(stored, at));
}

/** A stored child: a record naming its type, or null for any other value. */
type StoredChild = StoredTyped | null;

/** A record's stored children; none, reported at `at`, where its content is not a list. */
export function childrenIn({ content }: Fields, at: Located): StoredChild[] {
  if (content === undefined) return [];
  if (!Array.isArray(content)) {
    report(at, 'content must be an array');
    return [];
  }
  const children: readonly unknown[] = content;
  return children.map((child) => (isStoredTyped(child) ? child : null));
}

// Each stored child read in place, null where it could not be, so a later problem names its index.
export function readContent(
  children: readonly StoredChild[],
  at: ContentLocation,
  inline: boolean,
): Read[] {
  const { context, path, firstIndex = 0, within } = at;
  return children.map((node, index) =>
    readNode(node, { context, path: `${path}[${String(index + firstIndex)}]`, within }, inline),
  );
}

function nodeType(stored: StoredTyped, schema: Schema) {
  const name = SCHEMA_NODE_NAMES.get(stored.type) ?? stored.type;
  const type = schema.nodes[name];
  const internal = PAGE_TYPES.has(name) || KEPT_TYPES.has(name);
  return !type || internal ? null : type;
}

// The children a type allows, in order: a child it does not allow, or a mark it does not allow on
// a child, is dropped and listed.
export function allowedChildren(
  type: NodeType,
  children: readonly Read[],
  at: ContentLocation,
): ProseMirrorNode[] {
  const allowed: ProseMirrorNode[] = [];
  let match: ContentMatch | null = type.contentMatch;
  children.forEach((child, index) => {
    if (!child) return;
    const path = `${at.path}.content[${String(index + (at.firstIndex ?? 0))}]`;
    const next = match?.matchType(child.type) ?? null;
    if (!next) {
      report({ ...at, path }, `${type.name} does not allow ${child.type.name}`);
      return;
    }
    match = next;
    const marks = child.marks.filter((mark) => type.allowsMarkType(mark.type));
    if (marks.length < child.marks.length) report({ ...at, path }, 'a mark is not allowed here');
    allowed.push(marks.length < child.marks.length ? child.mark(marks) : child);
  });
  return allowed;
}

/**
 * A node of a type, checked; null when it lacks an attribute the type requires. Under `drop`, it
 * is made of the children and marks the type allows, filled where it needs more; under `keep`,
 * null when it does not hold, so it is kept whole.
 */
function createNode(
  type: NodeType,
  attrs: Fields,
  { content, at }: { content: readonly Read[]; at: ContentLocation },
): ProseMirrorNode | null {
  const { policy } = at.context;
  if (lacksRequiredAttrs(type, attrs)) return null;
  const own = attributedAttrs(attrs, at);
  if (policy === 'drop') return type.createAndFill(own, allowedChildren(type, content, at));
  try {
    return type.createChecked(own, content.filter(isRead));
  } catch (error) {
    if (policy === 'keep') return null;
    allowedChildren(type, content, at);
    throw formatError(at.path, error instanceof Error ? error.message : 'invalid content');
  }
}

// A stored node a lenient read cannot read: kept whole under `keep`, else dropped. A node whose own
// shape is no stored node's, such as one whose content is not a list, is dropped under `keep` too,
// so whatever is kept is written back as a stored node (DOCE-FORMAT-1.5).
function unreadable(stored: Fields, at: Located, { inline, message }: Unreadable) {
  const keep = at.context.policy === 'keep' && isStoredNode(stored);
  report(at, message, keep);
  const kept = at.context.schema.nodes[inline ? 'kept_inline' : 'kept_block'];
  return keep && kept ? kept.create({ stored: cloneJson(stored) }) : null;
}

interface Unreadable {
  inline: boolean;
  message: string;
}

function readMath(stored: Fields, type: NodeType, at: Located): ProseMirrorNode | null {
  const { source, ...rest } = isFields(stored.attrs) ? stored.attrs : {};
  const problem = storedMathProblem(stored);
  if (problem) {
    if (at.context.policy === 'keep') return null;
    report(at, problem);
  }
  const attrs = readAttrs(rest, { type, mappings: STORED_NODE_TYPES }, at);
  const text = isString(source) ? source : '';
  const content = text ? [at.context.schema.text(text)] : [];
  return createNode(type, attrs, { content, at });
}

function readFootnote(stored: Fields, type: NodeType, at: Located): ProseMirrorNode | null {
  const read = readAttrs(attrsIn(stored, at), { type, mappings: STORED_NODE_TYPES }, at);
  const attrs = { ...read, footnoteId: at.context.footnoteIds.take(read) };
  // A footnote's text is inline content, so a node it does not know is kept inline, in the text.
  const contentAt = { ...inside(type, at), path: `${at.path}.content` };
  const content = readContent(childrenIn(stored, contentAt), contentAt, true);
  const entry = at.context.schema.nodes.footnote_entry;
  const note = entry ? createNode(entry, { footnoteId: attrs.footnoteId }, { content, at }) : null;
  const marker = createNode(type, attrs, { content: [], at });
  // A marker without its text would be written back as an empty footnote: the footnote is kept
  // whole or dropped instead.
  if (!marker || (entry && !note)) return null;
  if (note) at.context.footnotes.push(note);
  return marker;
}

function readNode(stored: StoredChild, at: Located, inline: boolean): ProseMirrorNode | null {
  if (!stored) {
    report(at, 'a node must have a type');
    return null;
  }
  if (stored.type === 'text') return readText(stored, at);
  const type = nodeType(stored, at.context.schema);
  if (!type) return unreadable(stored, at, { inline, message: `unknown node ${stored.type}` });
  // Left out under every policy: kept whole, it would stand where it means nothing.
  const misplaced = misplacedBodyOnly(type.name, at.within ?? []);
  if (misplaced) report(at, misplaced);
  if (misplaced) return null;
  const node = readKnownNode(stored, type, at);
  if (!node) return unreadable(stored, at, { inline, message: unreadableMessage(stored, type) });
  // A mention, a footnote marker or math carries marks as text does: a suggestion, a comment.
  const marks = readMarks(stored, at);
  return marks.length ? node.mark(marks) : node;
}

// A stored figure's, table's or code block's caption, its first child, read as the caption type given; empty when
// it has none. The rest of its children follow.
type ReadCaption = { caption: ProseMirrorNode | null; rest: StoredChild[]; firstIndex: number };

function readCaption(stored: Fields, { type, at }: { type: NodeType; at: Located }): ReadCaption {
  const children = childrenIn(stored, { ...at, path: `${at.path}.content` });
  const first = children[0];
  const has = first?.type === 'caption';
  const location = { ...at, path: `${at.path}.content[0]` };
  const mappings = STORED_NODE_TYPES;
  const attrs = has ? readAttrs(attrsIn(first, location), { type, mappings }, location) : {};
  const contentAt = { ...at, path: `${location.path}.content` };
  const content = has ? readContent(childrenIn(first, contentAt), contentAt, true) : [];
  const caption = createNode(type, attrs, { content, at: location });
  const marks = has ? readMarks(first, location) : [];
  return {
    caption: caption && marks.length ? caption.mark(marks) : caption,
    rest: has ? children.slice(1) : children,
    firstIndex: has ? 1 : 0,
  };
}

// Each stored captioned object's caption type, and the node holding a table or a code block after
// its caption; a figure holds its caption itself.
const CAPTIONED = new Map<string, { caption: string; holder?: string }>([
  ['figure', { caption: 'figure_caption' }],
  ['table', { holder: 'table_figure', caption: 'table_caption' }],
  ['code_block', { holder: 'code_figure', caption: 'code_caption' }],
]);

// A stored captioned object, read as a figure holding its caption, or as a table or a code block in
// its holder after its caption.
function readCaptioned(stored: Fields, type: NodeType, at: Located): ProseMirrorNode | null {
  const names = CAPTIONED.get(type.name);
  const captionType = names && at.context.schema.nodes[names.caption];
  const holder = names?.holder ? at.context.schema.nodes[names.holder] : null;
  if (!captionType || holder === undefined) return null;
  const within = inside(type, at);
  const { caption, rest, firstIndex } = readCaption(stored, { type: captionType, at: within });
  // A table or a code block suggested whole keeps the suggestion on its holder.
  const storedAttrs = attrsIn(stored, at);
  const { holder: whole, object: own } =
    holder && storedAttrs ? holderAttrsOf(storedAttrs) : { holder: {}, object: storedAttrs };
  const attrs = readAttrs(own, { type, mappings: STORED_NODE_TYPES }, at);
  if (!caption) return null;
  const bodyAt = { ...within, firstIndex };
  const content = readContent(rest, { ...bodyAt, path: `${at.path}.content` }, type.inlineContent);
  if (!holder) {
    // With an inferred caption at the front, the remaining children still name their stored indices.
    return createNode(type, attrs, {
      content: [caption, ...content],
      at: { ...at, firstIndex: firstIndex - 1 },
    });
  }
  const object = settledTable(createNode(type, attrs, { content, at: bodyAt }), at);
  return object && createNode(holder, whole, { content: [caption, object], at });
}

function readKnownNode(stored: Fields, type: NodeType, at: Located): ProseMirrorNode | null {
  if (type.name === 'math_inline' || type.name === 'math_display') {
    return readMath(stored, type, at);
  }
  if (type.name === 'footnote_reference') return readFootnote(stored, type, at);
  if (CAPTIONED.has(type.name)) return readCaptioned(stored, type, at);
  const attrs = readAttrs(attrsIn(stored, at), { type, mappings: STORED_NODE_TYPES }, at);
  const contentAt = { ...inside(type, at), path: `${at.path}.content` };
  const content = readContent(childrenIn(stored, contentAt), contentAt, type.inlineContent);
  return createNode(type, attrs, { content, at });
}

// Where the children of a node of `type` are read: within it.
const inside = (type: NodeType, at: Located): Located => ({
  ...at,
  within: [...(at.within ?? []), type.name],
});
