// A flow container's blocks as one flowing text (DOCE-COLLAB-6.10): each textblock is a marker
// followed by its inline content, any other block an embedded type of its own, and wrappers (lists,
// quotes) an attribute of every block they hold. A split, a join or a change of type is then a
// marker inserted, deleted or changed, never text deleted and written again.

import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import type { Fragment, Mark, Node, NodeType, Schema } from 'prosemirror-model';
import type { AnyDelta } from './delta.js';
import { placedInWrappers, wrapperKey } from './flow-wrappers.js';
import { IN_KEY, isWrapper, MARKER, TYPE_KEY, type Wrapper } from './room-layout.js';

type Builder = delta.DeltaBuilderAny;
type Format = Record<string, unknown>;
type AttrOp = { key: string; value?: unknown };

/** One unit of a shared type: an item and the unit's offset in it. */
interface SharedUnit {
  readonly item: Y.Item;
  readonly offset: number;
}

/** What writing a flow takes from the room's delta writer. */
export interface FlowWriter {
  /** A block other than a textblock as a delta, with its wrappers as `#in` when it has any. */
  block(node: Node, wrappers: readonly Wrapper[]): AnyDelta;
  /** Appends a textblock's inline content. */
  inline(builder: Builder, content: Fragment): void;
  /** A node's stored attributes; null when all are at their default. */
  attrs(node: Node): Format | null;
}

/** What reading a flow takes from the room's delta reader. */
interface FlowReader {
  readonly schema: Schema;
  /** The flow container's type and element id. */
  readonly container: { readonly type: NodeType; readonly id: string | null };
  /** The node an embedded type at unit `index` of the flow describes. */
  child(value: AnyDelta, index: number): Node;
  /** The marks of a format. */
  marks(format: Format | null | undefined): readonly Mark[];
  /** The unit at `index` of the flow's shared type, when the reader has it. */
  unit(index: number): SharedUnit | null;
}

const markers = new WeakMap<Node, AnyDelta>();

/** A textblock's marker, holding its type, its stored attributes and its wrappers. */
export function markerOf(
  node: Node,
  at: { writer: FlowWriter; wrappers: readonly Wrapper[] },
): AnyDelta {
  const plain = at.wrappers.length === 0;
  const cached = plain ? markers.get(node) : undefined;
  if (cached) return cached;
  const attrs: Format = { [TYPE_KEY]: node.type.name, ...at.writer.attrs(node) };
  if (!plain) attrs[IN_KEY] = at.wrappers;
  const marker = delta.create(MARKER).setAttrs(attrs).done();
  if (plain) markers.set(node, marker);
  return marker;
}

/** Appends a flow container's content as a flow. */
export function appendFlow(
  builder: Builder,
  content: Fragment,
  at: { writer: FlowWriter; wrappers: readonly Wrapper[] },
): void {
  content.forEach((child) => {
    if (isWrapper(child.type)) {
      const wrapper: Wrapper = { type: child.type.name, attrs: at.writer.attrs(child) ?? {} };
      appendFlow(builder, child.content, { ...at, wrappers: [...at.wrappers, wrapper] });
    } else if (child.isTextblock) {
      builder.insert([markerOf(child, at)]);
      at.writer.inline(builder, child.content);
    } else {
      builder.insert([at.writer.block(child, at.wrappers)]);
    }
  });
}

/** An element id made from a text, the same for every reader: eight hex digits of its FNV-1a hash. */
export function derivedId(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The element id of content with no marker before it, made from its first unit's id. */
export const orphanIdOf = ({ item, offset }: SharedUnit): string =>
  derivedId(`${String(item.id.client)}:${String(item.id.clock + offset)}`);

/** The unit at `index` of a shared type's content, counting what is not deleted; null past it. */
export function unitAt(type: Y.Type, index: number): SharedUnit | null {
  let left = index;
  for (let item = type._start; item !== null; item = item.right) {
    if (item.deleted || !item.countable) continue;
    if (left < item.length) return { item, offset: left };
    left -= item.length;
  }
  return null;
}

// A block read from a flow: a node built whole, or a textblock still taking its inline content.
type Piece = { readonly wrappers: readonly Wrapper[] } & (
  | { readonly node: Node }
  | { readonly type: NodeType; readonly attrs: Format; readonly inline: Node[] }
);
type TextPiece = Extract<Piece, { inline: Node[] }>;

function attrsOf(value: AnyDelta): Format {
  const attrs: Format = {};
  for (const op of value.attrs as Iterable<AttrOp>) {
    if (delta.$setAttrOp.check(op)) attrs[op.key] = op.value;
  }
  return attrs;
}

const isWrapperValue = (value: unknown): value is Wrapper =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Wrapper).type === 'string' &&
  typeof (value as Wrapper).attrs === 'object' &&
  (value as Wrapper).attrs !== null;

