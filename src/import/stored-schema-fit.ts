// What a reader gives, fitted to the document schema's content rules as its last step, so that the
// editor reads every document a reader gives (DOCE-IMPORT-2.9) whatever shape the file had: a node
// a parent does not allow left out, a mark a parent does not allow taken off, a node missing the
// child its kind starts with given an empty one, and a node with nothing left in it that its kind
// needs left out. Each node left out adds a `content-left-out` warning naming it.

import type { MarkType, NodeType, Schema } from 'prosemirror-model';
import {
  STORED_MARK_TYPES,
  STORED_NODE_TYPES,
  type StoredMark,
  type StoredNode,
  type StoredSection,
} from '../model/format/document-format.js';
import { misplacedBodyOnly } from '../model/format/region-content.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import type { ImportWarnings } from './import-warnings.js';

interface SchemaFitting {
  readonly schema: Schema;
  /** The schema type of each stored node type the schema has. */
  readonly types: ReadonlyMap<string, NodeType>;
  /** The schema type of each stored mark type the schema has. */
  readonly marks: ReadonlyMap<string, MarkType>;
}

interface Fitting extends SchemaFitting {
  readonly within: string[];
  readonly pictureWidth: number;
  readonly warnings: ImportWarnings;
}

let defaultFitting: SchemaFitting | null = null;
const typed = <T>(
  mappings: Readonly<Record<string, { type: string }>>,
  of: (name: string) => T | undefined,
) =>
  new Map(
    Object.entries(mappings).flatMap(([name, mapping]) => {
      const type = of(name);
      return type ? [[mapping.type, type] as const] : [];
    }),
  );

// The default schema and its stored names, made once.
function schemaFitting(): SchemaFitting {
  if (defaultFitting) return defaultFitting;
  const schema = createDocumentSchema();
  defaultFitting = {
    schema,
    types: typed(STORED_NODE_TYPES, (name) => schema.nodes[name]),
    marks: typed(STORED_MARK_TYPES, (name) => schema.marks[name]),
  };
  return defaultFitting;
}

// Stored nodes whose first child is a caption, read into the caption type named, and the rest
// into the node itself; a table and a code block are held with their caption by a holder.
const CAPTION_TYPES: ReadonlyMap<string, string> = new Map([
  ['figure', 'figure_caption'],
  ['table', 'table_caption'],
  ['codeBlock', 'code_caption'],
]);

const leftOut = (fitting: Fitting, detail: string) =>
  fitting.warnings.add('content-left-out', detail);
const misplaced = (fitting: Fitting, type: string) => leftOut(fitting, `misplaced ${type}`);

const withoutMarks = (node: StoredNode, marks: StoredMark[]): StoredNode => {
  const { marks: _, ...rest } = node;
  return marks.length ? { ...rest, marks } : rest;
};

// A child's marks that a parent allows.
function allowedMarks(node: StoredNode, parent: NodeType, fitting: Fitting): StoredNode {
  if (!node.marks?.length) return node;
  const marks = node.marks.filter((mark) => {
    const type = fitting.marks.get(mark.type);
    return !type || parent.allowsMarkType(type);
  });
  return marks.length === node.marks.length ? node : withoutMarks(node, marks);
}

// Stored nodes held, with their caption, by a holder in the schema: their parent takes the holder.
const HOLDERS = new Map<string, string>([
  ['table', 'table_figure'],
  ['codeBlock', 'code_figure'],
]);

// The schema type a stored node takes the place of in its parent.
const placedType = (node: StoredNode, fitting: Fitting): NodeType | undefined => {
  const holder = HOLDERS.get(node.type);
  return holder ? fitting.schema.nodes[holder] : fitting.types.get(node.type);
};

// Inherited headers and footers share their source. Each section fits the original picture.
function fitPicture(node: StoredNode, { pictureWidth, warnings }: Fitting): StoredNode {
  if (node.type !== 'image' && node.type !== 'figure') return node;
  const width = Number(node.attrs?.width);
  const height = Number(node.attrs?.height);
  if (!(width > pictureWidth) || !(height > 0)) return node;
  warnings.add('formatting-left-out', 'picture size');
  const scaled = Math.max(1, Math.round((height * pictureWidth) / width));
  return { ...node, attrs: { ...node.attrs, width: pictureWidth, height: scaled } };
}

