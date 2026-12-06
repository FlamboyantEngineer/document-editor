// The regression documents the pagination scenario labs lay out, taken from the library's
// regression set (`test/fixtures/documents/`), each with its template resolved through the set's
// templates on top of the base template.

import { keysOf } from '../../../src/components/keys-of.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  type DocumentFile,
  isTemplateFile,
  resolveTemplateFile,
  type TemplateFile,
} from '../../../src/model/index.js';
import { isString } from '../../../src/utils/value-guards.js';
import authorship from '../../../test/fixtures/documents/authorship.json' with { type: 'json' };
import blockNumbers from '../../../test/fixtures/documents/block-numbers.json' with { type: 'json' };
import blockquotes from '../../../test/fixtures/documents/blockquotes.json' with { type: 'json' };
import captionNumbering from '../../../test/fixtures/documents/caption-numbering.json' with { type: 'json' };
import codeBlockStress from '../../../test/fixtures/documents/code-block-stress.json' with { type: 'json' };
import codeBlocks from '../../../test/fixtures/documents/code-blocks.json' with { type: 'json' };
import columns from '../../../test/fixtures/documents/columns.json' with { type: 'json' };
import commentsAndSuggestions from '../../../test/fixtures/documents/comments-and-suggestions.json' with { type: 'json' };
import contentsLists from '../../../test/fixtures/documents/contents-lists.json' with { type: 'json' };
import crossReferences from '../../../test/fixtures/documents/cross-references.json' with { type: 'json' };
import customStylesInContainers from '../../../test/fixtures/documents/custom-styles-in-containers.json' with { type: 'json' };
import emptySections from '../../../test/fixtures/documents/empty-sections.json' with { type: 'json' };
import figures from '../../../test/fixtures/documents/figures.json' with { type: 'json' };
import footnoteHeavy from '../../../test/fixtures/documents/footnote-heavy.json' with { type: 'json' };
import footnoteNumbersPerPage from '../../../test/fixtures/documents/footnote-numbers-per-page.json' with { type: 'json' };
import footnotesInStructures from '../../../test/fixtures/documents/footnotes-in-structures.json' with { type: 'json' };
import headingKeepWithNext from '../../../test/fixtures/documents/heading-keep-with-next.json' with { type: 'json' };
import headingsAllLevels from '../../../test/fixtures/documents/headings-all-levels.json' with { type: 'json' };
import inlineCodeLines from '../../../test/fixtures/documents/inline-code-lines.json' with { type: 'json' };
import inlineGeometry from '../../../test/fixtures/documents/inline-geometry.json' with { type: 'json' };
import inlineImages from '../../../test/fixtures/documents/inline-images.json' with { type: 'json' };
import inlineLineEnds from '../../../test/fixtures/documents/inline-line-ends.json' with { type: 'json' };
import inlineLongValues from '../../../test/fixtures/documents/inline-long-values.json' with { type: 'json' };
import inlineMarks from '../../../test/fixtures/documents/inline-marks.json' with { type: 'json' };
import inlineWideNodes from '../../../test/fixtures/documents/inline-wide-nodes.json' with { type: 'json' };
import lineBreaksAndWritingSystems from '../../../test/fixtures/documents/line-breaks-and-writing-systems.json' with { type: 'json' };
import linkedCode from '../../../test/fixtures/documents/linked-code.json' with { type: 'json' };
import listMarkerSizes from '../../../test/fixtures/documents/list-marker-sizes.json' with { type: 'json' };
import listSplitStress from '../../../test/fixtures/documents/list-split-stress.json' with { type: 'json' };
import lockedSections from '../../../test/fixtures/documents/locked-sections.json' with { type: 'json' };
import lockedSectionsOptionalLeftOut from '../../../test/fixtures/documents/locked-sections-optional-left-out.json' with { type: 'json' };
import longBulletList from '../../../test/fixtures/documents/long-bullet-list-with-nesting.json' with { type: 'json' };
import longMixed from '../../../test/fixtures/documents/long-mixed.json' with { type: 'json' };
import longOrderedList from '../../../test/fixtures/documents/long-ordered-list.json' with { type: 'json' };
import math from '../../../test/fixtures/documents/math.json' with { type: 'json' };
import minimalParagraph from '../../../test/fixtures/documents/minimal-paragraph.json' with { type: 'json' };
import mixedGeometry from '../../../test/fixtures/documents/mixed-geometry.json' with { type: 'json' };
import mixedGeometryRepeated from '../../../test/fixtures/documents/mixed-geometry-repeated-sections.json' with { type: 'json' };
import nestedLists from '../../../test/fixtures/documents/nested-lists.json' with { type: 'json' };
import nestedListsContinued from '../../../test/fixtures/documents/nested-lists-continued.json' with { type: 'json' };
import oversizedBlocks from '../../../test/fixtures/documents/oversized-blocks.json' with { type: 'json' };
import pageBreaksAndRules from '../../../test/fixtures/documents/page-breaks-and-rules.json' with { type: 'json' };
import pageEdgeMargins from '../../../test/fixtures/documents/page-edge-margins.json' with { type: 'json' };
import paragraphLevelsAndStyles from '../../../test/fixtures/documents/paragraph-levels-and-styles.json' with { type: 'json' };
import peopleAndAbbreviations from '../../../test/fixtures/documents/people-and-abbreviations.json' with { type: 'json' };
import regionsAndFootnotes from '../../../test/fixtures/documents/regions-and-footnotes.json' with { type: 'json' };
import romanAndAlpha from '../../../test/fixtures/documents/roman-and-alpha-numbering.json' with { type: 'json' };
import romanCoverage from '../../../test/fixtures/documents/roman-numbering-coverage.json' with { type: 'json' };
import romanStress from '../../../test/fixtures/documents/roman-numbering-stress.json' with { type: 'json' };
import scripts from '../../../test/fixtures/documents/scripts.json' with { type: 'json' };
import sectionSettings from '../../../test/fixtures/documents/section-settings.json' with { type: 'json' };
import splitCodeEnds from '../../../test/fixtures/documents/split-code-ends.json' with { type: 'json' };
import tableBothHeaderModes from '../../../test/fixtures/documents/table-both-header-modes.json' with { type: 'json' };
import tableLongHeaderless from '../../../test/fixtures/documents/table-long-headerless.json' with { type: 'json' };
import tableLongRepeated from '../../../test/fixtures/documents/table-long-repeated-header.json' with { type: 'json' };
import tableLongSingle from '../../../test/fixtures/documents/table-long-single-header.json' with { type: 'json' };
import tableMergedCells from '../../../test/fixtures/documents/table-merged-cells.json' with { type: 'json' };
import tableRichCells from '../../../test/fixtures/documents/table-rich-cells.json' with { type: 'json' };
import tableSimple from '../../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import tableWide from '../../../test/fixtures/documents/table-wide.json' with { type: 'json' };
import templateBlocksAndVariables from '../../../test/fixtures/documents/template-blocks-and-variables.json' with { type: 'json' };
import regressionBase from '../../../test/fixtures/documents/templates/regression-base.json' with { type: 'json' };
import regressionBlocks from '../../../test/fixtures/documents/templates/regression-blocks.json' with { type: 'json' };
import regressionCaptions from '../../../test/fixtures/documents/templates/regression-captions.json' with { type: 'json' };
import regressionCodeLines from '../../../test/fixtures/documents/templates/regression-code-lines.json' with { type: 'json' };
import regressionEdges from '../../../test/fixtures/documents/templates/regression-edges.json' with { type: 'json' };
import regressionFootnotes from '../../../test/fixtures/documents/templates/regression-footnotes.json' with { type: 'json' };
import regressionInline from '../../../test/fixtures/documents/templates/regression-inline.json' with { type: 'json' };
import regressionLocked from '../../../test/fixtures/documents/templates/regression-locked.json' with { type: 'json' };
import regressionLongValues from '../../../test/fixtures/documents/templates/regression-long-values.json' with { type: 'json' };
import regressionMixedGeometry from '../../../test/fixtures/documents/templates/regression-mixed-geometry.json' with { type: 'json' };
import regressionMonospace from '../../../test/fixtures/documents/templates/regression-monospace.json' with { type: 'json' };
import regressionNumbering from '../../../test/fixtures/documents/templates/regression-numbering.json' with { type: 'json' };
import regressionRegions from '../../../test/fixtures/documents/templates/regression-regions.json' with { type: 'json' };
import regressionRoman from '../../../test/fixtures/documents/templates/regression-roman.json' with { type: 'json' };
import regressionSplitCode from '../../../test/fixtures/documents/templates/regression-split-code.json' with { type: 'json' };
import regressionTables from '../../../test/fixtures/documents/templates/regression-tables.json' with { type: 'json' };
import regressionWideNodes from '../../../test/fixtures/documents/templates/regression-wide-nodes.json' with { type: 'json' };
import unnamedSections from '../../../test/fixtures/documents/unnamed-sections.json' with { type: 'json' };
import { isDocumentFile } from '../../../test/stored-files.js';

