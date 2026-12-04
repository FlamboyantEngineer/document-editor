// What a reader gives, fitted to the document schema's content rules as its last step, so that the
// editor reads every document a reader gives (DOCE-IMPORT-2.9) whatever shape the file had: a node
// a parent does not allow left out, a mark a parent does not allow taken off, a node missing the
// child its kind starts with given an empty one, and a node with nothing left in it that its kind
// needs left out. Each node left out adds a `content-left-out` warning naming it.

import {
  type ContentMatch,
  Fragment,
  type MarkType,
  type NodeType,
  type Schema,
} from 'prosemirror-model';
import {
  STORED_MARK_TYPES,
  STORED_NODE_TYPES,
  type StoredMark,
  type StoredNode,
  type StoredSection,
} from '../model/format/document-format.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import type { ImportWarnings } from './import-warnings.js';

interface Fitting {
  readonly schema: Schema;
  /** The schema type of each stored node type the schema has. */
  readonly types: ReadonlyMap<string, NodeType>;
  /** The schema type of each stored mark type the schema has. */
  readonly marks: ReadonlyMap<string, MarkType>;
  readonly warnings: ImportWarnings;
}

let defaultFitting: Omit<Fitting, 'warnings'> | null = null;

// The default schema and its stored names, made once.
function schemaFitting(): Omit<Fitting, 'warnings'> {
  if (defaultFitting) return defaultFitting;
  const schema = createDocumentSchema();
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
  defaultFitting = {
    schema,
    types: typed(STORED_NODE_TYPES, (name) => schema.nodes[name]),
    marks: typed(STORED_MARK_TYPES, (name) => schema.marks[name]),
  };
  return defaultFitting;
}

const STORED_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries(STORED_NODE_TYPES).map(([name, mapping]) => [name, mapping.type]),
);

// Stored nodes whose first child is a caption, read into the caption type named, and the rest
// into the node itself; a table and a code block are held with their caption by a holder.
const CAPTION_TYPES: Readonly<Record<string, string>> = {
  figure: 'figure_caption',
  table: 'table_caption',
  codeBlock: 'code_caption',
};

const leftOut = (fitting: Fitting, detail: string) =>
  fitting.warnings.add('content-left-out', detail);
const misplaced = (fitting: Fitting, type: string) => leftOut(fitting, `misplaced ${type}`);

// The types that, made empty, lead from a match to one that takes `type`, nearest first; null when
// none do within a few steps. Only types that can be made empty, without attributes, fill.
function fillTypes(match: ContentMatch, type: NodeType): NodeType[] | null {
  const queue: { match: ContentMatch; path: NodeType[] }[] = [{ match, path: [] }];
  const seen = new Set<ContentMatch>([match]);
  for (let at = 0; at < queue.length; at += 1) {
    const { match: current, path } = queue[at] ?? { match, path: [] };
    if (current.matchType(type)) return path;
    if (path.length >= 2) continue;
    for (let index = 0; index < current.edgeCount; index += 1) {
      const edge = current.edge(index);
      if (edge.type.isText || edge.type.hasRequiredAttrs() || seen.has(edge.next)) continue;
      seen.add(edge.next);
      queue.push({ match: edge.next, path: [...path, edge.type] });
    }
  }
  return null;
}

// An empty node of a type, as stored; null for a type that has no stored name or no empty form.
function storedEmpty(type: NodeType): StoredNode | null {
  const node = type.createAndFill();
  const write = (each: NonNullable<typeof node>): StoredNode | null => {
    const name = STORED_NAMES.get(each.type.name);
    if (!name) return null;
    const content: StoredNode[] = [];
    for (let index = 0; index < each.childCount; index += 1) {
      const child = write(each.child(index));
      if (!child) return null;
      content.push(child);
    }
    const built: StoredNode = { type: name };
    if (content.length) built.content = content;
    return built;
  };
  return node ? write(node) : null;
}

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
const HOLDERS: Readonly<Record<string, string>> = {
  table: 'table_figure',
  codeBlock: 'code_figure',
};

