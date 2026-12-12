// The text the document editor's own chrome shows: its toolbar, its context menu, the table handles
// and their menus. A host passes its own wording through the editor's `labels`.

import type { RevealedProofingIssue } from '../../engine/proofing-commands.js';
import type { ProofingKind } from '../../host/index.js';
import { type AbbreviationLabels, DEFAULT_ABBREVIATION_LABELS } from './abbreviation-labels.js';
import { type BannerLabels, DEFAULT_BANNER_LABELS } from './banner-labels.js';
import { type DebuggingLabels, DEFAULT_DEBUGGING_LABELS } from './debugging-labels.js';
import { DEFAULT_EXPORT_LABELS, type ExportLabels } from './export-labels.js';
import { DEFAULT_FIGURE_LABELS, type FigureLabels } from './figure-labels.js';
import { DEFAULT_MATH_LABELS, type MathLabels } from './math-labels.js';
import { DEFAULT_OBJECT_LABELS, type ObjectLabels } from './object-labels.js';
import { DEFAULT_SHELL_LABELS, type ShellLabels } from './shell-labels.js';
import { DEFAULT_TOOLBAR_LABELS, type ToolbarLabels } from './toolbar-labels.js';

/** The text of the editor's toolbar, menus and handles. */
export interface DocumentEditorLabels
  extends
    ObjectLabels,
    MathLabels,
    FigureLabels,
    AbbreviationLabels,
    ShellLabels,
    BannerLabels,
    ExportLabels,
    ToolbarLabels,
    DebuggingLabels {
  readonly toolbar: string;
  readonly undo: string;
  readonly redo: string;
  readonly blockType: string;
  readonly paragraph: string;
  /** The document title's text style, a top-level heading in the template's title style. */
  readonly titleStyle: string;
  /** Names a heading level, such as `Heading 2`. */
  readonly heading: (level: number) => string;
  readonly bold: string;
  readonly italic: string;
  readonly underline: string;
  readonly strikethrough: string;
  readonly code: string;
  readonly bulletList: string;
  readonly numberedList: string;
  readonly checklist: string;
  readonly insertTable: string;
  readonly pageBreak: string;
  readonly contextMenu: string;
  /** Names the floating toolbar over selected text. */
  readonly selectionToolbar: string;
  /** Names the card under a link, with its address and Open, Edit and Remove. */
  readonly linkCard: string;
  /** Names the menu `/` opens in the text. */
  readonly slashMenu: string;
  /** The headings of the slash menu's groups of options. */
  readonly slashGroups: Readonly<Record<'text' | 'lists' | 'objects' | 'references', string>>;
  /** Shown in a typed menu while nothing matches what was typed. */
  readonly noMatches: string;
  /** The button on an empty line that opens the slash menu. */
  readonly insertBlock: string;
  /** The button on the pages that adds a template section the document lacks, given its name. */
  readonly addSection: (name: string) => string;
  /** Names the menu `@` opens in the text. */
  readonly mentionMenu: string;
  /** Shown in the mention menu while the host finds nobody for what was typed. */
  readonly noPeople: string;
  readonly cut: string;
  readonly copy: string;
  readonly paste: string;
  readonly pasteAsText: string;
  /** Copies the math at the selection as an equation other editors paste as math. */
  readonly copyEquation: string;
  /** Copies the math's LaTeX source as text. */
  readonly copyEquationLatex: string;
  /** Copies the math's drawing as a picture. */
  readonly copyEquationImage: string;
  readonly addComment: string;
  /**
   * Says why the comment key started no comment: there is no text, equation, picture or mention
   * selected, and the caret's paragraph is empty (DOCE-COMMENTS-2.47).
   */
  readonly commentCannotStart: string;
  readonly copyLink: string;
  readonly clearFormatting: string;
  readonly acceptSuggestion: string;
  readonly rejectSuggestion: string;
  readonly paragraphBefore: string;
  readonly paragraphAfter: string;
  readonly deleteBlock: string;
  readonly table: string;
  /** Names the context menu's submenu inserting a row or a column in a table. */
  readonly insert: string;
  readonly delete: string;
  readonly header: string;
  readonly rowAbove: string;
  readonly rowBelow: string;
  readonly columnLeft: string;
  readonly columnRight: string;
  readonly moveRowUp: string;
  readonly moveRowDown: string;
  readonly moveColumnLeft: string;
  readonly moveColumnRight: string;
  readonly headerRow: string;
  readonly headerColumn: string;
  readonly deleteRow: string;
  readonly deleteColumn: string;
  readonly deleteTable: string;
  readonly mergeCells: string;
  readonly splitCell: string;
  /** Names a row's handle, such as `Row 2`. */
  readonly rowHandle: (row: number) => string;
  /** Names a column's handle, such as `Column 3`. */
  readonly columnHandle: (column: number) => string;
  readonly statusBar: string;
  /** Names the status bar's button that shows the items it has no room for. */
  readonly moreStatus: string;
  /** Names the frame that scrolls the document. */
  readonly viewport: string;
  /** Shown in place of the pages when they could not be laid out for the first time. */
  readonly layoutFailed: string;
  /** The page holding the caret, such as `Page 2 of 9`. */
  readonly pageStatus: (page: number, pages: number) => string;
  /** The document's words, or the selection's among them: `1,204 words`, `12 of 1,204 words`. */
  readonly wordStatus: (words: number, selected: number | null) => string;
  /** The words or characters the document's body holds against its limit. */
  readonly limitStatus: (used: number, limit: number, unit: 'words' | 'characters') => string;
  readonly editingMode: string;
  readonly suggestingMode: string;
  readonly readingMode: string;
  /** Heads a proofing issue's suggestions when the proofer gives no message. */
  readonly proofingIssue: (kind: ProofingKind) => string;
  readonly noSuggestions: string;
  /** Names the context menu's proofing submenu. */
  readonly proofingMenu: string;
  /** Replaces every issue like the one at the caret with a suggestion. */
  /** The submenu replacing every issue like the one at the caret with one of its suggestions. */
  readonly replaceAll: string;
  /** Ignores the issue at the caret alone. */
  readonly ignoreIssue: string;
  /** Ignores the issue's word everywhere. */
  readonly ignoreAll: string;
  readonly addToDictionary: string;
  readonly disableRule: string;
  /** Names the status bar's language picker. */
  readonly proofingLanguage: string;
  /** The status when the proofers do not answer: all of them, or some. */
  readonly proofingUnavailable: string;
  readonly proofingDegraded: string;
  /** Names the avatars of the other people in the document. */
  readonly presence: string;
  /**
   * Told through `feedback` when the shared room refused the reader's change for its merge with
   * another person's, and the editor took the room's version again (DOCE-SESSION-3.11).
   */
  readonly roomChangeRefused: string;
  /**
   * Told through `feedback` when an undo or a redo in a shared room left a block in place, such as
   * a table, because another person has written in it since (DOCE-COLLAB-6.11).
   */
  readonly undoKeptForOthers: string;
  /**
   * The save status after the shared room stopped taking the reader's changes for one outside
   * their rights; its Retry opens the room again (DOCE-SESSION-3.12).
   */
  readonly roomWriteRefused: string;
  /** What another person is doing, on their avatar and card: their activity, or idle or away. */
  readonly presenceActivity: Readonly<
    Record<'editing' | 'reviewing' | 'viewing' | 'idle' | 'away', string>
  >;
  readonly find: string;
  /** The Edit menu's entry that opens the find bar at its replacement. */
  readonly replaceInDocument: string;
  /** Names the search pane's query box, apart from the find bar's. */
  readonly searchDocument: string;
  /** Names where a search result is when no heading comes before it. */
  readonly searchNoSection: string;
  readonly matchCase: string;
  readonly wholeWord: string;
  /** Announces how many matches Replace all replaced. */
  readonly replacedCount: (count: number, locked?: number) => string;
  readonly zoom: string;
  /** The proofing status: checking, or how many issues are marked. */
  readonly proofingStatus: (issues: number, pending: boolean) => string;
  /** Names the status bar's button that selects the next proofing issue. */
  readonly nextIssue: string;
  /** The proofing status's tooltip while it has no issue to go to. */
  readonly noIssue: string;
  /** Read out when the next issue is selected: its kind and text, and where it stands. */
  readonly proofingIssueAnnouncement: (revealed: RevealedProofingIssue) => string;
}

