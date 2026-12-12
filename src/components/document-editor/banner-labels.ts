// The text of the editor's own banners: a change suggest mode could not record, references an update
// left as they read, the document out of step with its template, a page header or footer cut off,
// the fonts that did not load, and pages that cannot be laid out.

import type { SuggestionRefusalReason } from '../../engine/suggestion-refusal.js';
import type { SectionDrift } from '../../engine/template-sync.js';
import type { BrowserLayoutReason, PageRegionName } from '../../pagination/index.js';

/** The text of the editor's banners. */
export interface BannerLabels {
  /** Names the banner region. */
  readonly banners: string;
  /** A change suggest mode could not record, so it was not made. */
  readonly suggestionRefused: string;
  /** A change that touches locked content, so it was not made (DOCE-EDITING-4.1). */
  readonly editLocked: string;
  /** Why the change could not be suggested, and what the writer can do. */
  readonly suggestionRefusedDetail: (reason: SuggestionRefusalReason) => string;
  /**
   * How many references Update references left as they read, because a pending suggestion holds
   * their text (DOCE-REFERENCES-1.3).
   */
  readonly referencesLeft: (count: number) => string;
  readonly templateDrift: string;
  /**
   * What drifted, from the sections that did; `nameOf` gives a section's name as the template shows
   * it, its label or else its name.
   */
  readonly templateDriftDetail: (
    drift: readonly SectionDrift[],
    nameOf: (name: string) => string,
  ) => string;
  readonly updateFromTemplate: string;
  /** A newer revision of the document's template was saved. */
  readonly templateUpdated: string;
  /** Moves the document to the newer template revision. */
  readonly updateTemplate: string;
  /** Moving the document to the newer template revision failed. */
  readonly templateUpdateFailed: string;
  /** A page header or footer is taller than a third of its page, which cuts it off. */
  readonly regionsClipped: string;
  /** Which regions, and what the writer can do. */
  readonly regionsClippedDetail: (regions: readonly PageRegionName[]) => string;
  readonly fontsMissing: string;
  /** Which families did not load. */
  readonly fontsMissingDetail: (families: readonly string[]) => string;
  /** The host serves no fonts the pages can be laid out with: the document shows unpaged. */
  readonly pagesUnavailable: string;
  /** Why, and what the reader sees instead. */
  readonly pagesUnavailableDetail: (reason: BrowserLayoutReason) => string;
}

const list = new Intl.ListFormat('en', { type: 'conjunction' });

const DRIFT_KINDS: Readonly<Record<SectionDrift['kind'], string>> = {
  missing: 'missing',
  unexpected: 'not in the template',
  stale: 'changed',
  misplaced: 'out of order',
};

const UNAVAILABLE: Readonly<Record<BrowserLayoutReason, string>> = {
  'no-shaper': 'The host serves no text shaper.',
  'no-files': 'The host serves no font files.',
  'shaper-failed': 'The text shaper did not load.',
  'files-failed': 'The font files did not load.',
  'timed-out': 'The text shaper or the font files took too long to arrive.',
  'no-faces': 'None of the font files could be read.',
};

const REFUSALS: Readonly<Record<SuggestionRefusalReason, string>> = {
  structure:
    'Suggestions cannot record wrapping blocks in a list, nesting them or lifting them out.',
  split: 'Suggestions cannot record splitting a list item or a block laid out across pages.',
  join: 'Suggestions cannot record joining these blocks, such as a list item and the paragraph after its list, or a block already suggested.',
  block: 'Suggestions cannot record inserting this kind of block.',
  formatting: 'Suggestions cannot record this formatting change.',
  object: 'Suggestions cannot record deleting this object whole.',
  pending:
    'Suggestions cannot record splitting a paragraph another writer suggested, pasting paragraphs over their suggestion, deleting across paragraphs that hold it, or splitting or typing in a paragraph suggested for deletion, until that suggestion is decided.',
  other: 'Suggestions cannot record this change.',
  othersFormatting:
    'Suggestions cannot record this formatting over the suggestions already on this text, as when your own lies under another writer’s. Decide or withdraw one of them first.',
  struck:
    'This paragraph is suggested for deletion, so accepting the suggestion would remove what you change in it. Edit the paragraphs suggested in its place, or decide the suggestion first.',
  othersSuggestion:
    'This would change another writer’s pending suggestion, which only someone who may accept and reject suggestions can do. Edit beside it, or ask for it to be decided first.',
  othersMove:
    'This would move part of another writer’s pending suggestion away from the rest of it. Accept or reject it first, or move the text beside it.',
  merge:
    'Another writer changed the same place at the same moment, so your last change no longer fitted there. Check the text and make it again.',
  unplaced:
    'This change could not be written around the sections, table rows or layouts moved in this shared document, so it was not made.',
  unmarked:
    'Suggestions cannot record typing or deleting inside an equation’s source or a variable.',
  locked:
    'Locked content cannot be changed. Select only what is not locked, or ask for it to be unlocked.',
};

// The refusals the writer cannot avoid by making the change directly.
const NOT_SUGGESTING: ReadonlySet<SuggestionRefusalReason> = new Set([
  'struck',
  'othersSuggestion',
  'othersMove',
  'merge',
  'unplaced',
  'locked',
]);

export const DEFAULT_BANNER_LABELS: BannerLabels = {
  banners: 'Document notices',
  suggestionRefused: 'This change was not made',
  editLocked: 'Part of the selection is locked, so nothing changed',
  suggestionRefusedDetail: (reason) =>
    NOT_SUGGESTING.has(reason)
      ? REFUSALS[reason]
      : `${REFUSALS[reason]} Stop suggesting to make it directly, if you may edit.`,
  referencesLeft: (count) =>
    count === 1
      ? 'One reference holds a pending suggestion, so it was left as it reads. Update references again once the suggestion is decided.'
      : `${count} references hold pending suggestions, so they were left as they read. Update references again once the suggestions are decided.`,
  templateDrift: 'This document is out of step with its template',
  templateDriftDetail: (drift, nameOf) =>
    `Sections: ${list.format(drift.map((each) => `${nameOf(each.name)} (${DRIFT_KINDS[each.kind]})`))}.`,
  updateFromTemplate: 'Update from template',
  templateUpdated: 'The template has a newer version',
  updateTemplate: 'Use the newer version',
  templateUpdateFailed: 'The newer version could not be loaded. Try again.',
  regionsClipped: 'A page header or footer is cut off',
  regionsClippedDetail: (regions) =>
    `The ${list.format(regions)} ${regions.length === 1 ? 'is' : 'are'} taller than a third of the page between its margins, so what is below that does not show. Shorten ${regions.length === 1 ? 'it' : 'them'} in the template.`,
  fontsMissing: 'Some fonts did not load',
  fontsMissingDetail: (families) =>
    `${list.format(families)} ${families.length === 1 ? 'shows' : 'show'} in a fallback font, so pages may break differently.`,
  pagesUnavailable: 'The pages cannot be laid out',
  pagesUnavailableDetail: (reason) =>
    `${UNAVAILABLE[reason]} The document shows without pages, in fallback fonts.`,
};
