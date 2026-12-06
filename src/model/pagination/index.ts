// The pagination part of the model's exports, re-exported whole by the model's index.

export { planCodeSplit, splitCode } from './code-split.js';
export type { ChildLayout, ContainerMeasurement } from './container-split.js';
export { splitContainer, splitList, splitListItem } from './container-split.js';
export type { RowLayout, RowsMeasurement } from './contents-split.js';
export { splitContents } from './contents-split.js';
export { DELETED_COPY_ID, isDeletedCopy } from './deleted-copies.js';
export type { BlockRun, FragmentRule, FragmentRules } from './fragments.js';
export {
  FRAGMENT_RULES,
  isContinuedFragment,
  isFragment,
  joinAt,
  joinBlocks,
  joinFragments,
} from './fragments.js';
export { splitLayoutSection } from './layout-section-split.js';
export type {
  BlockMeasurement,
  LayoutBlock,
  LayoutRule,
  LayoutRuleOptions,
  LayoutRules,
  PageHeight,
  PageLayoutOptions,
  RuleSize,
  SizeInput,
  SizeText,
  SizeTextOptions,
  SplitBlock,
  SplitContext,
} from './page-layout.js';
export {
  createLayoutRules,
  LAYOUT_RULES,
  layoutNextPage,
  layoutPages,
  measureStackedHeight,
} from './page-layout.js';
export type { ProjectionOptions, SectionPages } from './page-projection.js';
export { projectDocument } from './page-projection.js';
export { joinSliceContent } from './page-slice.js';
export type { PageJoinOptions } from './page-transform.js';
export { joinDocumentPages, joinSectionPages } from './page-transform.js';
export { hasSameStructure, repaginate } from './repaginate.js';
export { measureSignature, SIGNATURE_DRAWING } from './signature-size.js';
export { splitTableWith } from './table-split.js';
export type { TextMeasure, TextMeasurement, TextSplitInput, TextSplitPlan } from './text-split.js';
export {
  getContentText,
  MINIMUM_SPLIT_LINES,
  planParagraphSplit,
  splitParagraph,
  splitParagraphWith,
} from './text-split.js';
