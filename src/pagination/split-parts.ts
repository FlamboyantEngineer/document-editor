// Which forced blocks are later parts of a split block.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** Whether a block is a later part of a split block. */
export const isContinued = (node: ProseMirrorNode) => Number(node.attrs.splitPartIndex ?? 0) > 0;
