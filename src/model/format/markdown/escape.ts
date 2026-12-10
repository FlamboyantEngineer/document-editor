// How Markdown text, code, link addresses and titles are written so that they read back as what
// they are: the characters Markdown reads as formatting escaped, code fenced by a longer run of
// backticks than it holds, and addresses written so a space or a parenthesis cannot end them.

const escapeEntities = (value: string) => value.replaceAll(/&(?=#?\w+;)/g, String.raw`\&`);

/**
 * Escapes the characters Markdown would read as formatting or math, an entity it would decode, and
 * a double brace that would open a variable.
 */
export const escapeText = (value: string): string =>
  escapeEntities(value.replaceAll(/([\\`*_[\]<>|~$])/g, String.raw`\$1`)).replaceAll(
    /\{(?=\{)/g,
    String.raw`\{`,
  );

/** Inline math's source between dollar signs: a dollar sign no backslash escapes, escaped. */
export const mathText = (source: string): string =>
  source.replaceAll(/\\[\s\S]|\$/g, (found) => (found === '$' ? String.raw`\$` : found));

/**
 * Escapes what Markdown would read at the start of a line as a block: a heading (`# `), a list item
 * (`- `, `+ `, `1. `, `1) `), and a rule or a heading underline (`---`, `===`). A quote's `>` and a
 * rule of `*` or `_` are escaped as formatting already.
 */
export const escapeLineStart = (line: string): string =>
  line
    .replace(/^(\s*)(#{1,6}(?:\s|$)|[-+](?:\s|$)|-{3,}\s*$|=+\s*$)/, String.raw`$1\$2`)
    .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, String.raw`$1\$2`);

/** Escapes a heading's closing run of number signs, which Markdown would drop. */
export const escapeHeadingEnd = (value: string): string =>
  value.replace(/(^|\s)(#+)(\s*)$/, String.raw`$1\$2$3`);

// The longest run of a fence character in a value.
function longestRun(value: string, character: string): number {
  let longest = 0;
  let run = 0;
  for (let index = 0; index < value.length; index += 1) {
    run = value[index] === character ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** Code as an inline code span: fenced by one backtick more than its longest run. */
export function codeSpan(value: string): string {
  const fence = '`'.repeat(longestRun(value, '`') + 1);
  // A space keeps a backtick at an edge from joining the fence; Markdown strips one on each side.
  const spaced = value.startsWith(' ') && value.endsWith(' ') && /[^ ]/.test(value);
  const pad = /^`|`$/.test(value) || spaced ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

/** A fenced code block: its fence longer than any run in the code, and tildes for a language with backticks. */
export function codeFence(code: string, language: string): string {
  const character = language.includes('`') ? '~' : '`';
  const fence = character.repeat(Math.max(3, longestRun(code, character) + 1));
  const separator = language.startsWith(character) ? ' ' : '';
  return `${fence}${separator}${language}\n${code}\n${fence}`;
}

/**
 * A link or image address as Markdown reads it: spaces, control characters, backslashes and angle
 * brackets encoded, and parentheses escaped, so none of them changes the address boundaries.
 */
export const linkAddress = (value: string): string =>
  escapeEntities(
    value
      .replaceAll(/[\s\\<>\p{Cc}]/gu, (character) => encodeURIComponent(character))
      .replaceAll(/[()]/g, String.raw`\$&`),
  );

/** A link's title as Markdown writes it after the address, quoted. */
export const linkTitle = (value: string): string =>
  ` "${escapeEntities(value.replaceAll(/(["\\])/g, String.raw`\$1`))}"`;
