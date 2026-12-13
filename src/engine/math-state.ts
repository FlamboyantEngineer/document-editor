// Pagination reads the installed plugin's typesetter without loading its node views or renderer.
// Keep it with the plugin instance. Reconfiguring a state can replace a plugin under the same key.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, type Plugin, PluginKey } from 'prosemirror-state';
import type { TypesetMath } from './math-typeset.js';
import type { MathTypesetter } from './math-typesetter.js';

export interface MathInputState {
  readonly editing: number | null;
}

export const mathViewsKey = new PluginKey<MathInputState>('math-views');

// Each math views plugin's typesetter, set when it is made.
export const typesetters = new WeakMap<Plugin<MathInputState>, MathTypesetter>();

// The typesetter of a state's math views, if it runs them.
const typesetterOf = (state: EditorState) => {
  const plugin = mathViewsKey.get(state);
  return (plugin && typesetters.get(plugin)) ?? null;
};

/**
 * What a math node of a state was typeset as by the math views it runs, its MathML or what invalid
 * math shows; null before it is typeset or without the views (DOCE-PAGINATION-13.2).
 */
export function typesetMathOf(state: EditorState, node: ProseMirrorNode): TypesetMath | null {
  return typesetterOf(state)?.of(node) ?? null;
}

/**
 * Settles once the math views of a state have typeset every math node of a document, which the
 * pages wait for before laying it out (DOCE-PAGINATION-10.8); null when all of it is typeset, or
 * the state runs no math views.
 */
export function mathTypesetReady(
  state: EditorState,
  doc: ProseMirrorNode,
  ownerDocument: Document,
): Promise<void> | null {
  return typesetterOf(state)?.ready(doc, ownerDocument) ?? null;
}
