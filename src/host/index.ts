export type {
  CodeSourceAdapter,
  DocumentSave,
  DocumentSaveError,
  DocumentStoreAdapter,
  DocumentVersion,
  DocumentVersionSnapshot,
  EditorHost,
  EditorPerson,
  EmbedContent,
  EmbedSnapshot,
  EmbedSource,
  EmbedSourceAdapter,
  ExternalReference,
  FeedbackAdapter,
  FeedbackTone,
  FontsAdapter,
  GlossaryAdapter,
  HostCallOptions,
  HostError,
  HostResult,
  IdentityAdapter,
  LinkAdapter,
  PermissionsAdapter,
  ReferenceSourceAdapter,
  ResolvedCode,
  SavedState,
  StoredDocument,
  StoredTemplate,
  TelemetryAdapter,
  TemplateLoadOptions,
  TemplateSave,
  TemplateSourceAdapter,
  TemplateStoreAdapter,
  TemplateSummary,
  TemplateVersion,
  UnservedCharacters,
  VariableEntry,
  VariablesAdapter,
  VersionCreate,
  VersionStoreAdapter,
} from './adapters.js';
export type {
  AssetAdapter,
  AssetSearchOptions,
  AssetSearchPage,
  AssetUploadOptions,
  DiagramAdapter,
  DiagramEditOptions,
  DiagramRef,
  FoundAsset,
  StoredAsset,
  StoredDiagram,
} from './asset-adapters.js';
export type { BrowserPrintOptions } from './browser-print.js';
export { createBrowserPrintExport } from './browser-print.js';
export type {
  ConnectionAccess,
  EditingMode,
  EditingModeContext,
  EditorCapabilities,
} from './capabilities.js';
export {
  canComment,
  FULL_CAPABILITIES,
  READ_ONLY_CAPABILITIES,
  resolveEditingMode,
} from './capabilities.js';
export type {
  CommentActivity,
  CommentChange,
  CommentDecision,
  CommentEntry,
  CommentMeta,
  CommentStateBefore,
  CommentStoreAdapter,
  CommentTarget,
  CommentTargetRange,
  CommentThread,
  CommentThreadState,
  NewCommentThread,
} from './comment-adapters.js';
export type {
  CompletionAdapter,
  CompletionAnswer,
  CompletionAvailability,
  CompletionContext,
} from './completion-adapters.js';
export type {
  DocumentExport,
  ExportRequest,
  ExportsAdapter,
  ExportSnapshotOptions,
} from './export-adapters.js';
export type { FontFaceFile, FontFiles, FontShaper } from './font-adapters.js';
export type {
  LinkedSpreadsheetCapture,
  LinkedSpreadsheetCell,
  LinkedSpreadsheetSource,
} from './linked-spreadsheet.js';
export {
  createLinkedSpreadsheetAdapter,
  createLinkedSpreadsheetEmbed,
  readLinkedSpreadsheetSource,
} from './linked-spreadsheet.js';
export type { MemoryCommentsOptions } from './memory-comments.js';
export { createMemoryComments } from './memory-comments.js';
export type { MemoryHost, MemoryHostOptions } from './memory-host.js';
export { createMemoryHost } from './memory-host.js';
export type { MemoryHostControls, MemoryRequest } from './memory-session.js';
export type { MentionsAdapter, MentionTarget, MentionTextRun } from './mention-adapters.js';
export type { ExportedFile, PdfExportOptions } from './pdf-export.js';
export { createPdfExport } from './pdf-export.js';
export type {
  ProoferAdapter,
  ProofingIssue,
  ProofingKind,
  ProofingLanguage,
  ProofingText,
} from './proofing-adapters.js';
export type {
  ScriptCheckContext,
  ScriptDiagnostic,
  ScriptRunnerAdapter,
  ScriptRunOutput,
  ScriptRunPurpose,
  ScriptRunRequest,
  ScriptVocabularyEntry,
} from './script-adapters.js';
export type {
  SelectionActionAnswer,
  SelectionActionChange,
  SelectionActionRequest,
  SelectionActionsAdapter,
  SelectionPassage,
} from './selection-action-adapters.js';
export type {
  CollaborationAdapter,
  DocumentDraft,
  DraftsAdapter,
  LifecycleAdapter,
  LifecycleEvent,
  RoomConnection,
  RoomConnectOptions,
  RoomOrigin,
  RoomState,
} from './session-adapters.js';
export type { WordListProoferOptions } from './word-list-proofer.js';
export { createWordListProofer } from './word-list-proofer.js';