// The schema type a stored node takes the place of in its parent.
const placedType = (node: StoredNode, fitting: Fitting): NodeType | undefined => {
  const holder = HOLDERS[node.type];
  return holder ? fitting.schema.nodes[holder] : fitting.types.get(node.type);
};

// Empty nodes of types, as stored; null when one of them has no stored empty form.
function storedFill(types: readonly NodeType[]): StoredNode[] | null {
  const stored = types.map(storedEmpty);
  return stored.every((each) => each !== null) ? stored : null;
}

interface Placing {
  readonly parent: NodeType;
  readonly out: StoredNode[];
  match: ContentMatch;
}

// A child placed in its parent after the fill it needs there, if any; left out where nothing fits.
function place(child: StoredNode, placing: Placing, fitting: Fitting): void {
  const type = child.type === 'text' ? fitting.schema.nodes.text : placedType(child, fitting);
  const fill = type ? fillTypes(placing.match, type) : null;
  const filled = fill && storedFill(fill);
  if (!type || !fill || !filled) {
    misplaced(fitting, child.type);
    return;
  }
  for (const each of [...fill, type])
    placing.match = placing.match.matchType(each) ?? placing.match;
  placing.out.push(...filled, allowedMarks(child, placing.parent, fitting));
}

// Stored children fitted to a parent type's content; null when they cannot be, as when nothing is
// left of a parent that needs content.
function fitChildren(
  children: readonly StoredNode[],
  parent: NodeType,
  fitting: Fitting,
): StoredNode[] | null {
  const placing: Placing = { parent, out: [], match: parent.contentMatch };
  for (const stored of children) {
    const child = fitNode(stored, fitting);
    if (child) place(child, placing, fitting);
  }
  const { out, match } = placing;
  if (match.validEnd) return out;
  if (!out.length) return null;
  const rest = match.fillBefore(Fragment.empty, true);
  const types: NodeType[] = [];
  rest?.forEach((node) => types.push(node.type));
  const filled = rest && storedFill(types);
  return filled ? [...out, ...filled] : null;
}

// A captioned node: its caption fitted as its caption type's content, the rest as its own.
function fitCaptioned(node: StoredNode, type: NodeType, fitting: Fitting): StoredNode | null {
  const captionType = fitting.schema.nodes[CAPTION_TYPES[node.type] ?? ''];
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
  if (!type) {
    misplaced(fitting, node.type);
    return null;
  }
  if (type.name === 'math_inline' || type.name === 'math_display') return node;
  if (Object.hasOwn(CAPTION_TYPES, node.type)) {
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

/**
 * Blocks as a reader gives them, fitted to the content rules of the default document schema for
 * a section's content or a page region (`page_content`, `page_header`), with a
 * `content-left-out` warning for each node left out.
 */
export function fitStoredBlocks(
  blocks: readonly StoredNode[],
  warnings: ImportWarnings,
  region: 'page_content' | 'page_header' = 'page_content',
): StoredNode[] {
  const fitting = { ...schemaFitting(), warnings };
  const parent = fitting.schema.nodes[region];
  if (!parent) return [...blocks];
  return fitChildren(blocks, parent, fitting) ?? [];
}

/** A stored section's content, header and footer fitted as `fitStoredBlocks` fits blocks. */
export function fitStoredSection(section: StoredSection, warnings: ImportWarnings): StoredSection {
  const region = (stored: NonNullable<StoredSection['header']>) => ({
    ...stored,
    content: fitStoredBlocks(stored.content ?? [], warnings, 'page_header'),
  });
  const built: StoredSection = { ...section };
  if (section.header) built.header = region(section.header);
  if (section.footer) built.footer = region(section.footer);
  built.content = fitStoredBlocks(section.content, warnings);
  return built;
}
