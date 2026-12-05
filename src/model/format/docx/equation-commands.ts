// The LaTeX commands of an equation as Word's equation structures (OMML), by the table the Word
// reader shares (`word-math.ts`): fractions, roots, n-ary operators, delimiters, accents, bars,
// limits, braces, environments (`equation-arrays.ts`), functions, boxes, text and math alphabets.
// A command it does not know is written as its source, plain, so nothing is lost.

import { environment } from './equation-arrays.js';
import {
  argument,
  type Command,
  type CommandToken,
  delimitedXml,
  endsCell,
  type EquationParser,
  isCommand,
  piece,
  withScripts,
} from './equation-parser.js';
import {
  commandCharacter,
  delimiterCharacter,
  type LatexToken,
  latexTokens,
} from './latex-tokens.js';
import {
  mathArgument as arg,
  type MathPiece,
  mathPiecesXml,
  mathRun,
  type MathRunStyle,
  mathStructure as wrap,
  mathValue as val,
} from './omml.js';
import { MATH_ACCENTS, MATH_FUNCTIONS, MATH_OPERATORS } from './word-math.js';

// Relations and the operators between terms, which end the term an n-ary operator applies to.
const TERM_ENDS = new Set(Array.from('+-−=<>,;±∓≤≥≠≈≡∼≃≅∝≪≫→←↔⇒⇐⇔↦∈∉⊂⊃⊆⊇⟹⟺'));

const endsTerm = (token: LatexToken): boolean =>
  endsCell(token) ||
  (token.kind === 'char' && TERM_ENDS.has(token.source)) ||
  (token.kind === 'command' && TERM_ENDS.has(commandCharacter(token.name) ?? '')) ||
  isCommand(token, 'quad', 'qquad');

const fractionXml = (num: string, den: string, noBar: boolean) =>
  wrap('f', arg('num', num) + arg('den', den), noBar ? val('type', 'noBar') : '');

const delimiterOf = (source: string) =>
  delimiterCharacter(latexTokens(source).find((token) => token.kind !== 'space')) ?? '';

const fraction: Command = (parser) => {
  const num = argument(parser);
  return piece(fractionXml(num, argument(parser), false));
};

const binomial: Command = (parser) => {
  const num = argument(parser);
  return piece(delimitedXml([fractionXml(num, argument(parser), true)], { begin: '(', end: ')' }));
};

const generalFraction: Command = (parser) => {
  const [begin, end, thickness] = [parser.raw(), parser.raw(), parser.raw(), parser.raw()];
  const num = argument(parser);
  const xml = fractionXml(num, argument(parser), /^\s*0/.test(thickness));
  const ends = { begin: delimiterOf(begin), end: delimiterOf(end) };
  return piece(ends.begin || ends.end ? delimitedXml([xml], ends) : xml);
};

const root: Command = (parser) => {
  let degree = '';
  if (parser.peek()?.source === '[') {
    parser.take();
    degree = mathPiecesXml(parser.pieces((token) => token.source === ']'));
    parser.take();
  }
  const e = arg('e', argument(parser));
  return piece(wrap('rad', arg('deg', degree) + e, degree ? '' : val('degHide', '1')));
};

// `\left` to `\right`, the parts between parted by `\middle` or `\mid`.
const leftRight: Command = (parser) => {
  const begin = delimiterCharacter(parser.take()) ?? '';
  const parts: string[] = [];
  let separator: string | undefined;
  for (;;) {
    parts.push(mathPiecesXml(parser.pieces((token) => isCommand(token, 'right', 'middle', 'mid'))));
    const token = parser.take();
    if (!isCommand(token, 'middle', 'mid')) {
      const end = token ? (delimiterCharacter(parser.take()) ?? '') : '';
      return piece(delimitedXml(parts, { begin, end, separator }));
    }
    separator ??= token.name === 'mid' ? '|' : (delimiterCharacter(parser.take()) ?? '|');
  }
};

const sizedDelimiter: Command = (parser) => {
  const character = delimiterCharacter(parser.take());
  return character ? [{ text: character, style: parser.style }] : [];
};

const bar =
  (top: boolean): Command =>
  (parser) =>
    piece(wrap('bar', arg('e', argument(parser)), top ? val('pos', 'top') : ''));

