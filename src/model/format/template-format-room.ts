// Whether a template's pages leave room for text: a page's height less its margins and the least
// room its header and footer take must hold a line of its paragraph text. A header or footer takes
// room only when it holds content, then at least its least height and its spacing to the content.
// Their content's own height is the layout's to find; this reads only what the settings fix.

import { BASE_TEMPLATE } from '../templates/base-template.js';
import { lengthToCssPx, PAGE_SIZE_DIMENSIONS } from '../templates/template-css-values.js';
import type { PageSettings, TemplateFile, TemplateSection } from './template-format.js';
import {
  mergeTemplateFiles,
  mergeTemplateSettings,
  resolveSectionRegion,
} from './template-format-resolve.js';

// A paragraph size the settings do not fix in pixels, such as `120%`, is read at the browser's
// default size.
const DEFAULT_TEXT_SIZE = 16;

const pixels = (length: unknown) => Number.parseFloat(lengthToCssPx(length) ?? '0') || 0;

// The least room a header or footer takes: none when it holds nothing.
function regionRoom(
  template: TemplateFile,
  section: TemplateSection | null,
  name: 'header' | 'footer',
) {
  const region = resolveSectionRegion(template, section, name);
  if (!Array.isArray(region?.content) || region.content.length === 0) return 0;
  return pixels(region.height) + pixels(region.spacingToContent);
}

// A page's height less its top and bottom margins; null for a size it does not know.
function pageHeight(page: PageSettings): number | null {
  const size = PAGE_SIZE_DIMENSIONS[page.size ?? ''];
  if (!size) return null;
  const height = pixels(page.orientation === 'landscape' ? size.width : size.height);
  return height - pixels(page.margins?.top) - pixels(page.margins?.bottom);
}

// The height a scope's page leaves for its content, and the height of one line of its text.
function scopeRoom(template: TemplateFile, section: TemplateSection | null) {
  const page = pageHeight(mergeTemplateSettings(template.page ?? {}, section?.page));
  const regions = regionRoom(template, section, 'header') + regionRoom(template, section, 'footer');
  const paragraph = mergeTemplateSettings(
    template.styles?.paragraph ?? {},
    section?.styles?.paragraph,
  );
  const text = Number.parseFloat(lengthToCssPx(paragraph.size) ?? '') || DEFAULT_TEXT_SIZE;
  return { room: page === null ? null : page - regions, line: text * (paragraph.lineHeight ?? 1) };
}

/**
 * The template's scopes whose pages leave no room for a line of text between their margins, header
 * and footer, each by its page setting's place. The template is read over `parent`, the template it
 * inherits, resolved; without one, over the base template.
 */
export function pageRoomErrors(template: TemplateFile, parent?: TemplateFile): string[] {
  const resolved = mergeTemplateFiles(parent ?? BASE_TEMPLATE, template);
  const scopes: [string, TemplateSection | null][] = [
    ['template', null],
    // A section that is not one is the section checks' to report.
    ...(resolved.sections ?? ([] as unknown[])).flatMap(
      (section, index): [string, TemplateSection][] =>
        section && typeof section === 'object'
          ? [[`template.sections[${String(index)}]`, section as TemplateSection]]
          : [],
    ),
  ];
  return scopes.flatMap(([at, section]) => {
    const { room, line } = scopeRoom(resolved, section);
    return room !== null && room < line
      ? [`${at}.page leaves no room for a line of text between its margins, header and footer`]
      : [];
  });
}
