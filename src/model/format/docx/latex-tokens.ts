// The LaTeX of an equation as the tokens a Word equation is built from (`equations.ts`): commands,
// characters, groups, scripts and the cell and row breaks of a matrix, and the characters LaTeX's
// symbol commands stand for, from the table the Word reader shares (`word-math.ts`).

import { MATH_DELIMITERS, MATH_SYMBOLS } from './word-math.js';

/** A piece of an equation's LaTeX, with the source it was read from. */
export type LatexToken =
  | { readonly kind: 'command'; readonly name: string; readonly source: string }
  | { readonly kind: PlainKind; readonly source: string };

type PlainKind = 'char' | 'space' | 'open' | 'close' | 'sup' | 'sub' | 'cell';

const KINDS = new Map<string, PlainKind>([
  ['{', 'open'],
  ['}', 'close'],
  ['^', 'sup'],
  ['_', 'sub'],
  ['&', 'cell'],
]);

const LETTER = /^[a-zA-Z]$/;

/** An equation's LaTeX as tokens, a command's name its letters or the one other character after `\`. */
export function latexTokens(latex: string): LatexToken[] {
  const chars = Array.from(latex);
  const tokens: LatexToken[] = [];
  let at = 0;
  while (at < chars.length) {
    const char = chars[at] ?? '';
    if (char === '\\' && at + 1 < chars.length) {
      let end = at + 1;
      while (LETTER.test(chars[end] ?? '')) end += 1;
      if (end === at + 1) end += 1;
      const source = chars.slice(at, end).join('');
      tokens.push({ kind: 'command', name: source.slice(1), source });
      at = end;
    } else {
      tokens.push({ kind: /\s/.test(char) ? 'space' : (KINDS.get(char) ?? 'char'), source: char });
      at += 1;
    }
  }
  return tokens;
}

// Symbol commands the shared table does not name, by the character they stand for.
const MORE_SYMBOLS: Readonly<Record<string, string>> = {
  le: '≤',
  ge: '≥',
  ne: '≠',
  lnot: '¬',
  wedge: '∧',
  vee: '∨',
  rightarrow: '→',
  gets: '←',
  implies: '⟹',
  iff: '⟺',
  uparrow: '↑',
  downarrow: '↓',
  dots: '…',
  varepsilon: 'ε',
  varphi: 'φ',
  varnothing: '∅',
  setminus: '∖',
  star: '⋆',
  bullet: '∙',
  dagger: '†',
  aleph: 'ℵ',
  Re: 'ℜ',
  Im: 'ℑ',
  prime: '′',
  top: '⊤',
  bot: '⊥',
  colon: ':',
  backslash: '\\',
  lbrace: '{',
  rbrace: '}',
  vert: '|',
  lvert: '|',
  rvert: '|',
  mid: '∣',
  Vert: '‖',
  '{': '{',
  '}': '}',
  '|': '‖',
  '#': '#',
  $: '$',
  '%': '%',
  '&': '&',
  _: '_',
};

// The spaces LaTeX's spacing commands put between the pieces of an equation.
const SPACES: Readonly<Record<string, string>> = {
  ',': ' ',
  ':': ' ',
  '>': ' ',
  ';': ' ',
  ' ': ' ',
  '!': '',
  thinspace: ' ',
  enspace: ' ',
  quad: ' ',
  qquad: '  ',
};

// The character each command of the shared tables stands for, the first a command names.
function inverse(table: Readonly<Record<string, string>>): Record<string, string> {
  const commands: Record<string, string> = {};
  for (const [character, latex] of Object.entries(table)) {
    const name = /^\\([a-zA-Z]+)$/.exec(latex)?.[1];
    if (name && character && !Object.hasOwn(commands, name)) commands[name] = character;
  }
  return commands;
}

/** The character a symbol, delimiter or spacing command stands for; undefined for another command. */
export const commandCharacter: (name: string) => string | undefined = (() => {
  const all = { ...inverse(MATH_DELIMITERS), ...MORE_SYMBOLS, ...inverse(MATH_SYMBOLS), ...SPACES };
  return (name: string) => (Object.hasOwn(all, name) ? all[name] : undefined);
})();

/** The character a delimiter token stands for, `.` for none; undefined when it is no delimiter. */
export function delimiterCharacter(token: LatexToken | undefined): string | undefined {
  if (!token) return undefined;
  if (token.kind === 'char') return token.source === '.' ? '' : token.source;
  if (token.kind !== 'command') return undefined;
  return (
    Object.entries(MATH_DELIMITERS).find(([, latex]) => latex === token.source)?.[0] ??
    commandCharacter(token.name)
  );
}
