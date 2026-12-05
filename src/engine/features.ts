// The second half of the engine's exports, re-exported by its index.

export { isActive } from './active.js';
export type {
  ChangeInset,
  ChangeInsets,
  ChangeLine,
  ChangeLineKind,
  ChangeLines,
} from './change-lines.js';
export {
  CHANGE_LINE_KINDS,
  changeInsetsKeyOf,
  changeInsetsOf,
  changeLinesKeyOf,
  changeLinesOf,
  createChangeLines,
  drawsChangeLines,
  setChangeLines,
  strongerChange,
} from './change-lines.js';
export {
  checklistCommands,
  createChecklists,
  isInChecklist,
  isTaskItem,
  itemAtSelection,
  splitChecklistItem,
  toggleChecklist,
  toggleItemChecked,
} from './checklists.js';
export type { ClipboardOptions, PasteFilter } from './clipboard.js';
export { createClipboard } from './clipboard.js';
export { pasteUnformattedText } from './clipboard-text.js';
export { insertCodeBlock } from './code-commands.js';
export type { ContentsGroup, ContentsLabels, ContentsOptions, ContentsState } from './contents.js';
export {
  CONTENTS_LABELS,
  contentsCatalog,
  contentsGroupsAt,
  contentsKey,
  createContents,
} from './contents.js';
export { setContentsDepth, setContentsGroups } from './contents-commands.js';
export { anyLock } from './edit-lock.js';
export {
  inEmbeddedTable,
  isPresentationStep,
  keepEmbeddedPresentation,
} from './embed-presentation.js';
export type { EmbedStatus, EmbedStatusOptions, EmbedUpdateOptions } from './embed-status.js';
export {
  applyEmbedUpdate,
  createEmbedStatus,
  embedSourceKey,
  embedStatus,
  embedStatusAt,
  pasteEmbedsOfKinds,
  refreshEmbedStatus,
  resolveEmbeds,
  setEmbedPinned,
  updateEmbed,
} from './embed-status.js';
export type { EmbedAt, EmbedOptions } from './embeds.js';
export {
  createEmbedNode,
  createEmbeds,
  embedAt,
  embeddedText,
  embedsKey,
  insertEmbed,
  isAnyEmbed,
  listEmbeds,
  touchesEmbed,
  unwrapPastedEmbeds,
} from './embeds.js';
export { pinFigureSnapshot, setFigureSize, setObjectLayout } from './figure-commands.js';
export { laidOutFigureSize } from './figure-measure.js';
export type { SuggestedFormat } from './format-change-marks.js';
export {
  convertMath,
  insertCharacter,
  insertContents,
  insertFigure,
  insertMath,
  linkAt,
  setCodeLanguage,
  setFigure,
  setLink,
  setLinkedCode,
  setMathSource,
} from './object-commands.js';
export type { LineNumbers, ObjectViewsOptions } from './object-views.js';
export { createObjectViews, lineNumbers } from './object-views.js';
export type { OutlineEntry } from './outline.js';
export { documentOutline } from './outline.js';
export type { Peer, PlacedPeer, PresenceActivity, PresenceState } from './presence.js';
export {
  byName,
  createPresence,
  listPeers,
  placePeers,
  PRESENCE_COLOR_SLOTS,
  PRESENCE_REVEAL_MARGIN,
  presenceKey,
  scrollToPeer,
  setPeers,
} from './presence.js';
export * from './proofing-features.js';
export type { CitationKey, ReferenceStatus, ReferenceStatusOptions } from './reference-status.js';
export {
  citationKey,
  createReferenceStatus,
  REFERENCE_STATUS_HINTS,
  referenceStatusAt,
  referenceUpdateText,
  resolveCitations,
  updateReference,
} from './reference-status.js';
export type {
  CitationAttrs,
  ReferenceAt,
  ReferencesOptions,
  ReferenceSource,
  ReferenceTarget,
} from './references.js';
export {
  canInsertReference,
  createReferences,
  insertReference,
  internalReferenceText,
  internalTargetId,
  isReferenceUpdate,
  listReferences,
  referenceAt,
  referenceBaselineOf,
  referenceTargets,
  removeReference,
  updateReferences,
} from './references.js';
export type {
  PageRegion,
  RegionChange,
  RegionEditingOptions,
  RegionEdits,
} from './region-editing.js';
export {
  createRegionEditing,
  editsRegions,
  regionEditingKey,
  regionEdits,
  regionKey,
} from './region-editing.js';
export type { RevealOptions } from './reveal.js';
export { revealElement } from './reveal.js';
export type { ScriptBlockAt, ScriptOutput } from './script-output.js';
export { listScriptBlocks } from './script-output.js';
export { findStaleScripts } from './script-staleness.js';
export type { ScriptBlockState, ScriptBlockStatus } from './script-state.js';
export { scriptBlockStates, scriptMessage, scriptsState } from './script-state.js';
export type { ScriptRunOptions, ScriptsBusyError } from './scripts.js';
export {
  applyScriptOutputs,
  checkStaleScripts,
  createScripts,
  insertScriptBlock,
  isScriptsBusyError,
  runScripts,
  scriptBlockAt,
  setScriptSource,
} from './scripts.js';
export type { SearchMatch, SearchOptions, SearchScope, SearchState } from './search.js';
export {
  anyReplaceable,
  createSearch,
  isMatchReplaceable,
  leaveSearch,
  replaceAllMatches,
  replaceMatch,
  revealMatchAt,
  SEARCH_MATCH_ATTR,
  SEARCH_RESULT_ATTR,
  searchKey,
  searchPaneKey,
  searchSeed,
  searchState,
  selectNextMatch,
  selectPreviousMatch,
  setSearch,
} from './search.js';
export { createDocumentHistory } from './search-history.js';
export type { MatchList } from './search-matches.js';
export { matchAt } from './search-matches.js';
export type { SearchResult, SearchResultsOptions } from './search-results.js';
export { searchResults } from './search-results.js';
export type {
  SelectionActionFailure,
  SelectionActionOptions,
  SelectionActionResult,
} from './selection-actions.js';
export {
  runSelectionAction,
  selectionActionEdits,
  selectionPassages,
} from './selection-actions.js';
export { documentSnapshot, type SnapshotOptions } from './snapshot.js';
export type {
  DecideOptions,
  DependentSuggestion,
  Suggestion,
  SuggestionDecision,
  SuggestionDecisionReport,
} from './suggestion-decisions.js';
export {
  acceptAllSuggestions,
  acceptSuggestion,
  decideSuggestions,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
  suggestionAuthor,
  suggestionDecisionOf,
} from './suggestion-decisions.js';
export type { SuggestedObject } from './suggestion-objects.js';
export type { SuggestionPermissions, SuggestionPolicy } from './suggestion-policy.js';
export { decideWithPolicy, suggestionPermissions } from './suggestion-policy.js';
export type { SuggestionRefusal, SuggestionRefusalReason } from './suggestion-refusal.js';
export { markSuggestionRefused, suggestionRefusalOf } from './suggestion-refusal.js';
export type { SuggestOptions } from './suggestions.js';
export { suggestionsKey, suggestTransaction } from './suggestions.js';
export type { CellTextAlign, CellVerticalAlign } from './table-format.js';
export { distributeColumns, insertTableLines, setCellAlignment } from './table-format.js';
export { createTablePointer, MIN_ROW_HEIGHT, selectCellTo, setRowHeight } from './table-pointer.js';
export { createTableWidth, fitColumns, type TableWidthOptions } from './table-width.js';
export type { TableAxis, TableLine } from './tables.js';
export {
  createTableEditing,
  DEFAULT_TABLE_CELL_MIN_WIDTH,
  deleteTableWithCaption,
  insertTable,
  moveSelectedTableLine,
  moveTableLine,
  newBlockRange,
  selectTableLine,
  tableKeys,
  tableLineCount,
  withTableLine,
} from './tables.js';
export type { SectionDrift } from './template-sync.js';
export {
  lockedTemplateSections,
  syncTemplateSections,
  templateSectionDrift,
} from './template-sync.js';
export type { TextSegment } from './text-diff.js';
export { diffText } from './text-diff.js';
export type { TextTrigger, TriggerMatch } from './text-triggers.js';
export { replaceTrigger, triggerAt } from './text-triggers.js';
export {
  DERIVED_META,
  includeAppended,
  isDerivedTransaction,
  isInlineTextOnly,
  isLocalEdit,
  isRemoteTransaction,
  isSystemChange,
  isUndoOrRedo,
  markDerived,
  markRemote,
  markSystemChange,
  REMOTE_META,
  SYSTEM_META,
} from './transaction-kind.js';
export { typedAsWritten } from './typed-as-written.js';
export {
  createTypingRules,
  typingRulesKey,
  type TypingRulesOptions,
  TYPOGRAPHY_RULES,
  undoTypingRule,
} from './typing-rules.js';
export type { VersionChangesOptions } from './version-changes.js';
export {
  createVersionChanges,
  refreshVersionChanges,
  versionChanges,
  versionChangesKey,
} from './version-changes.js';
export type { VersionBlock } from './version-collect.js';
export { collectVersionBlocks } from './version-collect.js';
export type { CompareSuggestions, VersionChange, VersionChangeKind } from './version-compare.js';
export { compareVersions } from './version-compare.js';
export type { ChangeLineMark, VersionChangeDisplay } from './version-decorations.js';
export { changeLineMarks, versionChangeDecorations } from './version-decorations.js';
export type { ContentLimit, DocumentCounts, WritingHelperOptions } from './writing-helpers.js';
export {
  contentLimitKey,
  contentLimitOf,
  createContentLimit,
  createTrailingParagraph,
  documentCounts,
} from './writing-helpers.js';
