// The text of the comments margin and panel.

import type { QuotedObject } from '../../engine/comment-draft.js';

/** The text the comments margin shows. */
export interface DocumentCommentsLabels {
  /** Names the margin. */
  comments: string;
  /** Starts a thread on the selected text. */
  comment: string;
  /**
   * Quotes an equation, a picture, a mention or another inline object a thread is started on
   * alone, by its kind and label (DOCE-COMMENTS-2.47).
   */
  quoteObject: (object: QuotedObject) => string;
  /** Posts a thread's opening comment. */
  submitComment: string;
  accept: string;
  reject: string;
  /** Says how a decided suggestion's thread was decided. */
  accepted: string;
  rejected: string;
  /** Introduces the text a suggestion adds. */
  insert: string;
  /** Introduces the text a suggestion deletes. */
  remove: string;
  /** Describes a suggestion that replaces text. */
  replace: string;
  /** Describes a suggestion that splits a paragraph. */
  split: string;
  /** Describes a suggestion that joins paragraphs. */
  join: string;
  /** Shows where one block's text ends and the next one's starts in a suggestion's text. */
  blockBreak: string;
  /** Names text a suggestion adds or deletes that is only spaces, tabs and line breaks. */
  whitespace: (text: string) => string;
  /** Describes a suggestion that only changes formatting, when it names no type of formatting. */
  format: string;
  /** Names a type of formatting by its mark or block type's name: bold, italic, link, heading. */
  formatName: (type: string) => string;
  /**
   * Describes what a formatting suggestion does to one type (DOCE-COMMENTS-2.49): adds it ("Bold"),
   * removes it ("Remove bold"), changes it ("Change link") or sets a block's ("Turn into heading").
   */
  formatChange: (change: 'add' | 'remove' | 'change' | 'set', name: string) => string;
  /** Joins what a formatting suggestion does to several types: "Bold, remove italic". */
  formatList: (phrases: readonly string[]) => string;
  /**
   * Names what a suggestion adds or deletes that is not text, by its node type's name: a
   * footnote, a picture, an equation, an empty paragraph.
   */
  objectName: (type: string) => string;
  /** Describes a suggestion that adds, or deletes, such objects alone: "Delete footnote". */
  objectChange: (change: 'insert' | 'delete', name: string) => string;
  /** Names a suggestion's card. */
  suggestion: string;
  /** Names a suggestion's Accept and Reject. */
  decide: string;
  /** Names a writer the host does not know. */
  someone: string;
  /** Reports a change the comment store refused without saying why. */
  failed: string;
  /** Names a comment's reactions. */
  reactions: string;
  /** Names a reply's composer and its button. */
  reply: string;
  /** The hint a reply's empty composer shows. */
  replyPlaceholder: string;
  /** Names the composer of a thread's opening comment. */
  addComment: string;
  /** Names the comments panel's action that starts a thread on the whole document. */
  addDocumentComment: string;
  /** Names the comments panel. */
  commentsPanel: string;
  /** Names the panel's filter, and its choices. */
  filter: string;
  filterOpen: string;
  filterAll: string;
  filterMine: string;
  /** Says the panel lists no thread. */
  noComments: string;
  /** Takes the reader to a thread's or a suggestion's text. */
  showInDocument: string;
  /** Heads the panel's rows of the threads and suggestions shown beside the text. */
  inDocument: string;
  /** Names a thread's row, and a suggestion's, by who wrote it. */
  threadRow: (name: string) => string;
  suggestionRow: (name: string) => string;
  /** Says the text a row's thread or suggestion is on. */
  onText: (text: string) => string;
  /** Says the reader's reply is being posted. */
  posting: string;
  /** Says someone is writing a reply, or one is being written for the reader. */
  typing: (name: string) => string;
  replying: (name: string) => string;
}

const WHITESPACE_NAMES = [
  { pattern: /[ \u00a0\u2007\u202f]/g, one: 'a space', many: 'spaces' },
  { pattern: /\t/g, one: 'a tab', many: 'tabs' },
  { pattern: /\n/g, one: 'a line break', many: 'line breaks' },
] as const;