/** The wrappers a block of a flow sits in, from its `#in` attribute. */
export function wrappersOf(attrs: Format): readonly Wrapper[] {
  const value = attrs[IN_KEY];
  return Array.isArray(value) ? value.filter(isWrapperValue) : [];
}

function markerPiece(schema: Schema, value: AnyDelta): TextPiece {
  const attrs = attrsOf(value);
  const name = String(attrs[TYPE_KEY]);
  const type = schema.nodes[name];
  if (!type?.isTextblock) throw new Error(`The shared document holds a marker of ${name}.`);
  return { type, attrs, inline: [], wrappers: wrappersOf(attrs) };
}

/**
 * Content with no marker before it, at a flow's start or after an embedded block: a paragraph of
 * its own, with no attributes but an id made from its first unit, the same for every reader.
 */
function orphanPiece(reader: FlowReader, index: number): TextPiece {
  const paragraph = reader.schema.nodes['paragraph'] as NodeType;
  const unit = reader.unit(index);
  return {
    type: paragraph,
    attrs: unit ? { dataId: orphanIdOf(unit) } : {},
    inline: [],
    wrappers: [],
  };
}

// Collects a flow's blocks: a marker opens a textblock, inline content goes to the open one (or to
// one of its own when none is open), and an embedded block closes it.
function pieceCollector(reader: FlowReader) {
  const pieces: Piece[] = [];
  let open: TextPiece | null = null;
  const textAt = (index: number): TextPiece => {
    if (open) return open;
    const orphan = orphanPiece(reader, index);
    pieces.push(orphan);
    return (open = orphan);
  };
  return {
    pieces,
    text(index: number, node: Node) {
      textAt(index).inline.push(node);
    },
    embedded(child: AnyDelta, at: { index: number; marks: readonly Mark[] }) {
      if (String(child.name) === MARKER) {
        open = markerPiece(reader.schema, child);
        pieces.push(open);
        return;
      }
      const node = reader.child(child, at.index);
      if (node.isInline) {
        textAt(at.index).inline.push(at.marks.length > 0 ? node.mark(at.marks) : node);
        return;
      }
      open = null;
      pieces.push({ node, wrappers: wrappersOf(attrsOf(child)) });
    },
  };
}

function piecesOf(value: AnyDelta, reader: FlowReader): Piece[] {
  const collector = pieceCollector(reader);
  let index = 0;
  for (let op = value.children.start; op !== null; op = op.next) {
    if (delta.$textOp.check(op)) {
      const marks = reader.marks(op.format as Format | null);
      if (op.insert.length > 0) collector.text(index, reader.schema.text(op.insert, marks));
      index += op.insert.length;
    } else if (delta.$insertOp.check(op)) {
      const marks = reader.marks(op.format as Format | null);
      for (const child of op.insert as AnyDelta[]) {
        collector.embedded(child, { index, marks });
        index += 1;
      }
    } else {
      throw new Error('A finished delta holds only inserts.');
    }
  }
  return collector.pieces;
}

const idOfPiece = (piece: Piece): string => {
  const id: unknown = 'node' in piece ? piece.node.attrs['dataId'] : piece.attrs['dataId'];
  return typeof id === 'string' ? id : '';
};

/** A block of a flow as its wrappers see it: the wrappers it names, its type and its element id. */
export interface BlockShape {
  readonly wrappers: readonly Wrapper[];
  readonly type: NodeType;
  readonly id: string;
}

/**
 * A wrapper's attributes for a group of blocks. Two changes at once can leave one wrapper's blocks
 * in two groups, as when a writer presses Enter inside a list another is making: the later group
 * takes an id made from the wrapper's and its first block's, the same for every reader.
 */
function groupAttrs(wrapper: Wrapper, first: string, seen: Set<string>): Format {
  const id = wrapper.attrs['dataId'];
  if (typeof id !== 'string' || id === '') return wrapper.attrs;
  let own = id;
  while (seen.has(own)) own = derivedId(`${own}:${first}`);
  seen.add(own);
  return own === id ? wrapper.attrs : { ...wrapper.attrs, dataId: own };
}

/**
 * The wrappers and type each block of a flow reads with: placed where its wrappers can hold it
 * (`placedInWrappers`), each group of blocks in a row in one wrapper with the attributes that
 * wrapper reads with. A writer's change names these wrappers, so before it goes in the flow's
 * blocks are written with them (`settleFlowsOnPath`).
 */
