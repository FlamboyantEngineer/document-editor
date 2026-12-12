// The second half of the engine's exports, re-exported by its index.

export { isActive } from './active.js';
export type {
  ChangeInset,
  ChangeInsets,
  ChangeLine,
  ChangeLineKind,
  ChangeLines,
} from './change-lines.js';
export { createChangeLines, pickStrongerChange, setChangeLines } from './change-lines.js';
export { toggleChecklist, toggleItemChecked } from './checklists.js';
export type { ClipboardOptions, PasteFilter } from './clipboard.js';
export { createClipboard } from './clipboard.js';
export { insertCodeBlock } from './code-commands.js';
export type { ContentsGroup, ContentsLabels, ContentsOptions, ContentsState } from './contents.js';
export { createContents, listContentsGroupsAt } from './contents.js';
export { setContentsDepth, setContentsGroups } from './contents-commands.js';
export { combineLocks } from './edit-lock.js';
export {
  isInEmbeddedTable,
  isPresentationStep,
  keepEmbeddedPresentation,
} from './embed-presentation.js';
export type { EmbedStatus, EmbedStatusOptions, EmbedUpdateOptions } from './embed-status.js';
export {
  applyEmbedUpdate,
  createEmbedStatus,
  findEmbedStatusAt,
  getEmbedSourceKey,
  getEmbedStatus,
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
  findEmbedAt,
  getEmbeddedText,
  insertEmbed,
  isAnyEmbed,
  isEmbedChange,
  listEmbeds,
  unwrapPastedEmbeds,
} from './embeds.js';
export { pinFigureSnapshot, setFigureSize, setObjectLayout } from './figure-commands.js';
export { measureFigureSize } from './figure-measure.js';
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
export { createObjectViews, formatLineNumbers } from './object-views.js';
export type { Peer, PlacedPeer, PresenceActivity, PresenceState } from './presence.js';
export {
  comparePeersByName,
  createPresence,
  listPeers,
  placePeers,
  PRESENCE_COLOR_SLOTS,
  PRESENCE_REVEAL_MARGIN,
  scrollToPeer,
  setPeers,
} from './presence.js';
export * from './proofing-features.js';
export type { CitationKey, ReferenceStatus, ReferenceStatusOptions } from './reference-status.js';
export {
  createReferenceStatus,
  findReferenceStatusAt,
  getReferenceUpdateText,
  REFERENCE_STATUS_HINTS,
  updateReference,
} from './reference-status.js';
export type {
  CitationAttrs,
  ReferenceAt,
  ReferencesOptions,
  ReferenceSource,
} from './references.js';
export {
  canInsertReference,
  createReferences,
  findReferenceAt,
  formatInternalReference,
  insertReference,
  listReferences,
  removeReference,
} from './references.js';
export type {
  PageRegion,
  RegionChange,
  RegionEditingOptions,
  RegionEdits,
} from './region-editing.js';
export { createRegionEditing, getRegionEdits } from './region-editing.js';
export type { RevealOptions } from './reveal.js';
export { revealElement } from './reveal.js';
export type { ScriptBlockAt } from './script-output.js';
export { listScriptBlocks } from './script-output.js';
export { findStaleScripts } from './script-staleness.js';
export type { ScriptBlockState, ScriptBlockStatus } from './script-state.js';
export { getScriptsState, listScriptBlockStates } from './script-state.js';
export type { ScriptRunOptions, ScriptsBusyError } from './scripts.js';
export {
  checkStaleScripts,
  findScriptBlockAt,
  insertScriptBlock,
  isScriptsBusyError,
  runScripts,
  setScriptSource,
} from './scripts.js';
export type {
  ReplacementCount,
  SearchMatch,
  SearchOptions,
  SearchScope,
  SearchState,
} from './search.js';
export {
  createSearch,
  getSearchSeed,
  isMatchReplaceable,
  leaveSearch,
  replaceAllMatches,
  replaceAllMatchesWithResult,
  replaceMatch,
  revealMatchAt,
  selectNextMatch,
  selectPreviousMatch,
  setSearch,
} from './search.js';
export { createDocumentHistory } from './search-history.js';
export type { MatchList } from './search-matches.js';
export { getMatchAt } from './search-matches.js';
export type { SearchResult, SearchResultsOptions } from './search-results.js';
export { listSearchResults } from './search-results.js';
export type {
  SelectionActionError,
  SelectionActionOptions,
  SelectionActionResult,
} from './selection-actions.js';
export {
  createSelectionActionEdits,
  listSelectionPassages,
  runSelectionAction,
} from './selection-actions.js';
export type { SnapshotOptions } from './snapshot.js';
export type { DependentSuggestion, SuggestionDecisionReport } from './suggestion-decisions.js';
export {
  acceptAllSuggestions,
  acceptSuggestion,
  findSuggestionAuthor,
  getSuggestionDecision,
  rejectAllSuggestions,
  rejectSuggestion,
} from './suggestion-decisions.js';
export type { SuggestionPermissions, SuggestionPolicy } from './suggestion-policy.js';
export { decideWithPolicy, getSuggestionPermissions } from './suggestion-policy.js';
export type { SuggestionRefusal, SuggestionRefusalReason } from './suggestion-refusal.js';
export { getSuggestionRefusal, markSuggestionRefused } from './suggestion-refusal.js';
export type { SuggestOptions } from './suggestions.js';
export { suggestTransaction } from './suggestions.js';
export type { CellTextAlign, CellVerticalAlign } from './table-format.js';
export { distributeColumns, insertTableLines, setCellAlignment } from './table-format.js';
export { MIN_ROW_HEIGHT, selectCellTo, setRowHeight } from './table-pointer.js';
export { createTableWidth, fitColumns, type TableWidthOptions } from './table-width.js';
export type { TableAxis, TableLine } from './tables.js';
export {
  createTableEditing,
  DEFAULT_TABLE_CELL_MIN_WIDTH,
  deleteTableWithCaption,
  findNewBlockRange,
  insertTable,
  moveTableLine,
  selectTableLine,
  withTableLine,
} from './tables.js';
export type { SectionDrift } from './template-sync.js';
export { createTemplateSectionLock, listTemplateSectionDrift } from './template-sync.js';
export type { TextTrigger, TriggerMatch } from './text-triggers.js';
export { findTriggerAt, replaceTrigger } from './text-triggers.js';
export {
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
} from './transaction-kind.js';
export { createTypedAsWritten } from './typed-as-written.js';
export {
  createTypingRules,
  type TypingRulesOptions,
  TYPOGRAPHY_RULES,
  undoTypingRule,
} from './typing-rules.js';
export type { VersionChangesOptions } from './version-changes.js';
export {
  createVersionChanges,
  listVersionChanges,
  refreshVersionChanges,
} from './version-changes.js';
export type { ChangeLineMark, VersionChangeDisplay } from './version-decorations.js';
export { createVersionChangeDecorations, listChangeLineMarks } from './version-decorations.js';
export type { ContentLimit, DocumentCounts, WritingHelperOptions } from './writing-helpers.js';
export {
  countDocument,
  createContentLimit,
  createTrailingParagraph,
  getContentLimit,
} from './writing-helpers.js';
