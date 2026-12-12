// Store sessions and the contracts both kinds of session share. The room factory and its React
// hook are exported separately from the /room entry (DOCE-SESSION-3.1).

export type {
  DocumentSession,
  DocumentSessionOptions,
  SessionConnection,
  SessionDocument,
  SessionMode,
  SessionStateContext,
  SessionStateUpdate,
} from './document-session.js';
export { createDocumentSession } from './document-session.js';
export type { SessionLabels } from './draft-report.js';
export { DEFAULT_SESSION_LABELS } from './draft-report.js';
export type { DraftOffer } from './drafts.js';
export type {
  LoadPhase,
  LoadProgress,
  LoadProgressSnapshot,
  LoadWeights,
} from './load-progress.js';
export { createLoadProgress, DEFAULT_LOAD_WEIGHTS } from './load-progress.js';
export type { MergeChoice } from './merge-conflicts.js';
export { canKeepBoth, resolveMergeConflict } from './merge-conflicts.js';
export type {
  SessionLoadPhase,
  SessionSavePhase,
  SessionStatus,
  SessionStatusStore,
} from './status.js';
export type { ValueStore } from './value-store.js';
export type { VersionGroup } from './version-groups.js';
export { groupVersions } from './version-groups.js';
export type {
  DocumentVersions,
  DocumentVersionsOptions,
  HistoricalView,
  NewVersion,
  OpenedVersion,
  VersionList,
} from './versions.js';
export { createDocumentVersions } from './versions.js';
