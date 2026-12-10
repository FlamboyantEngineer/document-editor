// Whether a template's pages leave room for text. Down, a page's height less its margins and the
// least room its header and footer take must hold three lines of its paragraph text; across, its
// width less its left and right margins must hold ten characters of it. A header or footer takes at
// least its set height and its spacing to the content, which the pages keep whether or not it
// holds content, and those may take at most what its content may: a third of the page between its
// margins (`regionMaxHeight`). Their content's own height is the layout's to find; this reads only
// what the settings fix. Each scope's text settings then keep their bounds within that room
// (`textBoundProblems`).

import { isFields } from '../../utils/value-guards.js';
import { BASE_TEMPLATE } from '../templates/base-template.js';
import { lengthToCssPx, PAGE_SIZE_DIMENSIONS } from '../templates/template-css-values.js';
import { regionMaxHeight } from '../templates/template-properties.js';
import { TEMPLATE_PARAGRAPH_SIZE } from '../templates/template-property-values.js';
import type {
  PageSettings,
  RegionSettings,
  TemplateFile,
  TemplateSection,
} from './template-format.js';
import {
  type BoundProblem,
  LEAST_TEXT_SIZE,
  leastTextWidth,
  pixelsOf,
  readableLineHeight,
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

// The least room a header or footer takes: its set height and its spacing to the content.
function regionRoom(
  template: TemplateFile,
  section: TemplateSection | null,
  name: 'header' | 'footer',
) {
  const region = resolveSectionRegion(template, section, name);
  return { height: pixels(region?.height), spacing: pixels(region?.spacingToContent) };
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

// The room a scope's pages leave for text, with its paragraph text's size, its header's and
// footer's least room and the most they may take, and its resolved styles and footnote settings.
function scopeOf(template: TemplateFile, section: TemplateSection | null) {
  const page = pageRoom(mergeTemplateSettings(template.page ?? {}, section?.page));
  const header = regionRoom(template, section, 'header');
  const footer = regionRoom(template, section, 'footer');
  const regions = header.height + header.spacing + footer.height + footer.spacing;
  const styles = mergeTemplateSettings(template.styles ?? {}, section?.styles);
  const paragraph = styles.paragraph ?? {};
  // A size too small to read, reported as such, measures nothing.
  const size = pixelsOf(paragraph.size, TEMPLATE_PARAGRAPH_SIZE) ?? TEMPLATE_PARAGRAPH_SIZE;
  const text = size < LEAST_TEXT_SIZE ? TEMPLATE_PARAGRAPH_SIZE : size;
  const room: TextRoom = {
    height: page.height === null ? null : page.height - regions,
    width: page.width,
    text,
  };
  const footnotes = mergeTemplateSettings(template.footnotes ?? {}, section?.footnotes);
  const most = page.height === null ? Number.POSITIVE_INFINITY : regionMaxHeight(page.height);
  return {
    room,
    line: text * readableLineHeight(paragraph.lineHeight),
    styles,
    footnotes,
    regions: { header, footer, most },
  };
}

const REGION_SPACES = { header: 'the space below it', footer: 'the space above it' } as const;

// The header's or footer's settings that take more than a third of the page between its margins,
// at the setting that passes it: the height, or the space to the content after it.
function regionProblems({ header, footer, most }: ReturnType<typeof scopeOf>['regions']) {
  const basis = JSON.stringify(Math.round(most * 100) / 100);
  // Converting the page, margins and region lengths independently can round an exact fit up.
  const limit = most + most * Number.EPSILON * 4;
  return (['header', 'footer'] as const).flatMap((name): BoundProblem[] => {
    const { height, spacing } = name === 'header' ? header : footer;
    if (height + spacing <= limit) return [];
    if (height > limit) {
      const message = 'takes more than a third of the page between its margins';
      return [{ path: `${name}.height`, message, basis }];
    }
    const message = `with ${REGION_SPACES[name]} takes more than a third of the page between its margins`;
    return [{ path: `${name}.spacingToContent`, message, basis }];
  });
}

// What keeps a scope's pages from leaving room for text, by path in the scope.
function scopeProblems(template: TemplateFile, section: TemplateSection | null): BoundProblem[] {
  const { room, line, styles, footnotes, regions } = scopeOf(template, section);
  // A header or footer past its share is reported by its own setting, not again as the page's.
  const problems: BoundProblem[] = regionProblems(regions);
  const basis = JSON.stringify([room, line]);
  if (!problems.length && room.height !== null && room.height < LEAST_LINES * line) {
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
  const short = problems.some(({ path }) => path !== 'page.margins');
  const bounded: TextRoom = {
    ...room,
    height: short ? null : room.height,
    width: problems.some(({ path }) => path === 'page.margins') ? null : room.width,
  };
  return [...problems, ...textBoundProblems({ styles, footnotes }, bounded)];
}
const keyOf = ({ path, message, basis }: BoundProblem) => `${path} ${message} ${basis}`;

// Inheriting lengths must not copy the content of the regions or sections.
function regionDimensions(region: RegionSettings | null | undefined): RegionSettings | null {
  if (!region) return null;
  const { height, spacingToContent, inherit } = region;
  return { height, spacingToContent, inherit };
}

type ScopeSettings = Pick<TemplateFile, 'page' | 'styles' | 'footnotes' | 'header' | 'footer'>;

function scopeSettings({ page, styles, footnotes, header, footer }: ScopeSettings): ScopeSettings {
  return {
    page,
    styles,
    footnotes,
    header: regionDimensions(header),
    footer: regionDimensions(footer),
  };
}

function templateRoomSettings(template: TemplateFile): TemplateFile {
  const { formatVersion, id, parent, sections } = template;
  return {
    formatVersion,
    id,
    parent,
    ...scopeSettings(template),
    sections: sections?.map((section) =>
      isFields(section) ? { name: section.name, ...scopeSettings(section) } : section,
    ),
  };
}

/**
 * The template's scopes whose pages leave no room for text between their margins, header and
 * footer, and the text settings that break their bounds in that room, each by its setting's place.
 * A section whose pages and setting break a bound as the template's own do is not reported again. The template is
 * read over `parent`, the template it inherits, resolved; without one, over the base template.
 */
export function pageRoomErrors(
  template: TemplateFile,
  parent: TemplateFile | null = BASE_TEMPLATE,
): string[] {
  const resolved = mergeTemplateFiles(
    parent && templateRoomSettings(parent),
    templateRoomSettings(template),
  );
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