const limit =
  (upper: boolean): Command =>
  (parser) => {
    const lim = arg('lim', argument(parser));
    return piece(wrap(upper ? 'limUpp' : 'limLow', arg('e', argument(parser)) + lim));
  };

// A brace over or under its argument, the script on its side written as a limit on it.
const brace =
  (top: boolean): Command =>
  (parser) => {
    const properties = top
      ? val('chr', '⏞') + val('pos', 'top') + val('vertJc', 'bot')
      : val('chr', '⏟') + val('pos', 'bot') + val('vertJc', 'top');
    const xml = wrap('groupChr', arg('e', argument(parser)), properties);
    if (parser.peek()?.kind !== (top ? 'sup' : 'sub')) return piece(xml);
    parser.take();
    return piece(wrap(top ? 'limUpp' : 'limLow', arg('e', xml) + arg('lim', argument(parser))));
  };

const box =
  (name: string): Command =>
  (parser) =>
    piece(wrap(name, arg('e', argument(parser))));

// The first character the shared table names for each command of an accent.
const ACCENT_CHARACTERS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(MATH_ACCENTS)
    .reverse()
    .map(([character, latex]) => [latex.slice(1), character]),
);
const ACCENT_ALIASES = new Map<string, string>([
  ['widehat', 'hat'],
  ['widetilde', 'tilde'],
  ['overrightarrow', 'vec'],
]);

const accent: Command = (parser, name) => {
  const character = ACCENT_CHARACTERS[ACCENT_ALIASES.get(name) ?? name] ?? '̂';
  return piece(wrap('acc', arg('e', argument(parser)), val('chr', character)));
};

const OPERATOR_CHARACTERS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(MATH_OPERATORS).map(([character, latex]) => [latex.slice(1), character]),
);
const INTEGRALS = new Set(['∫', '∬', '∭', '∮']);

// An n-ary operator over the term after it, its limits under and over it, or beside an integral.
const nary: Command = (parser, name) => {
  const character = OPERATOR_CHARACTERS[name] ?? '∑';
  let location = INTEGRALS.has(character) ? 'subSup' : 'undOvr';
  const placed = parser.peek();
  if (isCommand(placed, 'limits', 'nolimits')) {
    parser.take();
    location = placed.name === 'limits' ? 'undOvr' : 'subSup';
  }
  const { sub, sup } = parser.scripts();
  const operand = mathPiecesXml(parser.pieces(endsTerm));
  const hidden =
    (sub === undefined ? val('subHide', '1') : '') + (sup === undefined ? val('supHide', '1') : '');
  const properties = val('chr', character) + val('limLoc', location) + hidden;
  return piece(
    wrap('nary', arg('sub', sub ?? '') + arg('sup', sup ?? '') + arg('e', operand), properties),
  );
};

// What a function applies to: what its parentheses hold, with them, or the piece after it.
function functionOperand(parser: EquationParser): string {
  const next = parser.peek();
  if (!next || endsTerm(next)) return '';
  if (next.source !== '(' && next.source !== '[') return mathPiecesXml(parser.scripted());
  const pieces: MathPiece[] = [];
  let depth = 0;
  for (let token = parser.peek(); token && !endsCell(token); token = parser.peek()) {
    if (token.kind === 'char' && '(['.includes(token.source)) depth += 1;
    if (token.kind === 'char' && ')]'.includes(token.source)) depth -= 1;
    pieces.push(...parser.scripted());
    if (depth <= 0) break;
  }
  return mathPiecesXml(pieces);
}

const LIMIT_FUNCTIONS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr']);

// A function: its name upright, a limit's under it, its other scripts on it, and its operand.
function functionPieces(parser: EquationParser, name: string, limits: boolean): MathPiece[] {
  const scripts = parser.scripts();
  const upright = mathRun(name, { sty: 'p' });
  const named =
    limits && scripts.sub !== undefined && scripts.sup === undefined
      ? wrap('limLow', arg('e', upright) + arg('lim', scripts.sub))
      : withScripts(upright, scripts);
  return piece(wrap('func', arg('fName', named) + arg('e', functionOperand(parser))));
}

const operatorName: Command = (parser) => {
  const starred = parser.peek()?.source === '*';
  if (starred) parser.take();
  return functionPieces(parser, parser.raw().trim(), starred);
};

