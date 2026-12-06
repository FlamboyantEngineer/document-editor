// The stored formats: documents and templates, their reading, writing, checking and upgrades, and
// the formats they are exported to. The model's barrel re-exports this one whole.

export * from './document-file-shape.js';
export type {
  DocumentFile,
  DocumentRead,
  DocumentReadOptions,
  DocumentReadPolicy,
  DocumentReadProblem,
  StoredContent,
  StoredMark,
  StoredNode,
  StoredSection,
  StoredTypeMapping,
} from './document-format.js';
export {
  DOCUMENT_FORMAT_VERSION,
  STORED_MARK_TYPES,
  STORED_NODE_TYPES,
} from './document-format.js';
export * from './document-format-convert.js';
export * from './document-format-ids.js';
export * from './document-format-write.js';
export type {
  DocxImage,
  DocxImages,
  DocxOptions,
  WordCommentEntry,
  WordCommentOptions,
  WordCommentThread,
} from './docx.js';
export { writeDocx } from './docx.js';
export * from './format-upgrade.js';
export {
  cleanWordHtml,
  isWordHtml,
  readHtml,
  readHtmlContent,
  writeHtml,
  writeHtmlContent,
} from './html.js';
export type { LeftOutNode, SuggestionsMode } from './left-out.js';
export { isLeftOut, keptContent } from './left-out.js';
export type {
  FrontMatterValue,
  MarkdownComment,
  MarkdownOptions,
  MarkdownThread,
  PersonName,
} from './markdown.js';
export { writeMarkdown } from './markdown.js';
export type { MarkdownRead, MarkdownReadOptions } from './markdown-read.js';
export { readMarkdown } from './markdown-read.js';
export type * from './template-format.js';
export { TEMPLATE_FORMAT_VERSION } from './template-format.js';
export type {
  AsyncTemplateLoader,
  LoadedTemplate,
  TemplateLoader,
  TemplateParentLoader,
  TemplateResolutionOptions,
} from './template-format-resolve.js';
export {
  hasTemplateParentCycle,
  hasTemplateParentCycleAsync,
  mergeTemplateFiles,
  mergeTemplateSettings,
  resolveSectionRegion,
  resolveTemplateFile,
  resolveTemplateFileAsync,
} from './template-format-resolve.js';
export type { SettingShape } from './template-format-shape.js';
export { TEMPLATE_SHAPE } from './template-format-shape.js';
export type { TemplateValidationOptions } from './template-format-validate.js';
export { isTemplateFile, validateTemplateFile } from './template-format-validate.js';
export {
  CUSTOM_STYLE_NAME,
  isBulletKeyword,
  isNumberingFormat,
  isTemplateBullet,
  isTemplateColor,
  isTemplateLength,
  isTemplateLineHeight,
  isTemplateSize,
  isTemplateWeight,
} from './template-format-values.js';
export type { WriterAsset, WriterValues } from './writer-values.js';
export { assetAddress, variableText, variableValue } from './writer-values.js';
export type { ZipEntry } from './zip.js';
export { writeZip } from './zip.js';
