// A text layout's block typography, worked out once for each kind of block in each scope.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type BlockTypography, blockTypography, type TypographySource } from './typography.js';

/**
 * `blockTypography` from one source, kept by scope and by what it reads of a node: its type, its
 * title flag, its level and its custom style. A template is never changed in place, so the kept
 * typography stays right for as long as the source.
 */
export function keptTypography({ template, fontStacks }: TypographySource) {
  const kept = new Map<string, BlockTypography>();
  return (node: ProseMirrorNode, scope?: string | null): BlockTypography => {
    const { className, docTitle, level } = node.attrs;
    const key = JSON.stringify([scope ?? '', node.type.name, docTitle === true, level, className]);
    let typography = kept.get(key);
    if (!typography)
      kept.set(key, (typography = blockTypography(node, { template, fontStacks, scope })));
    return typography;
  };
}
