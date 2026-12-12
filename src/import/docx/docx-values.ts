import { LAYOUT_VARIABLES } from '../../model/document-values.js';
import type { DocumentFile } from '../../model/format/document-format.js';
import { referencedKeys } from '../../model/format/fixed-values.js';
import { isString } from '../../utils/value-guards.js';
import type { ImportWarnings } from '../import-warnings.js';
import { childElement, childElements, type XmlElement } from '../xml-read.js';
import { runTextOf, shownText } from './docx-run-text.js';
import { isOn } from './docx-styles.js';

export type CachedValues = Map<string, Set<string>>;

/** Word discards whitespace at the edges of runs without xml:space="preserve". */
export function runText(element: XmlElement): string {
  const all = element.children.filter(isString).join('');
  return element.attrs['xml:space'] === 'preserve'
    ? all
    : all.replaceAll(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
}

// A cached result is text, not another document. Skip deleted runs, field instructions and
// hidden text. A placeholder is not a value, whereas an explicitly empty result is one.
function resultText(content: XmlElement, warnings: ImportWarnings): string {
  const text: string[] = [];
  for (const element of childElements(content)) {
    if (['w:hyperlink', 'w:ins', 'w:moveTo', 'w:smartTag'].includes(element.name)) {
      text.push(resultText(element, warnings));
      continue;
    }
    if (element.name !== 'w:r') continue;
    const run = runTextOf(childElement(element, 'w:rPr'));
    if (run.hidden) continue;
    for (const part of childElements(element)) {
      if (part.name === 'w:t') text.push(shownText(runText(part), run, warnings));
      if (part.name === 'w:br' || part.name === 'w:cr') text.push('\n');
      if (part.name === 'w:tab') text.push('\t');
    }
  }
  return text.join('');
}

export function recordValue(
  key: string,
  element: XmlElement,
  { cachedValues, warnings }: { cachedValues: CachedValues | null; warnings: ImportWarnings },
): void {
  if (!cachedValues || LAYOUT_VARIABLES.has(key)) return;
  const content = childElement(element, 'w:sdtContent');
  if (!content || isOn(childElement(childElement(element, 'w:sdtPr'), 'w:showingPlcHdr'))) return;
  const observed = cachedValues.get(key) ?? new Set<string>();
  observed.add(resultText(content, warnings));
  cachedValues.set(key, observed);
}

/** Keep only unambiguous fixed values belonging to imported content. */
export function applyValues(
  file: DocumentFile,
  cache: CachedValues | null,
  warnings: ImportWarnings,
) {
  const conflicts = new Map<string, string[]>();
  if (!cache?.size) return {};
  const used = referencedKeys(file.sections);
  const values = new Map<string, string>();
  for (const [key, observed] of cache) {
    if (!used.has(key)) continue;
    const [value] = observed;
    if (observed.size > 1) {
      warnings.add('variable-value-conflict', key);
      conflicts.set(key, [...observed]);
    } else if (value !== undefined) values.set(key, value);
  }
  if (values.size) file.values = Object.fromEntries(values);
  return conflicts.size ? { valueConflicts: Object.fromEntries(conflicts) } : {};
}
