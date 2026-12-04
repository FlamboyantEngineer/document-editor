// A document's sections as Word's: each stored section takes its template section's page, size,
// orientation and margins over the template's, and its page header and footer, its own over its
// template section's over the template's. Word ends each section but the last with section
// properties in its last paragraph, and the last with those of the body.

import { PAGE_SIZE_DIMENSIONS } from '../../templates/template-css-values.js';
import { resolveRegionHeight, resolveRegionSpacing } from '../../templates/template-scopes.js';
import { findTemplateSection } from '../../templates/template-sections.js';
import type { StoredContent, StoredSection } from '../document-format.js';
import type {
  PageSettings,
  RegionSettings,
  TemplateFile,
  TemplateSection,
} from '../template-format.js';
import { mergeTemplateSettings, resolveSectionRegion } from '../template-format-resolve.js';
import { toTwips } from './word-xml.js';

/** What a stored section is written with: its template section, page and regions. */
export interface SectionScope {
  readonly templateSection: TemplateSection | null;
  readonly page: PageSettings;
  readonly header: StoredContent;
  readonly footer: StoredContent;
  /** The room the header and the footer take; null for one with no content, which takes none. */
  readonly reserved: { readonly header: RegionRoom | null; readonly footer: RegionRoom | null };
}

/** The height a page header or footer keeps at least, and its space to the body, in twips. */
interface RegionRoom {
  readonly height: number;
  readonly gap: number;
}

/** How a section's properties are written: its regions' parts and the document's direction. */
interface SectionWriting {
  readonly parts?: SectionParts | undefined;
  readonly direction?: 'ltr' | 'rtl' | undefined;
}

/** The relationship ids of a section's header and footer parts, when it has them. */
export interface SectionParts {
  readonly header?: string | undefined;
  readonly footer?: string | undefined;
}

const A4 = { width: '210mm', height: '297mm' };

// A region: the template section's over the template's, then the stored section's own over that.
function regionOf(
  template: TemplateFile,
  sections: { scope: TemplateSection | null; own: StoredSection },
  region: 'header' | 'footer',
): StoredContent {
  const inherited = resolveSectionRegion(template, sections.scope, region);
  const own: RegionSettings | null | undefined = sections.own[region];
  const resolved = resolveSectionRegion({ [region]: inherited }, { [region]: own }, region);
  return resolved?.content ?? [];
}

// The room a region with content takes at least, its height and its space to the body, as the
// editor reserves it (its height from the template section, whatever the section's own region).
function reservedOf(
  template: TemplateFile,
  scope: TemplateSection | null,
  region: 'header' | 'footer',
): RegionRoom {
  const twips = (length: string | null) => toTwips(length) ?? 0;
  return {
    height: twips(resolveRegionHeight(template, scope, region)),
    gap: twips(resolveRegionSpacing(template, scope, region)),
  };
}

/** What a stored section is written with, from its resolved template. */
export function resolveSectionScope(template: TemplateFile, section: StoredSection): SectionScope {
  const templateSection = findTemplateSection(template, section.name);
  const header = regionOf(template, { scope: templateSection, own: section }, 'header');
  const footer = regionOf(template, { scope: templateSection, own: section }, 'footer');
  return {
    templateSection,
    page: mergeTemplateSettings<PageSettings>(template.page ?? {}, templateSection?.page),
    header,
    footer,
    reserved: {
      header: header.length ? reservedOf(template, templateSection, 'header') : null,
      footer: footer.length ? reservedOf(template, templateSection, 'footer') : null,
    },
  };
}

// A page's width and height in twips, turned for landscape.
function pageSize(page: PageSettings): { width: number; height: number } {
  const size = PAGE_SIZE_DIMENSIONS[page.size ?? 'A4'] ?? A4;
  const across = toTwips(size.width) ?? 11_906;
  const down = toTwips(size.height) ?? 16_838;
  return page.orientation === 'landscape'
    ? { width: down, height: across }
    : { width: across, height: down };
}

const marginOf = (page: PageSettings, side: 'top' | 'right' | 'bottom' | 'left') =>
  toTwips(page.margins?.[side]) ?? 1440;

/** The width a section's text takes, between its side margins, in twips. */
export function sectionTextWidth(page: PageSettings): number {
  return Math.max(1, pageSize(page).width - marginOf(page, 'left') - marginOf(page, 'right'));
}

/**
 * A section's margins. As in the editor, a header with content starts at the top margin and the
 * body after its height and its space to the body; a footer likewise above the bottom margin.
 * The region ends in its space to the body (`writeRegionPart`), so where its content is taller
 * than its height, Word moves the body past both. A section with no header puts its empty one at
 * the page's edge, where it takes no room from the body.
 */
function pageMargins(scope: Pick<SectionScope, 'page' | 'reserved'>): string {
  const margin = (side: 'top' | 'right' | 'bottom' | 'left') => marginOf(scope.page, side);
  const top = margin('top');
  const bottom = margin('bottom');
  const { header, footer } = scope.reserved;
  const attributes = [
    ['top', top + (header ? header.height + header.gap : 0)],
    ['right', margin('right')],
    ['bottom', bottom + (footer ? footer.height + footer.gap : 0)],
    ['left', margin('left')],
    ['header', header === null ? 0 : top],
    ['footer', footer === null ? 0 : bottom],
    ['gutter', 0],
  ].map(([name, value]) => ` w:${String(name)}="${String(value)}"`);
  return `<w:pgMar${attributes.join('')}/>`;
}

/** A section's properties: its regions' parts, its page size, orientation and margins. */
export function sectionProperties(
  scope: Pick<SectionScope, 'page' | 'reserved'>,
  writing: SectionWriting = {},
): string {
  const { page } = scope;
  const parts = writing.parts ?? {};
  const { width, height } = pageSize(page);
  const landscape = page.orientation === 'landscape';
  return [
    '<w:sectPr>',
    parts.header ? `<w:headerReference w:type="default" r:id="${parts.header}"/>` : '',
    parts.footer ? `<w:footerReference w:type="default" r:id="${parts.footer}"/>` : '',
    `<w:pgSz w:w="${String(width)}" w:h="${String(height)}"${landscape ? ' w:orient="landscape"' : ''}/>`,
    pageMargins(scope),
    writing.direction === 'rtl' ? '<w:bidi/>' : '',
    '</w:sectPr>',
  ].join('');
}

/**
 * The body's paragraphs with a section's properties in its last paragraph, as Word ends every
 * section but the last; a section that ends in a table or holds nothing gets an empty paragraph.
 */
export function endSection(body: string, properties: string): string {
  const last = body.lastIndexOf('<w:p>');
  const closes = body.endsWith('</w:p>') && last >= 0 && !body.slice(last).includes('<w:tbl>');
  if (!closes) return `${body}<w:p><w:pPr>${properties}</w:pPr></w:p>`;
  const paragraph = body.slice(last);
  const withProperties = paragraph.startsWith('<w:p><w:pPr>')
    ? paragraph.replace(/<\/w:pPr>/, `${properties}</w:pPr>`)
    : paragraph.replace('<w:p>', `<w:p><w:pPr>${properties}</w:pPr>`);
  return body.slice(0, last) + withProperties;
}
