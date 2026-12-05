// Where a flow's blocks stand in their wrappers as a reader reads them (DOCE-COLLAB-6.10). Each
// block names its wrappers itself, so two changes at once can leave a block where its wrapper cannot
// hold it, as a list item whose paragraph one writer deleted while another nested the next item in
// it, or a table first in a list item. The reader then places the block where it can stand,
// changing only wrappers, which take no place in the shared text, so the flow reads the same for
// every reader, every unit stays where it is, and nothing is written.

import type { NodeType, Schema } from 'prosemirror-model';
import { isString, requireDefined } from '../utils/value-guards.js';
import type { Wrapper } from './room-layout.js';

/** A block of a flow as the wrappers see it: the wrappers it names and its type. */
interface WrappedBlock {
  readonly wrappers: readonly Wrapper[];
  readonly type: NodeType;
}

/** What groups the blocks of one wrapper: its type and element id, or all its attributes without one. */
export function wrapperKey({ type, attrs }: Wrapper): string {
  const id = attrs['dataId'];
  return isString(id) && id !== '' ? `${type}#${id}` : `${type}${JSON.stringify(attrs)}`;
}

// How many wrappers two blocks in a row share, from the outermost.
function sharedDepth(before: readonly Wrapper[], wrappers: readonly Wrapper[]): number {
  let depth = 0;
  while (
    depth < before.length &&
    depth < wrappers.length &&
    wrapperKey(requireDefined(before[depth], 'before[depth]')) ===
      wrapperKey(requireDefined(wrappers[depth], 'wrappers[depth]'))
  )
    depth += 1;
  return depth;
}

// Whether a wrapper can hold a child of a type somewhere: first, or after its default block.
function mayHold(holder: NodeType, child: NodeType): boolean {
  const start = holder.contentMatch;
  if (start.matchType(child)) return true;
  const fallback = start.defaultType;
  if (!fallback) return false;
  return (start.matchType(fallback)?.matchType(child) ?? null) !== null;
}

// The first depth whose wrapper cannot hold what stands in it: first, in a wrapper the block opens,
// or anywhere, in one it continues. -1 when every wrapper holds it.
function misfit(schema: Schema, block: WrappedBlock, opened: number): number {
  const { wrappers, type } = block;
  return wrappers.findIndex((wrapper, depth) => {
    const holder = schema.nodes[wrapper.type];
    const inner = wrappers[depth + 1];
    const child = inner ? schema.nodes[inner.type] : type;
    if (!holder || !child) return false;
    if (depth >= opened) return holder.contentMatch.matchType(child) === null;
    return !inner && !mayHold(holder, child);
  });
}

// A block placed where its wrappers can hold it: a block a wrapper cannot start with leads it from
// the wrapper outside, a textblock of another type leads it as the wrapper's default textblock,
// and any other block leaves the wrappers that cannot hold it.
function placed(schema: Schema, block: WrappedBlock, before: readonly Wrapper[]): WrappedBlock {
  let { wrappers, type } = block;
  for (;;) {
    const opened = sharedDepth(before, wrappers);
    const depth = misfit(schema, { wrappers, type }, opened);
    if (depth < 0) return { wrappers, type };
    const wrapper = requireDefined(wrappers[depth], 'wrappers[depth]');
    const holder = requireDefined(schema.nodes[wrapper.type], 'schema.nodes[wrapper.type]');
    const fallback = holder.contentMatch.defaultType;
    if (depth + 1 < wrappers.length) wrappers = wrappers.slice(0, depth + 1);
    else if (depth >= opened && type.isTextblock && fallback?.isTextblock && type !== fallback)
      type = fallback;
    else wrappers = wrappers.slice(0, depth);
  }
}

/** The wrappers and type each block of a flow reads with, in order. */
export function placedInWrappers(
  schema: Schema,
  blocks: readonly WrappedBlock[],
): readonly WrappedBlock[] {
  let before: readonly Wrapper[] = [];
  return blocks.map((block) => {
    const read = placed(schema, block, before);
    before = read.wrappers;
    return read;
  });
}
