import type { TemplateFile } from '../model/index.js';
import { stableKey } from '../utils/stable-key.js';

const METADATA = new Set(['id', 'name', 'parent', 'extensions']);
const keys = new WeakMap<TemplateFile, string>();

/**
 * The resolved settings the pages use (DOCE-EDITOR-1.3). Layout is independent of object field
 * order, but section order and actual font names, including local aliases, can affect it.
 */
export function pageTemplateKey(template: TemplateFile): string {
  let key = keys.get(template);
  if (key === undefined) {
    const settings = Object.fromEntries(
      Object.entries(template).filter(([name]) => !METADATA.has(name)),
    );
    settings.sections =
      template.sections?.map((section) =>
        Object.fromEntries(Object.entries(section).filter(([name]) => name !== 'extensions')),
      ) ?? template.sections;
    key = stableKey(settings);
    keys.set(template, key);
  }
  return key;
}
