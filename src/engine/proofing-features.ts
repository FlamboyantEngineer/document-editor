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
  checkAbbreviations,
  createAbbreviationHealth,
  findAbbreviationIssueAt,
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
export { createProofing, getProofingUpdate, isProofingPending } from './proofing.js';
export {
  addProofingWord,
  countAlikeIssues,
  disableProofingRule,
  findProofingIssueAt,
  ignoreProofingIssue,
  ignoreProofingOnce,
  listDocumentIssues,
  listProofingIssues,
  listProofingLanguages,
  recheckProofing,
  replaceAllProofingIssues,
  replaceProofingIssue,
  selectNextProofingIssue,
  setProofingLanguage,
} from './proofing-commands.js';
export type { TextSegment as ProofingSegment } from './proofing-text.js';
export { splitTextSegments } from './proofing-text.js';
export { isTechnicalToken } from './proofing-tokens.js';
export { createReferenceIdentifiers } from './reference-identifiers.js';