// "(a space)", "(3 spaces, a tab)": what whitespace-only text holds, since it shows as nothing.
function nameWhitespace(text: string): string {
  const parts = WHITESPACE_NAMES.flatMap(({ pattern, one, many }) => {
    const count = text.match(pattern)?.length ?? 0;
    if (count === 0) return [];
    return [count === 1 ? one : `${String(count)} ${many}`];
  });
  return `(${parts.join(', ') || 'whitespace'})`;
}

const OBJECT_NAMES: Readonly<Record<string, string>> = {
  footnote_reference: 'footnote',
  image: 'picture',
  math_inline: 'equation',
  math_display: 'equation',
  mention: 'mention',
  template_variable: 'variable',
  signature: 'signature',
  abbreviation_reference: 'abbreviation',
  embed_inline: 'embed',
  hard_break: 'line break',
  paragraph: 'paragraph',
  heading: 'heading',
};

const FORMAT_NAMES: Readonly<Record<string, string>> = {
  strong: 'bold',
  em: 'italic',
  underline: 'underline',
  strike: 'strikethrough',
  code: 'code',
  link: 'link',
  superscript: 'superscript',
  subscript: 'subscript',
  paragraph: 'paragraph',
  heading: 'heading',
  code_block: 'code block',
};

const FORMAT_CHANGES = { remove: 'Remove', change: 'Change', set: 'Turn into' } as const;

/** The labels of the comments margin unless the host gives its own. */
export const DEFAULT_COMMENTS_LABELS: DocumentCommentsLabels = {
  comments: 'Comments',
  comment: 'Comment',
  quoteObject: ({ kind, label }) =>
    kind === 'equation'
      ? 'Equation'
      : kind === 'picture'
        ? label
          ? `Picture: ${label}`
          : 'Picture'
        : kind === 'mention'
          ? `@${label}`
          : label || 'Object',
  submitComment: 'Comment',
  accept: 'Accept',
  reject: 'Reject',
  accepted: 'Accepted',
  rejected: 'Rejected',
  insert: 'Add',
  remove: 'Delete',
  replace: 'Replace',
  split: 'Split the paragraph',
  join: 'Join the paragraphs',
  blockBreak: ' ¶ ',
  whitespace: nameWhitespace,
  format: 'Change the formatting',
  formatName: (type) =>
    (Object.hasOwn(FORMAT_NAMES, type) ? FORMAT_NAMES[type] : undefined) ?? 'formatting',
  formatChange: (change, name) =>
    change === 'add'
      ? `${name.charAt(0).toUpperCase()}${name.slice(1)}`
      : `${FORMAT_CHANGES[change]} ${name}`,
  formatList: (phrases) =>
    phrases
      .map((phrase, at) => (at ? `${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}` : phrase))
      .join(', '),
  objectName: (type) =>
    (Object.hasOwn(OBJECT_NAMES, type) ? OBJECT_NAMES[type] : undefined) ?? 'object',
  objectChange: (change, name) => `${change === 'insert' ? 'Add' : 'Delete'} ${name}`,
  suggestion: 'Suggestion',
  decide: 'Decide',
  someone: 'Someone',
  failed: 'The comment could not be saved.',
  reactions: 'Reactions',
  reply: 'Reply',
  replyPlaceholder: 'Reply',
  addComment: 'Add a comment',
  addDocumentComment: 'Comment on the document',
  commentsPanel: 'All comments',
  filter: 'Show',
  filterOpen: 'Open',
  filterAll: 'All',
  filterMine: 'Mine',
  noComments: 'No comments.',
  showInDocument: 'Show in document',
  inDocument: 'In the document',
  threadRow: (name) => `Comment by ${name}`,
  suggestionRow: (name) => `Suggestion by ${name}`,
  onText: (text) => `on “${text}”`,
  posting: 'Posting your reply…',
  typing: (name) => `${name} is typing…`,
  replying: (name) => `${name} is replying…`,
};
