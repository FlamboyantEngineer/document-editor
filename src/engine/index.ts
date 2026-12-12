// The editing runtime: commands and plugins an editor installs.

export type { CitationHref, PrintedCitation } from '../model/schema/reference-mark.js';
export {
  createViewOnlyInline,
  createViewOnlyNode,
  createViewOnlyWidget,
  VIEW_ONLY_ATTRIBUTE,
} from '../utils/view-only-decorations.js';
export type { AbbreviationDisplay, AbbreviationEntry } from './abbreviations.js';
export {
  insertAbbreviation,
  listAbbreviationAlternatives,
  listAbbreviationReadings,
  listDocumentAbbreviations,
  refreshAbbreviations,
  relinkAbbreviation,
  setAbbreviationDisplay,
  unlinkAbbreviation,
} from './abbreviations.js';
export {
  createAuthorship,
  type DocumentAuthor,
  hasUnattributedText,
  isAuthorshipShown,
  listDocumentAuthors,
  showAuthorship,
} from './authorship.js';
export { getAutomationActor } from './automation.js';
export { type AutomationDispatchResult, dispatchEdits } from './automation-dispatch.js';
export type { StreamOptions, TextStream } from './automation-stream.js';
export { streamText } from './automation-stream.js';
export { deleteObject, insertParagraphBesideObject } from './block-commands.js';
export { canInsertBlock } from './block-place.js';
export { setTextblockType } from './block-type.js';
export type { CaptionedObject } from './captions.js';
export { findCaptionedAt, findCaptionNode, setCaption, toggleCaption } from './captions.js';
export { getColorSlots, setColorSlots } from './color-slots.js';
export {
  createCommentAnchors,
  getActiveCommentThread,
  getCommentAnchors,
} from './comment-anchors.js';
export type { CommentDraft } from './comment-draft.js';
export {
  canStartComment,
  clearCommentDraft,
  commitCommentDraft,
  createCommentDraft,
  formatDraftQuote,
  startCommentDraft,
} from './comment-draft.js';
export type { AnchoredThread, ResolvedTarget, ThreadReconcileReport } from './comment-targets.js';
export {
  anchorThreads,
  describeCommentTarget,
  describeDraftTarget,
  listUnplacedThreads,
  reanchorThread,
  reconcileThreads,
  resolveCommentTarget,
} from './comment-targets.js';
export type { AnchorOptions, CommentAnchor, CommentRange, CommentState } from './comments.js';
export {
  addCommentAnchor,
  anchorCommentRanges,
  getSelectedText,
  getSelectionRanges,
  linkSuggestionThread,
  listCommentAnchors,
  removeCommentAnchor,
  setCommentState,
} from './comments.js';
export { getCompletionRequest, normalizeCompletion } from './completion-text.js';
export { clearCopiedIdentity } from './copied-identity.js';
export type { CustomStylesOptions } from './custom-styles.js';
export {
  createCustomStyles,
  findCustomStyleAt,
  listCustomStyleNames,
  setCustomStyle,
} from './custom-styles.js';
export type { DocumentEditingOptions } from './document-editing.js';
export {
  createDocumentEditing,
  createDocumentEditingExtension,
  createDocumentKeys,
} from './document-editing.js';
export type { DocumentSectionsOptions } from './document-sections.js';
export {
  createDocumentSections,
  insertDocumentSection,
  joinDocumentSectionBackward,
} from './document-sections.js';
export type { DocumentStatistics } from './document-statistics.js';
export { countDocumentWords, getDocumentStatistics } from './document-statistics.js';
export type { ValueRefresh, ValueSource } from './document-values.js';
export {
  createDocumentValues,
  listDocumentValueKeys,
  refreshDocumentValues,
} from './document-values.js';
export type { DynamicTemplatesOptions } from './dynamic-templates.js';
export { createDynamicTemplates } from './dynamic-templates.js';
export type { EditLockOptions, EditLockState, HistoryDirection } from './edit-lock.js';
export { createEditLock, isPositionLocked } from './edit-lock.js';
export { clearFormatting, insertPageBreak } from './editing-commands.js';
export * from './features.js';
export type {
  FootnoteNumbering,
  FootnoteNumbersOptions,
  NumberedFootnotePart,
} from './footnote-numbers.js';
export {
  createFootnoteNumbers,
  findFootnoteNumber,
  getUnpagedNumbering,
  numberFootnoteParts,
  renumberFootnotes,
  withFootnoteNumbers,
} from './footnote-numbers.js';
export { flattenFootnotePaste } from './footnote-paste.js';
export type { FootnoteAt, FootnotesOptions } from './footnotes.js';
export {
  canInsertFootnote,
  createFootnotes,
  deleteFootnote,
  editFootnote,
  findFootnoteAt,
  goToFootnoteMarker,
  insertFootnote,
  listFootnotes,
} from './footnotes.js';
export { isHostContentAt } from './host-content.js';
export type {
  CompletionStatus,
  InlineCompletion,
  InlineCompletionOptions,
} from './inline-completion.js';
export {
  acceptCompletion,
  createInlineCompletion,
  dismissCompletion,
  getCompletionStatus,
  offerCompletion,
  setInlineCompletionEnabled,
} from './inline-completion.js';
export { previewLayoutRepairs } from './layout-overflow.js';
export type { LayoutSectionAt, LayoutSectionsOptions } from './layout-sections.js';
export {
  createLayoutSections,
  findLayoutSection,
  getActiveLayoutPreset,
  insertLayoutSectionBelow,
  moveLayoutSection,
  removeLayoutSection,
  setLayoutPreset,
} from './layout-sections.js';
export { cancelMathEditing, commitMathEditing, findMathEditingAt } from './math-input.js';
export type { InvalidMathText, MathViewsOptions } from './math-views.js';
export { createMathViews, DEFAULT_INVALID_MATH_TEXT, DEFAULT_MATH_TIMEOUT } from './math-views.js';
export type { FigureSource, LinkedCode } from './object-commands.js';
export type { EditingMathOptions } from './object-plugins.js';
export { editCaption } from './object-views.js';
export type { NumberedParagraph, ParagraphNumberingOptions } from './paragraph-numbering.js';
export {
  createParagraphNumbering,
  formatParagraphNumber,
  listNumberedParagraphs,
} from './paragraph-numbering.js';
export type { PresenceStatus } from './presence.js';
export {
  getPresenceSelection,
  type PresencePoint,
  type PresenceRange,
} from './presence-address.js';
export type { ResolveImage } from './print-images.js';
export type { PageOutlineEntry } from './print-outline.js';
export { listPageOutline } from './print-outline.js';
export { isReferencePlace, repairPastedReferences } from './reference-places.js';
export { refreshReferenceStatus } from './reference-status.js';
export type { CitationText } from './reference-text.js';
export { formatCitation, formatCitationLabel } from './reference-text.js';
export { isReferenceChange } from './reference-updates.js';
export { refreshReferences } from './references.js';
export { replaceDocumentContent } from './replace-document-content.js';
export { getSelectionAddress, revealRange } from './reveal.js';
export type { ReviewChange } from './review-changes.js';
export { getReviewChange, isReviewOnlyChange } from './review-changes.js';
export {
  insertTemplateSection,
  listTemplateSectionInsertPoints,
  removeEmptyTemplateSections,
  type SectionInsertPoint,
} from './section-insertion.js';
export type { ShortcutId, ShortcutOverrides, ShortcutTable } from './shortcuts.js';
export {
  DEFAULT_SHORTCUTS,
  formatShortcut,
  formatShortcutLabel,
  getPlatformShortcuts,
  getShortcuts,
  isShortcutPress,
  resolveShortcuts,
} from './shortcuts.js';
export type { ReadySnapshotOptions, ResolveImageAsync } from './snapshot-ready.js';
export { createDocumentSnapshot } from './snapshot-ready.js';
export { distributeRows } from './table-format.js';
export { toggleHeaderLines } from './table-headers.js';
export { selectCellContent, selectWholeTable } from './table-pointer.js';
export { splitTableCell } from './table-split.js';
export type { TableEditingOptions } from './tables.js';
export type { TemplateBlockTarget, TemplateValue } from './template-block-render.js';
export {
  listTemplateBlockKeys,
  renderTemplateBlock,
  renderTemplateBlocks,
} from './template-block-render.js';
export {
  createTemplateContentEditing,
  isTemplatePreviewLocked,
  type TemplateContentEditingOptions,
} from './template-content-editing.js';
export { insertTemplateImage, type TemplateImageAsset } from './template-images.js';
export { createTemplatePreviewLock, type TemplatePreviewScope } from './template-preview-lock.js';
export {
  createTemplateScriptPreviews,
  type TemplateScriptPreviewsOptions,
  withoutScriptOutput,
} from './template-script-previews.js';
export {
  createVariableCatalog,
  EDITOR_VARIABLES,
  type EditorVariable,
  insertVariable,
} from './template-variables.js';
export {
  provideUndoCommands,
  redoCommand,
  undoCommand,
  type UndoCommands,
} from './undo-commands.js';
export { createVariableTokens } from './variable-tokens.js';
export { getVersionChangeCounts } from './version-changes.js';
export type { VersionChangeCounts } from './version-scope.js';
