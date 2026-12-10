// The numbers block geometry lays blocks out with: the template scope's own (list indentation and
// spacing, cell padding and borders, caption placement, the paragraph spacing objects take) and
// the template's block numbers (a quote's spacing, a code box's padding, a layout section's gap),
// which the template also states to the stylesheet (`block-numbers.ts`, DOCE-PAGINATION-10.9).

import type {
  TemplateFile,
  TemplateSection,
  TemplateStyles,
} from '../../model/format/template-format.js';
import {
  type BlockNumbers,
  blockPixels,
  templateBlockNumbers,
} from '../../model/templates/block-numbers.js';
import {
  getTemplatePageMetrics,
  regionMaxHeight,
  templateScopeStyles,
} from '../../model/templates/template-properties.js';
import { TEMPLATE_PARAGRAPH_SIZE } from '../../model/templates/template-property-values.js';
import {
  resolveFootnoteSettings,
  resolveRegionHeight,
  resolveRegionSpacing,
} from '../../model/templates/template-scopes.js';
import { findTemplateSection } from '../../model/templates/template-sections.js';
import {
  resolveContentsList,
  type ResolvedContentsList,
} from '../../model/templates/template-settings.js';
import { resolveLength, resolveSize } from '../template-lengths.js';

/** A template scope's block geometry numbers, in CSS pixels. */
export interface BlockMetrics {
  /** The paragraph's font size, which a list's `em` lengths are counted in. */
  readonly em: number;
  /** The paragraph's bottom spacing, which tables and figures take below them. */
  readonly paragraphAfter: number;
  readonly list: { readonly indent: number; readonly before: number; readonly after: number };
  readonly quote: { readonly indent: number; readonly before: number; readonly after: number };
  readonly rule: { readonly height: number; readonly before: number; readonly after: number };
  readonly table: {
    readonly cellPadding: number;
    readonly border: number;
    readonly captionPadding: number;
  };
  readonly code: {
    /** The box's padding around a captioned code block, which holds the code's own. */
    readonly padding: number;
    /** The space and rule between a code caption and its code. */
    readonly captionGap: number;
    readonly captionRule: number;
  };
  readonly math: { readonly before: number; readonly after: number };
  readonly layout: {
    readonly gap: number;
    readonly after: number;
    readonly columnPadding: number;
    readonly columnBorder: number;
  };
  /** A page header's and footer's least height and the space between it and the content. */
  readonly header: RegionMetrics;
  readonly footer: RegionMetrics;
  /**
   * The height of a page's content between its header's and footer's least room, which no figure
   * outgrows (DOCE-PAGINATION-10.4); infinite for a page of no size.
   */
  readonly pageBody: number;
  readonly footnotes: {
    /** The separator line above the footnote area; 0 when the template switches it off. */
    readonly separator: number;
    /** The space between the separator and the first entry. */
    readonly spacing: number;
    /** The space between entries. */
    readonly entrySpacing: number;
  };
  /** A kind of list of contents' settings in the scope. */
  readonly contents: (kind: string) => ResolvedContentsList;
}

/** A page region's numbers. */
interface RegionMetrics {
  readonly minHeight: number;
  /**
   * The most its content takes, a third of the height between the page's top and bottom margins
   * (`regionMaxHeight`): what is beyond it is cut off, unless the template's own height is more.
   */
  readonly maxHeight: number;
  readonly gap: number;
}

/** Page-region geometry that a stored section can override independently of its text styles. */
export type PageRegionMetrics = Pick<BlockMetrics, 'header' | 'footer' | 'pageBody'>;

const DEFAULT_FOOTNOTE_SIZE = 10;
const DEFAULT_LIST_INDENT = '24pt';
const DEFAULT_CELL_PADDING = '4px';
const DEFAULT_BORDER = '1px';

// A template length in CSS pixels, in a form the stylesheet is given (`resolveLength`), `em` at
// `em`, the font size of the element the stylesheet sets it on; the fallback for any other form.
function pixels<L>(length: L, fallback = '0px', em = TEMPLATE_PARAGRAPH_SIZE): number {
  return resolveLength(length, em) ?? resolveLength(fallback, em) ?? 0;
}

