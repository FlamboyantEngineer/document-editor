// A template scope as the custom properties a document's stylesheet reads: its page size and
// margins, its text styles, its numbering as CSS counter content, its captions and its footnotes. A
// host sets the template's on the document and a section's on that section, so the stylesheet,
// the editor and an export all lay the document out the same way.

import type {
  ChangeBarSettings,
  PageSettings,
  TemplateFile,
  TemplateSection,
  TemplateStyles,
} from '../format/template-format.js';
import {
  mergeTemplateSettings,
  withInheritedHeadingFormats,
} from '../format/template-format-resolve.js';
import { buildCaptionPlacementVariables } from '../numbering/caption-placement.js';
import {
  buildHeadingCounterContent,
  buildObjectCounterContent,
  buildParagraphCounterContent,
  resolveParagraphNumberingConfig,
} from '../numbering/document-numbering.js';
import { blockNumberProperties } from './block-numbers.js';
import { lengthToCssPx, PAGE_SIZE_DIMENSIONS } from './template-css-values.js';
import {
  NUMBERED_OBJECT_KINDS,
  type NumberedObjectKind,
  resolveHeadingNumbering,
  resolveObjectNumbering,
} from './template-numbering.js';
import { cssColor } from './template-property-values.js';
import {
  buildCaptionCssVarEntries,
  buildFootnoteCssVarEntries,
  resolveFootnoteSettings,
  resolveRegionHeight,
  resolveRegionSpacing,
} from './template-scopes.js';
import {
  type CustomProperties,
  type FontStacks,
  textStyleProperties,
} from './template-text-properties.js';

export type {
  ContentsListProperties,
  CustomProperties,
  FontStacks,
} from './template-text-properties.js';
export {
  getContentsListProperties,
  getCustomStyleProperties,
  textStyleProperties,
} from './template-text-properties.js';

/** Which scope of a resolved template to read, and the host's fonts. */
export interface TemplatePropertiesOptions {
  /** The section whose settings apply over the template's; none for the document. */
  section?: TemplateSection | null | undefined;
  fontStacks?: FontStacks | undefined;
}

/** A page's size and margins in CSS pixels. */
export interface PageMetrics {
  width: number;
  height: number;
  margins: { top: number; right: number; bottom: number; left: number };
}

function scopePage(template: TemplateFile, section: TemplateSection | null) {
  return mergeTemplateSettings<PageSettings>(template.page ?? {}, section?.page);
}

/**
 * A scope's styles: a section's over the template's, its heading levels without a format taking
 * the nearest higher one's it sets, or the template's for the document.
 */
export function templateScopeStyles(
  template: TemplateFile,
  section: TemplateSection | null | undefined,
): TemplateStyles {
  return mergeTemplateSettings<TemplateStyles>(
    template.styles ?? {},
    withInheritedHeadingFormats(section?.styles),
  );
}

function pixels(length: string | null | undefined): number {
  return Number.parseFloat(lengthToCssPx(length) ?? '0') || 0;
}

/** A scope's page size and margins in CSS pixels; an unknown size measures nothing. */
export function getTemplatePageMetrics(
  template: TemplateFile,
  section: TemplateSection | null = null,
): PageMetrics {
  return pageMetrics(scopePage(template, section));
}

function pageMetrics(page: PageSettings): PageMetrics {
  const size = PAGE_SIZE_DIMENSIONS[page.size ?? ''];
  const landscape = page.orientation === 'landscape';
  const width = pixels(landscape ? size?.height : size?.width);
  const height = pixels(landscape ? size?.width : size?.height);
  const margins = page.margins ?? {};
  return {
    width,
    height,
    margins: {
      top: pixels(margins.top),
      right: pixels(margins.right),
      bottom: pixels(margins.bottom),
      left: pixels(margins.left),
    },
  };
}

/** The share of the height between a page's top and bottom margins a header or footer may take. */
const REGION_SHARE = 1 / 3;

/**
 * The most a header's or footer's content takes on a page of a height between its margins: a third
 * of it, so one taller than that leaves the page's text its room, the rest cut off
 * (DOCE-PAGINATION-11.10); no limit on a page of no known height.
 */
export function regionMaxHeight(body: number): number {
  return body > 0 ? body * REGION_SHARE : Number.POSITIVE_INFINITY;
}
const px = (value: number) => `${String(value)}px`;

function pageProperties(page: PageSettings): CustomProperties {
  const metrics = pageMetrics(page);
  const properties: CustomProperties = {};
  if (metrics.width && metrics.height) {
    properties['--doc-page-width'] = px(metrics.width);
    properties['--doc-page-height'] = px(metrics.height);
    const most = regionMaxHeight(metrics.height - metrics.margins.top - metrics.margins.bottom);
    if (Number.isFinite(most)) properties['--doc-page-region-max-height'] = px(most);
  }
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const margin = lengthToCssPx(page.margins?.[side]);
    if (margin !== null) properties[`--doc-page-margin-${side}`] = margin;
    else if (metrics.width && metrics.height) properties[`--doc-page-margin-${side}`] = '0px';
  }
  return properties;
}

const OBJECT_COUNTERS: Readonly<Record<NumberedObjectKind, readonly [string, string]>> = {
  figure: ['figure', 'figure'],
  table: ['table', 'table'],
  codeBlock: ['codeblock', 'code'],
  equation: ['equation', 'equation'],
};

