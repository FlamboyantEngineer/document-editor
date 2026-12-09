// The shapes a reader settles in a flow without writing (DOCE-COLLAB-6.10), written by the next
// writer who changes that flow: a marker before content that has none, one in a flow its container
// needs a block in, and the wrappers and type each block reads with where they differ from those it
// names. A writer's change is read from the editor, which holds those blocks as the reader reads
// them, so the flow must hold them so too before the change goes in.

import { ContentType, type Type } from '@y/y';
import { $deleteOp, $modifyOp, $retainOp, create as createDelta } from 'lib0/delta';
import type { NodeType, Schema } from 'prosemirror-model';
import { derivedId } from '../model/element-id.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import type { AnyDelta } from './delta.js';
import {
  type BlockShape,
  flowBlocksOf,
  orphanIdOf,
  readShapes,
  unitAt,
  wrappersOf,
} from './flow.js';
import { IN_KEY, isFlowContainer, MARKER, TYPE_KEY, type Wrapper } from './room-layout.js';

type ChildOp = AnyDelta['children']['start'];

const paragraphMarker = (id: string | null): AnyDelta =>
  createDelta(MARKER)
    .setAttrs(id ? { [TYPE_KEY]: 'paragraph', dataId: id } : { [TYPE_KEY]: 'paragraph' })
    .done();

// The markers a flow lacks, with where each goes, from its end so each place still holds.
function missingMarkers(schema: Schema, type: Type, node: NodeType) {
  const blocks = flowBlocksOf(schema, type);
  const missing: { at: number; marker: AnyDelta }[] = [];
  for (const block of blocks) {
    if (block.type !== null) continue;
    const unit = unitAt(type, block.start);
    missing.push({ at: block.start, marker: paragraphMarker(unit ? orphanIdOf(unit) : null) });
  }
  if (blocks.length === 0 && !node.contentMatch.validEnd) {
    const id: unknown = type.getAttr('dataId');
    const own = isString(id) && id !== '' ? derivedId(`${id}:${MARKER}`) : null;
    missing.push({ at: 0, marker: paragraphMarker(own) });
  }
  return missing.reverse();
}

// The shape a block of a flow names: its wrappers, its type and its element id.
function namedShape(schema: Schema, block: Type): BlockShape {
  const name = String(block.name);
  const typeName = name === MARKER ? String(block.getAttr(TYPE_KEY)) : name;
  const id: unknown = block.getAttr('dataId');
  return {
    wrappers: wrappersOf({ [IN_KEY]: block.getAttr(IN_KEY) }),
    type: requireDefined(schema.nodes[typeName], 'schema.nodes[typeName]'),
    id: isString(id) ? id : '',
  };
}

const sameWrappers = (a: readonly Wrapper[], b: readonly Wrapper[]) =>
  a.length === b.length && JSON.stringify(a) === JSON.stringify(b);

// Writes each block's wrappers and type as the reader reads them where they differ from those the
// block names, as a later group of a wrapper's blocks reads with an id of its own.
function settleShapes(schema: Schema, type: Type): void {
  const blocks = flowBlocksOf(schema, type).filter((block) => block.type !== null);
  const named = blocks.map((block) => namedShape(schema, requireDefined(block.type, 'block.type')));
  // A flow with no wrappers reads as it is named; one with a block of a type the schema lacks is
  // not read at all.
  if (named.every((shape) => shape.wrappers.length === 0)) return;
  if (named.some((shape) => !(shape.type as NodeType | undefined))) return;
  const change = createDelta();
  let at = 0;
  readShapes(schema, named).forEach((read, index) => {
    const shape = requireDefined(named[index], 'named[index]');
    const attrs = createDelta();
    if (sameWrappers(read.wrappers, shape.wrappers)) {
      // The block reads in the wrappers it names.
    } else if (read.wrappers.length > 0) attrs.setAttr(IN_KEY, read.wrappers);
    else attrs.deleteAttr(IN_KEY);
    if (read.type !== shape.type) attrs.setAttr(TYPE_KEY, read.type.name);
    const done = attrs.done();
    if (done.isEmpty()) return;
    const { start } = requireDefined(blocks[index], 'blocks[index]');
    change.retain(start - at).modify(done);
    at = start + 1;
  });
  if (at > 0) type.applyDelta(change.done());
}

function settleFlow(schema: Schema, type: Type, node: NodeType): void {
  for (const { at, marker } of missingMarkers(schema, type, node)) {
    const change = createDelta();
    if (at > 0) change.retain(at);
    change.insert([marker]);
    type.applyDelta(change.done());
  }
  settleShapes(schema, type);
}

// The shared type a modify op at `index` of `type` changes.
function childAt(type: Type, index: number): Type | null {
  const unit = unitAt(type, index);
  const content = unit?.item.content;
  return content instanceof ContentType ? content.type : null;
}

/**
 * Writes the markers the flows `change` reaches lack, in the shared type it goes into, so the
 * change, read from an editor that holds those blocks, lands where it was made.
 */
function settleFlowsOnPath(
  schema: Schema,
  target: { type: Type; node: NodeType },
  change: AnyDelta,
): void {
  const { type, node } = target;
  if (isFlowContainer(node)) settleFlow(schema, type, node);
  let index = 0;
  for (let op: ChildOp | null = change.children.start; op !== null; op = op.next) {
    if ($retainOp.check(op)) index += op.retain;
    else if ($deleteOp.check(op)) index += op.delete;
    else if ($modifyOp.check(op)) {
      const child = childAt(type, index);
      const childNode = child ? schema.nodes[String(child.name)] : undefined;
      if (child && childNode) settleFlowsOnPath(schema, { type: child, node: childNode }, op.value);
      index += 1;
    }
  }
}

/** Applies a document delta after settling the flows it reaches, inside the caller's transaction. */
export function applyDocumentChange(type: Type, schema: Schema, change: AnyDelta): void {
  settleFlowsOnPath(schema, { type, node: schema.topNodeType }, change);
  type.applyDelta(change);
}
