// The parts a page's or a container's kept set of forced lines drew laid out with the part that
// continues them (DOCE-PAGINATION-3.7): a part's last line follows the first words of the part
// after it, so the set is kept only while the same part continues each.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { DecorationSet } from 'prosemirror-view';
import { continuingByPart, type ContinuingParts, type ForcedBlock } from './forced-blocks.js';
import type { Builder } from './forced-sets.js';

/** Split blocks' parts drawn laid out with the part after them, each with that part. */
export type Heads = (readonly [ProseMirrorNode, ProseMirrorNode])[];

/** The heads a kept set drew, by the page or container node it was drawn for. */
export const drawnHeads = new WeakMap<ProseMirrorNode, Heads>();

/** Whether the same parts continue the heads a node's kept set drew, in a pages' document. */
export function sameHeads(node: ProseMirrorNode, doc: ProseMirrorNode): boolean {
  const byPart = continuingByPart(doc);
  return (drawnHeads.get(node) ?? []).every(([part, next]) => byPart.get(part) === next);
}

/** The forced blocks that a later part continues, each with that part, added to `into` too. */
export function headsOf(
  forced: readonly ForcedBlock[],
  continuing: ContinuingParts,
  into: Heads,
): Heads {
  const heads = forced.flatMap(({ node, pos }) => {
    const next = continuing.get(pos);
    return next ? [[node, next] as const] : [];
  });
  into.push(...heads);
  return heads;
}

/**
 * A container's kept set, while its scope and the parts that continue the heads it drew are the
 * same, those heads added to `heads`; undefined when it is drawn again.
 */
export function keptNested(
  builder: Builder & { readonly doc: ProseMirrorNode },
  container: ProseMirrorNode,
  at: { readonly scope: string | null; readonly heads: Heads },
): DecorationSet | undefined {
  const kept = builder.nested.get(container);
  if (kept?.scope !== at.scope || !sameHeads(container, builder.doc)) return undefined;
  at.heads.push(...(drawnHeads.get(container) ?? []));
  return kept.set;
}
