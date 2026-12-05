// The names of the room's flowing layout (DOCE-COLLAB-6.10): each container that holds blocks holds
// them as one shared text, a marker starting each textblock, with the wrappers around a block as an
// attribute of its marker.

import type { NodeType } from 'prosemirror-model';
import type { Fields } from '../utils/value-guards.js';

/** The name of a marker, the shared type that starts each textblock of a flow. */
export const MARKER = '¶';

/** The marker attribute that names its block's node type. */
export const TYPE_KEY = '#type';

/** The attribute of a block in a flow that lists its wrappers, from the outside in. */
export const IN_KEY = '#in';

/** A wrapper a block in a flow sits in: its node type and stored attributes. */
export interface Wrapper {
  readonly type: string;
  readonly attrs: Fields;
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
