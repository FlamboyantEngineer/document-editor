// The shapes a reader settles in a flow without writing (DOCE-COLLAB-6.10), written by the next
// writer who changes that flow: a marker before content that has none, and one in a flow its
// container needs a block in. A writer's change is read from the editor, which holds those blocks
// with their markers, so the flow must hold the markers too before the change goes in.

import type * as Y from '@y/y';
import * as delta from 'lib0/delta';
import type { NodeType, Schema } from 'prosemirror-model';
import type { AnyDelta } from './delta.js';
import { derivedId, flowBlocksOf, orphanIdOf, unitAt } from './flow.js';
import { isFlowContainer, MARKER, TYPE_KEY } from './room-layout.js';

type ChildOp = AnyDelta['children']['start'];

const paragraphMarker = (id: string | null): AnyDelta =>
  delta
    .create(MARKER)
    .setAttrs({ [TYPE_KEY]: 'paragraph', ...(id ? { dataId: id } : {}) })
    .done();

// The markers a flow lacks, with where each goes, from its end so each place still holds.
function missingMarkers(schema: Schema, type: Y.Type, node: NodeType) {
  const blocks = flowBlocksOf(schema, type);
  const missing: { at: number; marker: AnyDelta }[] = [];
  for (const block of blocks) {
    if (block.type !== null) continue;
    const unit = unitAt(type, block.start);
    missing.push({ at: block.start, marker: paragraphMarker(unit ? orphanIdOf(unit) : null) });
  }
  if (blocks.length === 0 && !node.contentMatch.validEnd) {
    const id: unknown = type.getAttr('dataId');
    const own = typeof id === 'string' && id !== '' ? derivedId(`${id}:${MARKER}`) : null;
    missing.push({ at: 0, marker: paragraphMarker(own) });
  }
  return missing.reverse();
}

function settleFlow(schema: Schema, type: Y.Type, node: NodeType): void {
  for (const { at, marker } of missingMarkers(schema, type, node)) {
    const change = delta.create();
    if (at > 0) change.retain(at);
    change.insert([marker]);
    type.applyDelta(change.done() as never);
  }
}

// The shared type a modify op at `index` of `type` changes.
function childAt(type: Y.Type, index: number): Y.Type | null {
  const unit = unitAt(type, index);
  const content = unit?.item.content as { type?: Y.Type } | undefined;
  return content?.type ?? null;
}

/**
 * Writes the markers the flows `change` reaches lack, in the shared type it goes into, so the
 * change, read from an editor that holds those blocks, lands where it was made.
 */
export function settleFlowsOnPath(
  schema: Schema,
  target: { type: Y.Type; node: NodeType },
  change: AnyDelta,
): void {
  const { type, node } = target;
  if (isFlowContainer(node)) settleFlow(schema, type, node);
  let index = 0;
  for (let op: ChildOp | null = change.children.start; op !== null; op = op.next) {
    if (delta.$retainOp.check(op)) index += op.retain;
    else if (delta.$deleteOp.check(op)) index += op.delete;
    else if (delta.$modifyOp.check(op)) {
      const child = childAt(type, index);
      const childNode = child ? schema.nodes[String(child.name)] : undefined;
      if (child && childNode) settleFlowsOnPath(schema, { type: child, node: childNode }, op.value);
      index += 1;
    }
  }
}
