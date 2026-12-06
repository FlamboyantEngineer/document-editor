// The engine's proofing, abbreviation-health, abbreviation refresh and citation identifier exports,
// re-exported by its features.

export type {
  AbbreviationHealthOptions,
  AbbreviationIssue,
  AbbreviationIssueKind,
  GlossaryAnswer,
  ResolvedGlossaryEntry,
} from './abbreviation-health.js';
export {
  abbreviationIssueAt,
  abbreviationIssues,
  createAbbreviationHealth,
  listAbbreviationIssues,
} from './abbreviation-health.js';
export {
  type AbbreviationRefreshOptions,
  createAbbreviationRefresh,
} from './abbreviation-refresh.js';
export type {
  ProofingDecision,
  ProofingIssueAt,
  ProofingOptions,
  ProofingState,
  ProofingStatus,
  SourcedIssue,
} from './proofing.js';
export { createProofing, isProofingPending, proofingUpdate } from './proofing.js';
export {
  addProofingWord,
  countAlikeIssues,
  disableProofingRule,
  ignoreProofingIssue,
  ignoreProofingOnce,
  listDocumentIssues,
  listProofingIssues,
  proofingIssueAt,
  proofingLanguages,
  recheckProofing,
  replaceAllProofingIssues,
  replaceProofingIssue,
  selectNextProofingIssue,
  setProofingLanguage,
} from './proofing-commands.js';
export type { TextSegment as ProofingSegment } from './proofing-text.js';
export { segmentsOf } from './proofing-text.js';
export { isTechnicalToken } from './proofing-tokens.js';
export { createReferenceIdentifiers } from './reference-identifiers.js';