/** The regression documents the labs show, by their name in the set. */
export const REGRESSION_DOCUMENTS = {
  authorship,
  'block-numbers': blockNumbers,
  blockquotes,
  'caption-numbering': captionNumbering,
  'code-block-stress': codeBlockStress,
  'code-blocks': codeBlocks,
  columns,
  'comments-and-suggestions': commentsAndSuggestions,
  'contents-lists': contentsLists,
  'cross-references': crossReferences,
  'custom-styles-in-containers': customStylesInContainers,
  'empty-sections': emptySections,
  figures,
  'footnote-heavy': footnoteHeavy,
  'footnote-numbers-per-page': footnoteNumbersPerPage,
  'footnotes-in-structures': footnotesInStructures,
  'heading-keep-with-next': headingKeepWithNext,
  'headings-all-levels': headingsAllLevels,
  'inline-geometry': inlineGeometry,
  'inline-images': inlineImages,
  'inline-code-lines': inlineCodeLines,
  'inline-line-ends': inlineLineEnds,
  'inline-long-values': inlineLongValues,
  'inline-marks': inlineMarks,
  'inline-wide-nodes': inlineWideNodes,
  'line-breaks-and-writing-systems': lineBreaksAndWritingSystems,
  'linked-code': linkedCode,
  'list-marker-sizes': listMarkerSizes,
  'list-split-stress': listSplitStress,
  'locked-sections-optional-left-out': lockedSectionsOptionalLeftOut,
  'locked-sections': lockedSections,
  'long-bullet-list-with-nesting': longBulletList,
  'long-mixed': longMixed,
  'long-ordered-list': longOrderedList,
  math,
  'minimal-paragraph': minimalParagraph,
  'mixed-geometry': mixedGeometry,
  'mixed-geometry-repeated-sections': mixedGeometryRepeated,
  'nested-lists': nestedLists,
  'nested-lists-continued': nestedListsContinued,
  'oversized-blocks': oversizedBlocks,
  'page-breaks-and-rules': pageBreaksAndRules,
  'page-edge-margins': pageEdgeMargins,
  'paragraph-levels-and-styles': paragraphLevelsAndStyles,
  'people-and-abbreviations': peopleAndAbbreviations,
  'regions-and-footnotes': regionsAndFootnotes,
  'roman-and-alpha-numbering': romanAndAlpha,
  'roman-numbering-coverage': romanCoverage,
  'roman-numbering-stress': romanStress,
  scripts,
  'section-settings': sectionSettings,
  'split-code-ends': splitCodeEnds,
  'table-both-header-modes': tableBothHeaderModes,
  'table-long-headerless': tableLongHeaderless,
  'table-long-repeated-header': tableLongRepeated,
  'table-long-single-header': tableLongSingle,
  'table-merged-cells': tableMergedCells,
  'table-rich-cells': tableRichCells,
  'table-simple': tableSimple,
  'table-wide': tableWide,
  'template-blocks-and-variables': templateBlocksAndVariables,
  'unnamed-sections': unnamedSections,
} as const;