// The numbers of objects whose look the template sets by its object styles.
function objectNumbers(
  styles: TemplateStyles,
  { sheet, em }: { sheet: (name: keyof BlockNumbers) => number; em: number },
) {
  return {
    table: {
      cellPadding: pixels(styles.table?.cellPadding, DEFAULT_CELL_PADDING, em),
      border: pixels(styles.table?.border?.width, DEFAULT_BORDER, em),
      captionPadding: sheet('tableCaptionPadding'),
    },
    code: {
      padding: sheet('codePadding'),
      captionGap: sheet('codeCaptionGap'),
      captionRule: sheet('codeCaptionRule'),
    },
    math: { before: sheet('equationSpacing'), after: sheet('equationSpacing') },
    layout: {
      gap: sheet('columnsGap'),
      after: sheet('columnsAfter'),
      columnPadding: sheet('columnPadding'),
      columnBorder: sheet('columnBorder'),
    },
  };
}

/** The header and footer rooms and the page height their minimums leave for body figures. */
export function pageRegionMetrics(
  template: TemplateFile,
  section: TemplateSection | null,
): PageRegionMetrics {
  const { height, margins } = getTemplatePageMetrics(template, section);
  const maxHeight = regionMaxHeight(height - margins.top - margins.bottom);
  const region = (name: 'header' | 'footer'): RegionMetrics => ({
    minHeight: pixels(resolveRegionHeight(template, section, name)),
    maxHeight,
    gap: pixels(resolveRegionSpacing(template, section, name)),
  });
  const header = region('header');
  const footer = region('footer');
  const regions = header.minHeight + header.gap + footer.minHeight + footer.gap;
  return {
    header,
    footer,
    pageBody: height ? height - margins.top - margins.bottom - regions : Infinity,
  };
}

// The numbers of a page's footnote area, its lengths in em at its text size.
function footnoteNumbers(template: TemplateFile, section: TemplateSection | null, em: number) {
  const footnotes = resolveFootnoteSettings(template, section);
  const size = resolveSize(footnotes.text.size, em) ?? DEFAULT_FOOTNOTE_SIZE;
  const inArea = (length: string) => pixels(length, '0px', size);
  return {
    separator: footnotes.separator.enabled ? inArea(footnotes.separator.thickness) : 0,
    spacing: inArea(footnotes.spacingToContent),
    entrySpacing: inArea(footnotes.entrySpacing),
  };
}

/**
 * A template scope's block geometry numbers: a section's over the template's, by its name, its
 * `em` lengths in the scope's paragraph size, which the page content's text is set in.
 */
export function blockMetrics(template: TemplateFile, scope: string | null = null): BlockMetrics {
  const section = findTemplateSection(template, scope);
  const styles = templateScopeStyles(template, section);
  // The page content's font size, which the paragraph's sets, as the stylesheet's em is: unsnapped.
  const em =
    resolveSize(styles.paragraph?.size, TEMPLATE_PARAGRAPH_SIZE) ?? TEMPLATE_PARAGRAPH_SIZE;
  const numbers = templateBlockNumbers(styles);
  const sheet = (name: keyof BlockNumbers) => blockPixels(numbers[name], em);
  return {
    em,
    paragraphAfter: pixels(styles.paragraph?.spaceAfter, '0px', em),
    list: {
      indent: pixels(styles.list?.indentation, DEFAULT_LIST_INDENT, em),
      before: pixels(styles.list?.spaceBefore, '0px', em),
      after: pixels(styles.list?.spaceAfter, '0px', em),
    },
    quote: {
      indent: sheet('quoteIndent'),
      before: sheet('quoteSpacing'),
      after: sheet('quoteSpacing'),
    },
    rule: {
      height: sheet('ruleHeight'),
      before: sheet('ruleSpacing'),
      after: sheet('ruleSpacing'),
    },
    ...objectNumbers(styles, { sheet, em }),
    ...pageRegionMetrics(template, section),
    footnotes: footnoteNumbers(template, section, em),
    contents: (kind) => resolveContentsList(styles.contents, kind),
  };
}
