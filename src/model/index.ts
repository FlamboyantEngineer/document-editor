// The document model: the schema and the helpers that read and write stored documents. It reads no
// DOM when it loads, so a server imports it to read, write and check the documents the editor makes.

export * from './contents/document-catalog.js';
export * from './document-values.js';
export * from './document-words.js';
export * from './format/index.js';
export type { AbbreviationReferenceAttrs, GlossaryEntry } from './glossary.js';
export {
  ABBREVIATION_CACHE_REFRESH_META,
  abbreviationDisplayText,
  abbreviationTargetId,
  abbreviationTooltip,
  compareAbbreviations,
  isGlossaryEntryId,
  normalizeGlossaryInput,
  prefillAbbreviation,
} from './glossary.js';
export { scaleColumns } from './layout/column-widths.js';
export * from './layout/layout-sections.js';
export { fitStoredTables } from './layout/stored-table-widths.js';
export { codeLanguageOfUrl, parseCodeLines, sliceCodeLines } from './linked-code.js';
export type { CaptionPlacement } from './numbering/caption-placement.js';
export {
  buildCaptionPlacementVariables,
  resolveCaptionPlacement,
} from './numbering/caption-placement.js';
export type {
  CounterContent,
  NumberingAffixes,
  ObjectCounterOptions,
  ParagraphNumberingConfig,
} from './numbering/document-numbering.js';
export {
  buildDisabledNumberingStyle,
  buildHeadingCounterContent,
  buildObjectCounterContent,
  buildParagraphCounterContent,
  escapeCssContent,
  resolveObjectContextHeadingToken,
  resolveParagraphNumberingConfig,
  shouldInsertPrefixSeparator,
} from './numbering/document-numbering.js';
export type {
  CounterStyle,
  NumberingStyleConfig,
  NumberingStyleLevel,
} from './numbering/numbering-format.js';
export {
  canOmitObjectContextLevel,
  DOCUMENT_COUNTER_STYLE_CSS,
  formatCounterValue,
  formatRoman,
  OBJECT_CONTEXT_COUNTER_STYLE_CSS,
  parseNumberingStyle,
  parseRoman,
  resolveCounterStyleToken,
  resolveCssCounterStyleToken,
  resolveObjectContextCounterStyle,
  resolveObjectContextSeparatorCounterStyle,
  ROMAN_COUNTER_STYLE_CSS,
} from './numbering/numbering-format.js';
export * from './numbering/numbering-text.js';
export type { ParagraphLevelStyle, ParagraphNumberPlace } from './numbering/paragraph-numbering.js';
export {
  advanceParagraphCounters,
  hasParagraphNumberingContent,
  hasParagraphNumberingText,
  numbersParagraphs,
  paragraphNumberingIndentationStyle,
  paragraphNumberWidth,
  resolveParagraphLevelStyle,
} from './numbering/paragraph-numbering.js';
export { planCodeSplit, splitCode, splitLinkedCode } from './pagination/code-split.js';
export * from './pagination/container-split.js';
export * from './pagination/contents-split.js';
export { DELETED_COPY_ID, isDeletedCopy } from './pagination/deleted-copies.js';
export type { BlockRun, FragmentRule, FragmentRules } from './pagination/fragments.js';
export {
  continuesFragment,
  FRAGMENT_RULES,
  isFragment,
  joinAt,
  joinBlocks,
  joinFragments,
  makeWhole,
} from './pagination/fragments.js';
export { splitLayoutSection } from './pagination/layout-section-split.js';
export type {
  BlockMeasurement,
  LayoutBlock,
  LayoutRule,
  LayoutRuleOptions,
  LayoutRules,
  PageHeight,
  PageLayoutOptions,
  RuleSize,
  SizeInput,
  SizeText,
  SizeTextOptions,
  SplitBlock,
  SplitContext,
} from './pagination/page-layout.js';
export {
  createLayoutRules,
  headingLevel,
  LAYOUT_RULES,
  layoutNextPage,
  layoutPages,
  stackedHeight,
} from './pagination/page-layout.js';
export type { ProjectionOptions, SectionPages } from './pagination/page-projection.js';
export { projectDocument } from './pagination/page-projection.js';
export { contentSlice } from './pagination/page-slice.js';
export type { PageJoinOptions } from './pagination/page-transform.js';
export { joinDocumentPages, joinSectionPages } from './pagination/page-transform.js';
export { repaginate, sameStructure } from './pagination/repaginate.js';
export { SIGNATURE_DRAWING, signatureSize } from './pagination/signature-size.js';
export { isHeaderRow, leadingHeaderRows } from './pagination/table-headers.js';
export { splitTableWith } from './pagination/table-split.js';
export type {
  TextMeasure,
  TextMeasurement,
  TextSplitInput,
  TextSplitPlan,
} from './pagination/text-split.js';
export {
  contentText,
  MINIMUM_SPLIT_LINES,
  planParagraphSplit,
  splitParagraph,
  splitParagraphWith,
  splitTextNode,
} from './pagination/text-split.js';
export type {
  FormatReferenceInput,
  ReferenceBaseline,
  ReferenceTargetBaseline,
  StructuredRevision,
} from './reference-format.js';
export {
  EXTERNAL_DOCUMENT_REFERENCE_TYPE,
  formatReference,
  normalizeStructuredRevision,
  readReferenceBaseline,
  REFERENCE_TARGET_KINDS,
  referenceBaselineOf,
  referenceFormatError,
  referenceFormatKey,
  referenceFormatKeyForMark,
  referenceFormatKeys,
} from './reference-format.js';
export {
  LAYOUT_COLUMN_NODE,
  LAYOUT_NODE_GROUP,
  LAYOUT_SECTION_NODE,
} from './schema/block-layout-nodes.js';
export type { FormatCaptionLineTextOptions } from './schema/caption-text.js';
export {
  deriveLinkedCodeBlockCaption,
  formatCaptionLineText,
  linkedCodeCaptionOf,
  normalizeCaptionContinuedSuffix,
  normalizeCaptionText,
} from './schema/caption-text.js';
export { BLOCK_GROUP, TASK_BOX_CLASS } from './schema/core-nodes.js';
export type { DocumentKitOptions } from './schema/document-schema.js';
export {
  createDocumentKit,
  createDocumentSchema,
  createDocumentSchemaExtensions,
} from './schema/document-schema.js';
export * from './schema/document-structure.js';
export type { DomAttributes } from './schema/dom-attributes.js';
export {
  appendContributorAttrs,
  CODE_BLOCK_CONTINUED_ATTR,
  CODE_CAPTION_TEXT_ATTR,
  CODE_LINE_START_ATTR,
  DATA_AI_SESSION_ATTR,
  DATA_CONTRIBUTOR_ATTR,
  DATA_ID_ATTR,
  EMPTY_AI_SESSION,
  ORPHANED_LIST_CONTINUATION_ATTR,
  PARAGRAPH_LEVEL_ATTR,
  readContributorAuthorAttr,
  SPLIT_PART_INDEX_ATTR,
  SUGGESTION_SPLIT_ID_ATTR,
  SUGGESTION_SPLIT_KIND_ATTR,
  TABLE_BORDER_1PX_CLASS,
  TABLE_BORDER_CLASSES,
  TABLE_BORDER_NONE_CLASS,
  TABLE_CAPTION_TEXT_ATTR,
} from './schema/dom-attributes.js';
export type { IdentityAttribute, IdentityAttributeCopy } from './schema/element-attributes.js';
export {
  MAX_PARAGRAPH_LEVEL,
  normalizeParagraphLevel,
  paragraphLevelOf,
  withElementOutput,
} from './schema/element-attributes.js';
export { EMBED_NODE, INLINE_EMBED_NODE, isEmbed, isInlineEmbed } from './schema/embed-nodes.js';
export { mentionPresentation } from './schema/inline-atom-nodes.js';
export type { DocumentLayoutPreset, DocumentLayoutPresetId } from './schema/layout-presets.js';
export {
  DEFAULT_DOCUMENT_LAYOUT_PRESET,
  DOCUMENT_LAYOUT_PRESETS,
  findDocumentLayoutPreset,
  normalizeDocumentLayoutPresetId,
} from './schema/layout-presets.js';
export * from './schema/mark-order.js';
export { DOCUMENT_MARK_ORDER, DOCUMENT_NODE_ORDER } from './schema/node-order.js';
export type { ObjectLayout } from './schema/object-layout.js';
export {
  OBJECT_LAYOUT_OPTIONS,
  objectLayoutCss,
  objectLayoutOf,
  objectLayoutStyle,
  parseObjectLayout,
  tableCaptionLineStyle,
  tableObjectColumnWidths,
  tableObjectLayoutStyle,
} from './schema/object-layout.js';
export type { DocumentSchemaOptions, ResolvedSchemaOptions } from './schema/schema-options.js';
export { resolveSchemaOptions } from './schema/schema-options.js';
export type { ScriptProvenance, ScriptSignature } from './schema/script-nodes.js';
export * from './signature-vector.js';
export { BASE_TEMPLATE, BASE_TEMPLATE_ID } from './templates/base-template.js';
export { setPageRegions } from './templates/page-regions.js';
export * from './templates/template-content.js';
export * from './templates/template-css-values.js';
export * from './templates/template-numbering.js';
export * from './templates/template-parts.js';
export * from './templates/template-preview.js';
export type {
  ContentsListProperties,
  CustomProperties,
  FontStacks,
  PageMetrics,
  TemplatePropertiesOptions,
} from './templates/template-properties.js';
export {
  contentsListProperties,
  customStyleProperties,
  templatePageMetrics,
  templateProperties,
  templateScopeStyles,
  textStyleProperties,
} from './templates/template-properties.js';
export type { ResolvedFootnoteSettings } from './templates/template-scopes.js';
export {
  buildCaptionCssVarEntries,
  buildFootnoteCssVarEntries,
  resolveFootnoteSettings,
  resolveRegionSpacing,
  sectionRestartsNumbering,
} from './templates/template-scopes.js';
export type {
  ComposeDocumentOptions,
  CreateDocumentOptions,
} from './templates/template-sections.js';
export {
  composeDocumentFile,
  createDocumentFile,
  findAppendixSection,
  findTemplateSection,
  requiredTemplateSections,
} from './templates/template-sections.js';
export * from './templates/template-settings.js';
