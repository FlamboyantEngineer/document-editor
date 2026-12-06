// The stored formats: documents and templates, their reading, writing, checking and upgrades, and
// the formats they are exported to. The model's barrel re-exports this one whole.

export { isDocumentFile } from './document-file-shape.js';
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
export type { DocumentFormatError } from './document-format-convert.js';
export {
  isDocumentFormatError,
  readDocumentFile,
  readStoredContent,
} from './document-format-convert.js';
export type { StoredIdOptions, StoredIdProblem } from './document-format-ids.js';
export { assignStoredIds, checkStoredIds, copyDocumentFile } from './document-format-ids.js';
export type { DocumentWriteOptions } from './document-format-write.js';
export { writeDocumentFile, writeStoredContent } from './document-format-write.js';
export type {
  DocxImage,
  DocxImages,
  DocxOptions,
  WordCommentEntry,
  WordCommentOptions,
  WordCommentThread,
} from './docx.js';
export { writeDocx } from './docx.js';
export type { StoredFile } from './format-upgrade.js';
export { isStoredFile, upgradeDocumentFile, upgradeTemplateFile } from './format-upgrade.js';
export {
  cleanWordHtml,
  isWordHtml,
  readHtml,
  readHtmlContent,
  writeHtml,
  writeHtmlContent,
} from './html.js';
export type { LeftOutNode, SuggestionsMode } from './left-out.js';
export { isLeftOut, keepAcceptedContent } from './left-out.js';
export type {
  FrontMatterValue,
  MarkdownComment,
  MarkdownOptions,
  MarkdownThread,
  PersonName,
} from './markdown.js';
export { writeMarkdown } from './markdown.js';
export type {
  BlockNumberSettings,
  CaptionedObjectSettings,
  CaptionSettings,
  ChangeBarSettings,
  CodeBlockSettings,
  Color,
  ContentsKindSettings,
  ContentsLeader,
  ContentsLevelSettings,
  ContentsListSettings,
  ContentsSettings,
  EquationSettings,
  FigureSettings,
  FontSettings,
  FootnoteSettings,
  HeadingSettings,
  Length,
  ListSettings,
  NumberingSettings,
  PageSettings,
  PageSizeName,
  ParagraphLevelSettings,
  ParagraphSettings,
  ReferenceSettings,
  RegionSettings,
  Sides,
  TableSettings,
  TemplateFile,
  TemplatePin,
  TemplateSection,
  TemplateStyles,
  TextAlignment,
  TextSettings,
} from './template-format.js';
export { TEMPLATE_FORMAT_VERSION } from './template-format.js';
export type {
  AsyncTemplateLoader,
  LoadedTemplate,
  TemplateLoader,
  TemplateResolutionOptions,
} from './template-format-resolve.js';
export {
  hasTemplateParentCycle,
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
  isNumberingFormat,
  isTemplateBullet,
  isTemplateLength,
  isTemplateSize,
} from './template-format-values.js';
export type { WriterAsset, WriterValues } from './writer-values.js';
export { getAssetAddress, getVariableText, getVariableValue } from './writer-values.js';
export type { ZipEntry } from './zip.js';
export { writeZip } from './zip.js';