const count = new Intl.NumberFormat('en-US');

const PROOFING_KINDS = { spelling: 'Spelling', grammar: 'Grammar', style: 'Style' } as const;

/** The editor's English text. */
export const DEFAULT_EDITOR_LABELS: DocumentEditorLabels = {
  toolbar: 'Formatting',
  undo: 'Undo',
  redo: 'Redo',
  blockType: 'Text style',
  paragraph: 'Paragraph',
  titleStyle: 'Title',
  heading: (level) => `Heading ${String(level)}`,
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  code: 'Code',
  bulletList: 'Bulleted list',
  numberedList: 'Numbered list',
  checklist: 'Checklist',
  insertTable: 'Insert table',
  pageBreak: 'Page break',
  contextMenu: 'Document actions',
  selectionToolbar: 'Selection formatting',
  linkCard: 'Link',
  slashMenu: 'Insert',
  slashGroups: { text: 'Text', lists: 'Lists', objects: 'Objects', references: 'References' },
  noMatches: 'No matches',
  insertBlock: 'Insert block',
  addSection: (name) => `Add ${name}`,
  mentionMenu: 'People',
  noPeople: 'No people found',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  pasteAsText: 'Paste as plain text',
  copyEquation: 'Copy equation',
  copyEquationLatex: "Copy equation's LaTeX",
  copyEquationImage: 'Copy equation as image',
  addComment: 'Comment',
  commentCannotStart:
    'Nothing to comment on here: select text, an equation, a picture or a mention first.',
  copyLink: 'Copy link',
  clearFormatting: 'Clear formatting',
  acceptSuggestion: 'Accept suggestion',
  rejectSuggestion: 'Reject suggestion',
  paragraphBefore: 'Add paragraph before',
  paragraphAfter: 'Add paragraph after',
  deleteBlock: 'Delete',
  table: 'Table',
  insert: 'Insert',
  delete: 'Delete',
  header: 'Header',
  rowAbove: 'Row above',
  rowBelow: 'Row below',
  columnLeft: 'Column left',
  columnRight: 'Column right',
  moveRowUp: 'Move row up',
  moveRowDown: 'Move row down',
  moveColumnLeft: 'Move column left',
  moveColumnRight: 'Move column right',
  headerRow: 'Header row',
  headerColumn: 'Header column',
  deleteRow: 'Delete row',
  deleteColumn: 'Delete column',
  deleteTable: 'Delete table',
  mergeCells: 'Merge cells',
  splitCell: 'Split cell',
  rowHandle: (row) => `Row ${String(row)}`,
  columnHandle: (column) => `Column ${String(column)}`,
  statusBar: 'Document status',
  moreStatus: 'More status',
  viewport: 'Document view',
  layoutFailed: 'The pages could not be laid out.',
  pageStatus: (page, pages) => `Page ${count.format(page)} of ${count.format(pages)}`,
  wordStatus: (words, selected) => {
    const total = `${count.format(words)} ${words === 1 ? 'word' : 'words'}`;
    return selected === null ? total : `${count.format(selected)} of ${total}`;
  },
  limitStatus: (used, limit, unit) => `${count.format(used)} / ${count.format(limit)} ${unit}`,
  editingMode: 'Editing',
  suggestingMode: 'Suggesting',
  readingMode: 'Reading',
  proofingIssue: (kind) => PROOFING_KINDS[kind],
  noSuggestions: 'No suggestions',
  proofingMenu: 'Spelling',
  replaceAll: 'Replace all',
  ignoreIssue: 'Ignore',
  ignoreAll: 'Ignore all',
  addToDictionary: 'Add to dictionary',
  disableRule: 'Turn off this rule',
  proofingLanguage: 'Proofing language',
  proofingUnavailable: 'Proofing unavailable',
  proofingDegraded: 'Proofing partly unavailable',
  presence: 'People in this document',
  roomChangeRefused:
    'Your last change clashed with another person’s and was not kept. The document shows the shared version.',
  undoKeptForOthers:
    'Undo left part of your change in place because another person has written in it since.',
  roomWriteRefused:
    'The shared document stopped taking your changes. Retry to open it again; your last version is kept for you.',
  presenceActivity: {
    editing: 'Editing',
    reviewing: 'Reviewing',
    viewing: 'Viewing',
    idle: 'Idle',
    away: 'Away',
  },
  find: 'Find in document',
  replaceInDocument: 'Replace in document',
  searchDocument: 'Search the document',
  searchNoSection: 'Untitled section',
  matchCase: 'Match case',
  wholeWord: 'Whole words',
  replacedCount: (count, locked = 0) => {
    const changed = `Replaced ${count} ${count === 1 ? 'match' : 'matches'}`;
    return locked
      ? `${changed}. Skipped ${locked} locked ${locked === 1 ? 'match' : 'matches'}.`
      : changed;
  },
  zoom: 'Zoom',
  proofingStatus: (issues, pending) => {
    const known =
      issues === 0 ? 'No issues' : `${count.format(issues)} ${issues === 1 ? 'issue' : 'issues'}`;
    if (!pending) return known;
    return issues === 0 ? 'Checking…' : `${known} · Checking…`;
  },
  nextIssue: 'Go to the next issue',
  noIssue: 'No issue to go to',
  proofingIssueAnnouncement: ({ issue, index, total }) =>
    `${issue.message ?? PROOFING_KINDS[issue.kind]}: ${issue.text}, ${count.format(index + 1)} of ${count.format(total)}`,
  ...DEFAULT_OBJECT_LABELS,
  ...DEFAULT_MATH_LABELS,
  ...DEFAULT_FIGURE_LABELS,
  ...DEFAULT_SHELL_LABELS,
  ...DEFAULT_BANNER_LABELS,
  ...DEFAULT_DEBUGGING_LABELS,
  ...DEFAULT_ABBREVIATION_LABELS,
  ...DEFAULT_EXPORT_LABELS,
  ...DEFAULT_TOOLBAR_LABELS,
};