/** A regression document's name in the set. */
export type RegressionDocumentName = keyof typeof REGRESSION_DOCUMENTS;

/** Every regression document's name, in the order the documents are listed. */
export const REGRESSION_DOCUMENT_NAMES: readonly RegressionDocumentName[] =
  keysOf(REGRESSION_DOCUMENTS);

// A regression template as the stored template it is; a broken fixture fails loudly.
function readRegressionTemplate<V>(value: V): TemplateFile {
  if (!isTemplateFile(value)) throw new TypeError('A regression template is not a template file');
  return value;
}

const TEMPLATES = new Map<string, TemplateFile>([
  [BASE_TEMPLATE_ID, BASE_TEMPLATE],
  ...[
    regressionBase,
    regressionBlocks,
    regressionCaptions,
    regressionEdges,
    regressionFootnotes,
    regressionInline,
    regressionLocked,
    regressionLongValues,
    regressionMixedGeometry,
    regressionCodeLines,
    regressionMonospace,
    regressionNumbering,
    regressionRegions,
    regressionRoman,
    regressionSplitCode,
    regressionTables,
    regressionWideNodes,
  ].map((template) => [template.id, readRegressionTemplate(template)] as const),
]);

/** A template resolved over the regression set's templates and the base template. */
export function resolveRegressionTemplate(own: TemplateFile): TemplateFile {
  return resolveTemplateFile(own, {
    loadTemplate: (id) => TEMPLATES.get(id) ?? null,
    baseTemplateId: BASE_TEMPLATE_ID,
  });
}

/** A regression document and its resolved template. */
export interface RegressionDocument {
  readonly file: DocumentFile;
  readonly template: TemplateFile;
}

/** A regression document, by its name, and its resolved template. */
export function regressionDocument(name: RegressionDocumentName): RegressionDocument {
  const file = REGRESSION_DOCUMENTS[name];
  if (!isDocumentFile(file)) throw new TypeError(`${name} is not a stored document.`);
  const pin = file.template;
  const id = (isString(pin) ? pin : pin?.id) ?? BASE_TEMPLATE_ID;
  const own = TEMPLATES.get(id);
  if (!isTemplateFile(own)) throw new TypeError(`${id} is not a stored template.`);
  return { file, template: resolveRegressionTemplate(own) };
}
