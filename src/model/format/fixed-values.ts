import { isString } from '../../utils/value-guards.js';
import { LAYOUT_VARIABLES } from '../document-values.js';
import type { StoredNode, StoredSection } from './document-format.js';

export const TEMPLATE_BLOCK_TOKEN = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Explicitly tracked keys take precedence over tokens in the template source. */
export function templateBlockKeys(source: string, tracked: string): string[] {
  const named = tracked.split(/[\s,]+/).filter(Boolean);
  if (named.length) return [...new Set(named)];
  return [...new Set(Array.from(source.matchAll(TEMPLATE_BLOCK_TOKEN), (match) => match[1] ?? ''))];
}

/** A variable whose value belongs to the document, independent of its layout. */
export function fixedVariableKey(node: StoredNode): string | null {
  const key = node.attrs?.key;
  return node.type === 'variable' && isString(key) && key && !LAYOUT_VARIABLES.has(key)
    ? key
    : null;
}

/** Collect the keys used directly by one stored node. */
export function collectFixedKeys(node: StoredNode, keys: Set<string>): void {
  if (node.type === 'templateBlock') {
    const tracked = templateBlockKeys(
      String(node.attrs?.source ?? ''),
      String(node.attrs?.keys ?? ''),
    );
    for (const key of tracked) if (!LAYOUT_VARIABLES.has(key)) keys.add(key);
  } else {
    const key = fixedVariableKey(node);
    if (key) keys.add(key);
  }
}

/** The document's fixed variables, including those in its own headers and footers. */
export function referencedKeys(sections: readonly StoredSection[]): Set<string> {
  const keys = new Set<string>();
  const visit = (node: StoredNode) => {
    collectFixedKeys(node, keys);
    node.content?.forEach(visit);
  };
  for (const section of sections) {
    section.header?.content?.forEach(visit);
    section.content.forEach(visit);
    section.footer?.content?.forEach(visit);
  }
  return keys;
}