// Stored children fitted to a parent type's content; null when they cannot be, as when nothing is
// left of a parent that needs content.
function fitChildren(
  children: readonly StoredNode[],
  parent: NodeType,
  fitting: Fitting,
): StoredNode[] | null {
  const out: StoredNode[] = [];
  let match = parent.contentMatch;
  // Footnote text is held by an entry in the schema and by its marker in the stored tree.
  fitting.within.push(parent.name === 'footnote_entry' ? 'footnote_reference' : parent.name);
  for (const stored of children) {
    const child = fitNode(stored, fitting);
    if (!child) continue;
    const type = placedType(child, fitting);
    let next = type && match.matchType(type);
    // Only list items require a leading paragraph before an otherwise valid block.
    if (!next && type && parent.name === 'list_item' && !out.length) {
      const paragraph = fitting.schema.nodes.paragraph;
      next = paragraph && match.matchType(paragraph)?.matchType(type);
      if (next) out.push({ type: 'paragraph' });
    }
    if (!next) {
      misplaced(fitting, child.type);
      continue;
    }
    match = next;
    out.push(fitPicture(allowedMarks(child, parent, fitting), fitting));
  }
  fitting.within.pop();
  return match.validEnd ? out : null;
}

// A captioned node: its caption fitted as its caption type's content, the rest as its own.
function fitCaptioned(node: StoredNode, type: NodeType, fitting: Fitting): StoredNode | null {
  const captionType = fitting.schema.nodes[CAPTION_TYPES.get(node.type) ?? ''];
  const [first, ...rest] = node.content ?? [];
  const hasCaption = first?.type === 'caption';
  const caption =
    hasCaption && captionType
      ? withChildren(first, fitChildren(first.content ?? [], captionType, fitting) ?? [])
      : null;
  const others = hasCaption ? rest : (node.content ?? []);
  // A figure holds its caption alone; a table and a code block hold their rows and text after it.
  if (type.name === 'figure') for (const each of others) misplaced(fitting, each.type);
  const body = type.name === 'figure' ? [] : fitChildren(others, type, fitting);
  if (!body) return null;
  return withChildren(node, [...(caption ? [caption] : []), ...body]);
}

// A stored node with its children, without the content key when it has none.
function withChildren(node: StoredNode, content: StoredNode[]): StoredNode {
  const { content: _, ...rest } = node;
  return content.length ? { ...rest, content } : rest;
}

// A node with content of its own fitted to its type; an empty cell keeps an empty paragraph, so its
// table keeps its shape.
function fitContent(node: StoredNode, type: NodeType, fitting: Fitting): StoredNode | null {
  if (!node.content?.length && type.contentMatch.validEnd) return node;
  const content = fitChildren(node.content ?? [], type, fitting);
  if (content) return withChildren(node, content);
  if (type.name === 'table_cell' || type.name === 'table_header')
    return { ...node, content: [{ type: 'paragraph' }] };
  leftOut(fitting, `empty ${node.type}`);
  return null;
}

function fitNode(node: StoredNode, fitting: Fitting): StoredNode | null {
  if (node.type === 'text') return node.text ? node : null;
  const type = fitting.types.get(node.type);
  if (!type || misplacedBodyOnly(type.name, fitting.within)) {
    misplaced(fitting, node.type);
    return null;
  }
  if (type.name === 'math_inline' || type.name === 'math_display') return node;
  if (CAPTION_TYPES.has(node.type)) {
    const fitted = fitCaptioned(node, type, fitting);
    if (!fitted) leftOut(fitting, `empty ${node.type}`);
    return fitted;
  }
  if (type.name === 'footnote_reference') {
    const entry = fitting.schema.nodes.footnote_entry;
    return withChildren(node, (entry && fitChildren(node.content ?? [], entry, fitting)) ?? []);
  }
  return fitContent(node, type, fitting);
}

/** Fit a section's body and regions to the schema and its pictures to the available text width. */
export function fitStoredSection(
  section: StoredSection,
  warnings: ImportWarnings,
  pictureWidth: number,
): StoredSection {
  const fitting: Fitting = { ...schemaFitting(), warnings, pictureWidth, within: [] };
  const fitStoredBlocks = (blocks: StoredNode[], name: 'page_content' | 'page_header') => {
    const parent = fitting.schema.nodes[name];
    return parent ? (fitChildren(blocks, parent, fitting) ?? []) : blocks;
  };
  const region = (stored: NonNullable<StoredSection['header']>) => ({
    ...stored,
    content: fitStoredBlocks(stored.content ?? [], 'page_header'),
  });
  const built: StoredSection = { ...section };
  if (section.header) built.header = region(section.header);
  if (section.footer) built.footer = region(section.footer);
  built.content = fitStoredBlocks(section.content, 'page_content');
  return built;
}