const FONTS = new Map<string, MathRunStyle>([
  ['mathrm', { sty: 'p' }],
  ['mathup', { sty: 'p' }],
  ['mathbf', { sty: 'b' }],
  ['mathit', { sty: 'i' }],
  ['boldsymbol', { sty: 'bi' }],
  ['bm', { sty: 'bi' }],
  ['mathbb', { scr: 'double-struck' }],
  ['mathcal', { scr: 'script' }],
  ['mathscr', { scr: 'script' }],
  ['mathfrak', { scr: 'fraktur' }],
  ['mathsf', { scr: 'sans-serif' }],
  ['mathtt', { scr: 'monospace' }],
  ['mathnormal', {}],
]);

const font: Command = (parser, name) => parser.inStyle(FONTS.get(name) ?? {}).group();

const text: Command = (parser) => {
  const source = parser
    .raw()
    .replaceAll(/\\([%#$&_{} ])/g, '$1')
    .replaceAll('~', ' ');
  return source ? [{ text: source, style: { nor: true } }] : [];
};

const NEGATED = new Map<string, string>([
  ['=', '≠'],
  ['∈', '∉'],
  ['<', '≮'],
  ['>', '≯'],
  ['≤', '≰'],
  ['≥', '≱'],
  ['⊂', '⊄'],
  ['⊆', '⊈'],
  ['≡', '≢'],
  ['∼', '≁'],
  ['≈', '≉'],
  ['∃', '∄'],
]);

const negated: Command = (parser) => {
  const pieces = parser.group();
  const [first] = pieces;
  if (pieces.length !== 1 || !first || !('text' in first)) return pieces;
  return [{ text: NEGATED.get(first.text) ?? `${first.text}̸`, style: first.style }];
};

const nothing: Command = () => [];
const withoutGroup: Command = (parser) => (parser.raw(), []);
const withoutDelimiter: Command = (parser) => (parser.take(), []);

const each = (names: readonly string[], command: Command) =>
  Object.fromEntries(names.map((name) => [name, command]));

const COMMANDS: Readonly<Record<string, Command>> = {
  ...each([...MATH_FUNCTIONS], (parser, name) =>
    functionPieces(parser, name, LIMIT_FUNCTIONS.has(name)),
  ),
  ...each(Object.keys(OPERATOR_CHARACTERS), nary),
  ...each([...Object.keys(ACCENT_CHARACTERS), ...ACCENT_ALIASES.keys()], accent),
  ...each([...FONTS.keys()], font),
  ...each(['frac', 'dfrac', 'tfrac', 'cfrac'], fraction),
  ...each(['binom', 'dbinom', 'tbinom'], binomial),
  ...each(['big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr'], sizedDelimiter),
  ...each(['biggl', 'biggr', 'Biggl', 'Biggr', 'bigm', 'Bigm'], sizedDelimiter),
  ...each(['text', 'textrm', 'textnormal', 'textit', 'textbf', 'textsf', 'texttt'], text),
  ...each(['mbox', 'hbox'], text),
  ...each(['phantom', 'hphantom', 'vphantom'], box('phant')),
  ...each(['displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle'], nothing),
  ...each(['limits', 'nolimits', 'nonumber', 'notag'], nothing),
  ...each(['label', 'tag', 'end'], withoutGroup),
  ...each(['right', 'middle'], withoutDelimiter),
  genfrac: generalFraction,
  sqrt: root,
  left: leftRight,
  overline: bar(true),
  underline: bar(false),
  underset: limit(false),
  overset: limit(true),
  stackrel: limit(true),
  underbrace: brace(false),
  overbrace: brace(true),
  boxed: box('borderBox'),
  operatorname: operatorName,
  not: negated,
  begin: environment,
};

/** A command's pieces: its structure, its character, or its source, plain, when it is unknown. */
export function commandPieces(parser: EquationParser, token: CommandToken): MathPiece[] {
  const command = Object.hasOwn(COMMANDS, token.name) ? COMMANDS[token.name] : undefined;
  if (command) return command(parser, token.name);
  const character = commandCharacter(token.name);
  if (character !== undefined) return character ? [{ text: character, style: parser.style }] : [];
  let source = token.source;
  while (parser.peek()?.kind === 'open') source += `{${parser.raw()}}`;
  return [{ text: source, style: { nor: true } }];
}
