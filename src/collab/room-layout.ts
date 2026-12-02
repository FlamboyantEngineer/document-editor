// Which layout the room's content has, and the names of the flowing layout (DOCE-COLLAB-6.10).
// The constant chooses the layout every writer and reader of a room's content uses while the flowing
// layout is built beside the tree; it is scaffolding, not a version a room carries.

import type { NodeType } from 'prosemirror-model';

/** A room's content as a tree of block types, or as flowing text with a marker per block. */
export type RoomLayout = 'tree' | 'flow';

/** The layout every room's content is written and read in. */
export const ROOM_LAYOUT: RoomLayout = 'tree';

/** The name of a marker, the shared type that starts each textblock of a flow. */
export const MARKER = '¶';

/** The marker attribute that names its block's node type. */
export const TYPE_KEY = '#type';

/** The attribute of a block in a flow that lists its wrappers, from the outside in. */
export const IN_KEY = '#in';

/** A wrapper a block in a flow sits in: its node type and stored attributes. */
export interface Wrapper {
  readonly type: string;
  readonly attrs: Readonly<Record<string, unknown>>;
}

// Nodes that only wrap blocks, held as an attribute of each block they wrap rather than as a type.
const WRAPPERS: ReadonlySet<string> = new Set([
  'bullet_list',
  'ordered_list',
  'list_item',
  'blockquote',
]);

/** Whether a node type is a wrapper, which a flow holds as its blocks' `#in` attribute. */
export const isWrapper = (type: NodeType): boolean => WRAPPERS.has(type.name);

/**
 * Whether a node type holds its blocks as one flow: it holds blocks, a paragraph among them, and
 * is no wrapper.
 */
export function isFlowContainer(type: NodeType): boolean {
  if (type.inlineContent || type.isLeaf || isWrapper(type)) return false;
  const paragraph = type.schema.nodes['paragraph'];
  return paragraph !== undefined && type.contentMatch.matchType(paragraph) !== null;
}
