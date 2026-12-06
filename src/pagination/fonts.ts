// The font families a template's text styles name, and the host loading their faces before the
// pages settle, so the pages are measured with the faces they show.

import type { FontsAdapter, HostResult } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { TemplateFile } from '../model/index.js';
import { splitFontFamilies } from '../model/templates/template-css-values.js';
import { isFields } from '../utils/value-guards.js';
import { fontSettings } from './font-settings.js';

/** How long the pages wait for the host's font faces before they settle without them. */
export const FONT_TIMEOUT = 5000;

/** The font families a template's settings name (`font`), each once, in the order they appear. */
export function listTemplateFontFamilies(template: TemplateFile): string[] {
  const families = new Set<string>();
  if (!isFields(template)) return [];
  for (const { font } of fontSettings(template)) {
    const names = splitFontFamilies(font).map((token) => token.replaceAll(/^["']|["']$/gu, ''));
    for (const name of names.filter(Boolean)) families.add(name);
  }
  return [...families];
}

/**
 * The host loading the faces of the families a template names, for the pages to wait for
 * (`PagedProjectionOptions.ready`); nothing without a fonts adapter or a family to load.
 */
export function loadTemplateFonts(
  fonts: FontsAdapter | undefined,
  template: TemplateFile,
  { timeout = FONT_TIMEOUT }: { timeout?: number | undefined } = {},
): Promise<HostResult<readonly string[]>> | undefined {
  const families = listTemplateFontFamilies(template);
  if (!fonts || !families.length) return undefined;
  return hostResult(() => fonts.load(families, { timeout }));
}