export function readShapes(
  schema: Schema,
  blocks: readonly BlockShape[],
): { readonly wrappers: readonly Wrapper[]; readonly type: NodeType }[] {
  const seen = new Set<string>();
  let before: { raw: readonly Wrapper[]; read: readonly Wrapper[] } = { raw: [], read: [] };
  return placedInWrappers(schema, blocks).map((block, index) => {
    const read: Wrapper[] = [];
    let open = false;
    block.wrappers.forEach((wrapper, depth) => {
      const previous = before.raw[depth];
      open ||= !previous || wrapperKey(previous) !== wrapperKey(wrapper);
      const first = (blocks[index] as BlockShape).id;
      const attrs = open ? groupAttrs(wrapper, first, seen) : before.read[depth]?.attrs;
      read.push({ type: wrapper.type, attrs: attrs ?? wrapper.attrs });
    });
    before = { raw: block.wrappers, read };
    return { wrappers: read, type: block.type };
  });
}

// The pieces of a flow, each in the wrappers and of the type it reads with.
function readPieces(schema: Schema, pieces: readonly Piece[]): Piece[] {
  const blocks = pieces.map((piece) => ({
    wrappers: piece.wrappers,
    type: 'node' in piece ? piece.node.type : piece.type,
    id: idOfPiece(piece),
  }));
  return readShapes(schema, blocks).map(({ wrappers, type }, index) => {
    const piece = pieces[index] as Piece;
    return 'node' in piece ? { ...piece, wrappers } : { ...piece, wrappers, type };
  });
}

const nodeOfPiece = (piece: Piece): Node =>
  'node' in piece ? piece.node : piece.type.create(piece.attrs, piece.inline);

// The nodes of pieces at a depth of wrappers: consecutive pieces in the same wrapper at that depth
// make one wrapper, with the attributes they read with.
function build(schema: Schema, pieces: readonly Piece[], depth: number): Node[] {
  const nodes: Node[] = [];
  let index = 0;
  while (index < pieces.length) {
    const piece = pieces[index] as Piece;
    const wrapper = piece.wrappers[depth];
    if (!wrapper) {
      nodes.push(nodeOfPiece(piece));
      index += 1;
      continue;
    }
    const key = wrapperKey(wrapper);
    let end = index + 1;
    while (end < pieces.length) {
      const next = (pieces[end] as Piece).wrappers[depth];
      if (!next || wrapperKey(next) !== key) break;
      end += 1;
    }
    const type = schema.nodes[wrapper.type];
    if (!type || !isWrapper(type))
      throw new Error(`The shared document holds a wrapper of ${wrapper.type}.`);
    nodes.push(type.create(wrapper.attrs, build(schema, pieces.slice(index, end), depth + 1)));
    index = end;
  }
  return nodes;
}

/**
 * The nodes a finished, insert-only flow holds. A flow left with nothing where its container needs
 * a block, as when two writers each delete one of a cell's two paragraphs, reads as one empty
 * paragraph with an id made from the container's.
 */
export function readFlow(value: AnyDelta, reader: FlowReader): Node[] {
  const nodes = build(reader.schema, readPieces(reader.schema, piecesOf(value, reader)), 0);
  const { type, id } = reader.container;
  if (nodes.length > 0 || type.contentMatch.validEnd) return nodes;
  const paragraph = reader.schema.nodes['paragraph'] as NodeType;
  return [paragraph.create(id ? { dataId: derivedId(`${id}:${MARKER}`) } : {})];
}

/** One block of a flow: where it starts, its marker or embedded type, and its length in units. */
interface FlowBlock {
  readonly start: number;
  /** Its marker or embedded type; null for content with no marker before it. */
  readonly type: Y.Type | null;
  readonly length: number;
}

// Whether an item of a flow starts a block of its own: a marker or an embedded block.
function startsBlock(schema: Schema, item: Y.Item): Y.Type | null {
  if (!(item.content instanceof Y.ContentType)) return null;
  const { type } = item.content;
  const name = String(type.name);
  return name === MARKER || schema.nodes[name]?.isInline === false ? type : null;
}

/** The blocks of a flow's shared type, in order, each with its start and length in units. */
export function flowBlocksOf(schema: Schema, type: Y.Type): FlowBlock[] {
  const blocks: { start: number; type: Y.Type | null; length: number }[] = [];
  let index = 0;
  let open: { start: number; type: Y.Type | null; length: number } | null = null;
  for (let item = type._start; item !== null; item = item.right) {
    if (item.deleted || !item.countable) continue;
    const starts = startsBlock(schema, item);
    if (starts) {
      open = { start: index, type: starts, length: 1 };
      blocks.push(open);
      if (String(starts.name) !== MARKER) open = null;
    } else if (open) open.length += item.length;
    else {
      open = { start: index, type: null, length: item.length };
      blocks.push(open);
    }
    index += item.length;
  }
  return blocks;
}
