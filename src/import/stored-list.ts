import type { StoredNode } from '../model/format/document-format.js';
import { valueProblem } from '../model/format/stored-attr-rules.js';
import type { ImportWarnings } from './import-warnings.js';

/** Word and Markdown allow larger starts than the stored format. Keep the items and report the number. */
export function orderedList(
  content: StoredNode[],
  start: number,
  warnings: Pick<ImportWarnings, 'add'>,
): StoredNode & { content: StoredNode[] } {
  const list = { type: 'orderedList', content };
  if (valueProblem('ordered_list', 'order', start))
    warnings.add('content-left-out', `list start ${String(start)}`);
  else if (start !== 1) return { ...list, attrs: { start } };
  return list;
}
