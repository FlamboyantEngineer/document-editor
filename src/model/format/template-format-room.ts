// Whether a template's pages leave room for text. Down, a page's height less its margins and the
// least room its header and footer take must hold three lines of its paragraph text; across, its
// width less its left and right margins must hold ten characters of it. A header or footer takes
// room only when it holds content, then at least its least height and its spacing to the content.
// Their content's own height is the layout's to find; this reads only what the settings fix. Each
// scope's text settings then keep their bounds within that room (`textBoundProblems`).

import { isFields } from '../../utils/value-guards.js';
import { BASE_TEMPLATE } from '../templates/base-template.js';
import { lengthToCssPx, PAGE_SIZE_DIMENSIONS } from '../templates/template-css-values.js';
import type { PageSettings, TemplateFile, TemplateSection } from './template-format.js';
import {
  type BoundProblem,
  LEAST_TEXT_SIZE,
  leastTextWidth,
  pixelsOf,
  readableLineHeight,
  ROOT_TEXT_SIZE,
  textBoundProblems,
  type TextRoom,
} from './template-format-bounds.js';
import {
  mergeTemplateFiles,
  mergeTemplateSettings,
  resolveSectionRegion,
} from './template-format-resolve.js';

// The lines of paragraph text a page's room down must hold.
const LEAST_LINES = 3;

const pixels = (length: string | null | undefined) =>
  Number.parseFloat(lengthToCssPx(length) ?? '0') || 0;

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

// A page's height less its top and bottom margins, and its width less its left and right ones;
// null for a size it does not know.
function pageRoom(page: PageSettings) {
  const size = PAGE_SIZE_DIMENSIONS[page.size ?? ''];
  if (!size) return { height: null, width: null };
  const landscape = page.orientation === 'landscape';
  const margins = page.margins;
  return {
    height:
      pixels(landscape ? size.width : size.height) - pixels(margins?.top) - pixels(margins?.bottom),
    width:
      pixels(landscape ? size.height : size.width) - pixels(margins?.left) - pixels(margins?.right),
  };
}

// The room a scope's pages leave for text, with its paragraph text's size, and its resolved
// styles and footnote settings.
function scopeOf(template: TemplateFile, section: TemplateSection | null) {
  const page = pageRoom(mergeTemplateSettings(template.page ?? {}, section?.page));
  const regions = regionRoom(template, section, 'header') + regionRoom(template, section, 'footer');
  const styles = mergeTemplateSettings(template.styles ?? {}, section?.styles);
  const paragraph = styles.paragraph ?? {};
  // A size too small to read, reported as such, measures nothing.
  const size = pixelsOf(paragraph.size, ROOT_TEXT_SIZE) ?? ROOT_TEXT_SIZE;
  const text = size < LEAST_TEXT_SIZE ? ROOT_TEXT_SIZE : size;
  const room: TextRoom = {
    height: page.height === null ? null : page.height - regions,
    width: page.width,
    text,
  };
  const footnotes = mergeTemplateSettings(template.footnotes ?? {}, section?.footnotes);
  return { room, line: text * readableLineHeight(paragraph.lineHeight), styles, footnotes };
}

// What keeps a scope's pages from leaving room for text, by path in the scope.
function scopeProblems(template: TemplateFile, section: TemplateSection | null): BoundProblem[] {
  const { room, line, styles, footnotes } = scopeOf(template, section);
  const problems: BoundProblem[] = [];
  const basis = JSON.stringify([room, line]);
  if (room.height !== null && room.height < LEAST_LINES * line) {
    problems.push({
      path: 'page',
      message: 'leaves no room for three lines of text between its margins, header and footer',
      basis,
    });
  }
  if (room.width !== null && room.width < leastTextWidth(room.text)) {
    problems.push({
      path: 'page.margins',
      message: 'leave no room for ten characters of text between the left and right margins',
      basis,
    });
  }
  // A side with no room for text is reported once, not again by every length that exceeds it.
  const bounded: TextRoom = {
    ...room,
    height: problems.some(({ path }) => path === 'page') ? null : room.height,
    width: problems.some(({ path }) => path === 'page.margins') ? null : room.width,
  };
  return [...problems, ...textBoundProblems({ styles, footnotes }, bounded)];
}
const keyOf = ({ path, message, basis }: BoundProblem) => `${path} ${message} ${basis}`;

/**
 * The template's scopes whose pages leave no room for text between their margins, header and
 * footer, and the text settings that break their bounds in that room, each by its setting's place.
 * A section whose pages and setting break a bound as the template's own do is not reported again. The template is
 * read over `parent`, the template it inherits, resolved; without one, over the base template.
 */
export function pageRoomErrors(template: TemplateFile, parent?: TemplateFile): string[] {
  const resolved = mergeTemplateFiles(parent ?? BASE_TEMPLATE, template);
  const own = scopeProblems(resolved, null);
  const reported = new Set(own.map(keyOf));
  // A section that is not one is the section checks' to report.
  const sections = (resolved.sections ?? []).flatMap((section, index) =>
    isFields(section)
      ? scopeProblems(resolved, section)
          .filter((problem) => !reported.has(keyOf(problem)))
          .map(({ path, message }) => `template.sections[${String(index)}].${path} ${message}`)
      : [],
  );
  return [...own.map(({ path, message }) => `template.${path} ${message}`), ...sections];
}