function numberingProperties(styles: TemplateStyles): CustomProperties {
  const properties: CustomProperties = {};
  const paragraph = resolveParagraphNumberingConfig(styles.paragraph);
  const paragraphContent = buildParagraphCounterContent(paragraph.styleConfig, paragraph);
  properties['--doc-paragraph-numbering-enabled'] = paragraphContent.enabled ? '1' : '0';
  properties['--doc-paragraph-counter-content'] = paragraphContent.content;
  const headings = resolveHeadingNumbering(styles);
  headings.forEach(({ config, prefix, suffix }, index) => {
    const level = String(index + 1);
    const content = buildHeadingCounterContent(config, index + 1, { prefix, suffix });
    properties[`--doc-heading-${level}-numbering-enabled`] = content.enabled ? '1' : '0';
    properties[`--doc-heading-${level}-counter-content`] = content.content;
  });
  const resets: string[][] = headings.map(() => []);
  for (const kind of NUMBERED_OBJECT_KINDS) {
    const [counter, name] = OBJECT_COUNTERS[kind];
    const { config, prefix, suffix, restartLevel } = resolveObjectNumbering(styles, kind);
    if (restartLevel) resets[restartLevel - 1]?.push(`${counter} 0`);
    properties[`--doc-${name}-counter-content`] = buildObjectCounterContent(config, counter, {
      prefix,
      suffix,
      headingNumbering: headings.map((heading) => heading.config),
      captionLabel: kind !== 'equation',
    });
  }
  resets.forEach((counters, index) => {
    if (counters.length)
      properties[`--doc-h${String(index + 1)}-counter-set-extra`] = counters.join(' ');
  });
  return properties;
}

const CHANGE_KINDS = ['insertions', 'deletions', 'modifications', 'formatting'] as const;

// The change bars' colors, a disabled kind's transparent, their width, and the side they are on:
// `--doc-change-bar-left` or `-right` places a bar its offset outside a block, the other is `auto`.
function changeBarProperties(bars: ChangeBarSettings | null | undefined): CustomProperties {
  if (!bars) return {};
  const properties: CustomProperties = {};
  for (const kind of CHANGE_KINDS) {
    const setting = bars[kind];
    if (!setting) continue;
    const color = setting.enabled === false ? 'transparent' : cssColor(setting.color);
    if (color) properties[`--doc-change-bar-${kind}-color`] = color;
  }
  const width = lengthToCssPx(bars.width) ?? '4px';
  const offset = lengthToCssPx(bars.offset) ?? '8px';
  const outside = `calc(-1 * (${offset} + ${width}))`;
  const right = bars.side === 'right';
  properties['--doc-change-bar-width'] = width;
  properties['--doc-change-bar-left'] = right ? 'auto' : outside;
  properties['--doc-change-bar-right'] = right ? outside : 'auto';
  return properties;
}

// How each reference type the template shows as plain text presents: in the surrounding text's color
// without an underline, with a light highlight in the editor. A type shown as a link sets none.
function referenceProperties(references: TemplateFile['references']): CustomProperties {
  const properties: CustomProperties = {};
  for (const [key, link] of Object.entries(references?.links ?? {})) {
    if (link !== false || !/^[a-z0-9-]+$/.test(key)) continue;
    properties[`--doc-reference-${key}-decoration`] = 'none';
    properties[`--doc-reference-${key}-color`] = 'inherit';
    properties[`--doc-reference-${key}-background`] = 'var(--doc-reference-plain-background)';
  }
  return properties;
}

/**
 * The custom properties a scope of a resolved template sets: the template's for the document, or a
 * section's, with its own settings over the template's. Settings no scope sets are left out.
 */
export function getTemplateProperties(
  template: TemplateFile,
  { section = null, fontStacks }: TemplatePropertiesOptions = {},
): CustomProperties {
  const styles = templateScopeStyles(template, section);
  const properties: CustomProperties = {
    ...pageProperties(scopePage(template, section)),
    ...textStyleProperties(styles, fontStacks),
    ...numberingProperties(styles),
    ...buildCaptionPlacementVariables(styles),
    ...blockNumberProperties(styles),
    // A section with change bars of its own sets them over the document's, setting by setting,
    // as every other section scope does; one without inherits.
    ...changeBarProperties(
      section
        ? section.changeBars && mergeTemplateSettings(template.changeBars, section.changeBars)
        : template.changeBars,
    ),
  };
  if (!section) Object.assign(properties, referenceProperties(template.references));
  for (const [name, value] of buildCaptionCssVarEntries(styles, fontStacks)) {
    if (value) properties[name] = value;
  }
  const footnotes = resolveFootnoteSettings(template, section);
  for (const [name, value] of buildFootnoteCssVarEntries(footnotes, fontStacks)) {
    properties[name] = value;
  }
  // A section's page is drawn inside the document's scope, so a section sets its regions' every
  // number, as the layout plans it, none as zero: nothing of the document's regions shows through
  // (DOCE-TEMPLATES-2.6).
  const unset = section ? '0px' : null;
  for (const region of ['header', 'footer'] as const) {
    const gap = resolveRegionSpacing(template, section, region) ?? unset;
    if (gap) properties[`--doc-page-${region}-content-gap`] = gap;
    const height = resolveRegionHeight(template, section, region) ?? unset;
    if (height) properties[`--doc-page-${region}-height`] = height;
  }
  return properties;
}
