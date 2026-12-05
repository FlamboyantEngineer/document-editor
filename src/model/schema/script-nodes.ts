// A script block: a script a host runs, kept with the content it produced last, which the document
// shows and prints as its own. The script is the block's `script`; the output is its content, which
// only running the script changes.

import type { RichTextExtension } from '@flamboyantengineer/ui-components/rich-text-editor/kit';
import type { Node as ProseMirrorNode, NodeSpec } from 'prosemirror-model';
import { type Fields, isFields } from '../../utils/value-guards.js';
import type { DomAttributes } from './dom-attributes.js';
import { DOCUMENT_NODE_ORDER } from './node-order.js';

/**
 * Where a script block's output came from, as the host's script runner reports it. A host records
 * its own fields beside these, such as a run's id, hashes of the sources that ran or a list of the
 * parts it compiled in, which are kept as given; checking them is the host's.
 */
export interface ScriptProvenance {
  readonly [field: string]: unknown;
  /** What ran the script, such as a host's runner or catalog entry. */
  source?: string | null;
  /** The revision of the script that ran, as the host names it. */
  revision?: string | null;
  /** The key of the inputs it ran with, so a host can tell whether they changed. */
  inputs?: string | null;
}

/**
 * A signature a script placed in its output: who signed, their name, and the signed revision. A
 * host records its own fields beside these, such as the signer's role or the evidence of their
 * decision, which are kept as given.
 */
export interface ScriptSignature {
  readonly [field: string]: unknown;
  person: string;
  label?: string | null;
  revision?: string | null;
}

// A JSON attribute that holds an object, else none.
function readJsonObject(dom: HTMLElement, name: string): Fields | null {
  const value = dom.getAttribute(name);
  try {
    const parsed: unknown = value ? JSON.parse(value) : null;
    return isFields(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// A JSON attribute that holds a list, else none.
function readJsonList(dom: HTMLElement, name: string): readonly unknown[] | null {
  const value = dom.getAttribute(name);
  try {
    const parsed: unknown = value ? JSON.parse(value) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const scriptBlock: NodeSpec = {
  group: 'block',
  content: 'block*',
  isolating: true,
  defining: true,
  attrs: {
    script: { default: '' },
    /** `manual`, run when asked, or `open`, run each time the document opens. */
    refreshPolicy: { default: 'manual' },
    /** When the output was produced, as an ISO 8601 date and time. */
    renderedAt: { default: null },
    /** Where its output came from (`ScriptProvenance`), or null. */
    provenance: { default: null },
    /** The signatures its output carries (`ScriptSignature[]`), or null for none. */
    signatures: { default: null },
  },
  parseDOM: [
    {
      tag: 'section[data-block-type="scripted-content"]',
      contentElement: '.script-output',
      getAttrs: (dom: HTMLElement) => ({
        script: dom.getAttribute('data-script') ?? '',
        refreshPolicy: dom.getAttribute('data-refresh-policy') === 'open' ? 'open' : 'manual',
        renderedAt: dom.getAttribute('data-rendered-at') || null,
        provenance: readJsonObject(dom, 'data-provenance'),
        signatures: readJsonList(dom, 'data-signatures'),
      }),
    },
  ],
  toDOM(node: ProseMirrorNode) {
    const attrs: DomAttributes = {
      class: 'script-block',
      'data-block-type': 'scripted-content',
      'data-script': String(node.attrs.script ?? ''),
      'data-refresh-policy': node.attrs.refreshPolicy === 'open' ? 'open' : 'manual',
    };
    if (node.attrs.renderedAt) attrs['data-rendered-at'] = String(node.attrs.renderedAt);
    if (node.attrs.provenance) attrs['data-provenance'] = JSON.stringify(node.attrs.provenance);
    if (node.attrs.signatures) attrs['data-signatures'] = JSON.stringify(node.attrs.signatures);
    return ['section', attrs, ['div', { class: 'script-output' }, 0]];
  },
};

/** Script blocks. */
export const scriptNodesExtension: RichTextExtension = {
  name: 'script-nodes',
  nodes: [{ name: 'script_block', spec: scriptBlock, order: DOCUMENT_NODE_ORDER.script_block }],
};
