// The numbering part of the model's exports, re-exported whole by the model's index.

export { buildCaptionPlacementVariables } from './caption-placement.js';
export type {
  CounterContent,
  NumberingAffixes,
  ObjectCounterOptions,
  ParagraphNumberingConfig,
} from './document-numbering.js';
export {
  buildHeadingCounterContent,
  buildObjectCounterContent,
  buildParagraphCounterContent,
  escapeCssContent,
  resolveParagraphNumberingConfig,
} from './document-numbering.js';
export type { NumberingStyleConfig, NumberingStyleLevel } from './numbering-format.js';
export {
  DOCUMENT_COUNTER_STYLE_CSS,
  formatCounterValue,
  formatRoman,
  OBJECT_CONTEXT_COUNTER_STYLE_CSS,
  parseNumberingStyle,
  parseRoman,
  resolveCssCounterStyleToken,
  ROMAN_COUNTER_STYLE_CSS,
} from './numbering-format.js';
export type { ObjectCounters } from './numbering-text.js';
export { formatHeadingNumber, formatObjectNumber } from './numbering-text.js';
export type { ParagraphLevelStyle, ParagraphNumberPlace } from './paragraph-numbering.js';
export {
  advanceParagraphCounters,
  formatParagraphNumberingIndent,
  formatParagraphNumberWidth,
  hasParagraphNumbers,
  resolveParagraphLevelStyle,
} from './paragraph-numbering.js';
