// The templates part of the model's exports, re-exported whole by the model's index.

export { BASE_TEMPLATE, BASE_TEMPLATE_ID } from './base-template.js';
export { setPageRegions } from './page-regions.js';
export type { TemplateContentOptions, TemplateImageRef } from './template-content.js';
export {
  CONTENTS_TOKENS,
  expandContentsTokens,
  listTemplateImageErrors,
  listTemplateImageRefs,
  readTemplateContent,
} from './template-content.js';
export { lengthToCssPx, PAGE_SIZE_DIMENSIONS, resolveFontStack } from './template-css-values.js';
export type {
  NumberedObjectKind,
  ObjectNumbering,
  ResolvedNumbering,
} from './template-numbering.js';
export { DEFAULT_OBJECT_LABELS, resolveObjectNumbering } from './template-numbering.js';
export type { TemplatePart, TemplatePartChange } from './template-parts.js';
export { withEditableSections, withTemplatePart } from './template-parts.js';
export type {
  TemplatePartSection,
  TemplatePreviewOptions,
  TemplatePreviewText,
} from './template-preview.js';
export {
  createPreviousTemplatePreview,
  createTemplatePreview,
  listTemplatePartSections,
} from './template-preview.js';
export type {
  ContentsListProperties,
  CustomProperties,
  FontStacks,
  PageMetrics,
  TemplatePropertiesOptions,
} from './template-properties.js';
export {
  getContentsListProperties,
  getCustomStyleProperties,
  getTemplatePageMetrics,
  getTemplateProperties,
} from './template-properties.js';
export type { ResolvedFootnoteSettings } from './template-scopes.js';
export {
  buildCaptionCssVarEntries,
  buildFootnoteCssVarEntries,
  hasNumberingRestart,
  resolveFootnoteSettings,
  resolveRegionSpacing,
} from './template-scopes.js';
export { findTemplateSection, listRequiredTemplateSections } from './template-sections.js';
export type { ResolvedContentsLevel, ResolvedContentsList } from './template-settings.js';
export {
  getExtensionRecord,
  listMissingTemplateSettings,
  resolveContentsList,
} from './template-settings.js';
